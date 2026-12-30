import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { canInviteToTrip, newTripCode, withTripMembers } from "@/lib/trip-members";
import { requireTripMember } from "@/lib/api-auth";
import { calculateCurrentDayNumber } from "@/lib/trip-days";
import { publish } from "@/lib/ws-bus";
import { expenseUserIds } from "@/lib/budget/people";

// GET /api/trip?tripId=... — сводка поездки
// Слим-формат (аудит перфоманса 2026-09-13): дни отдаются БЕЗ мест — только
// мета дня и счётчики (placesCount/visitedCount). Дни с местами читает
// GET /api/route (useRoute/useRouteDays); раньше одни и те же дни+места
// приезжали дважды, и оба ответа инвалидовались на каждое событие.
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const tripId = searchParams.get("tripId") || "";

  if (!tripId) {
    return NextResponse.json({ error: "Trip not found" }, { status: 404 });
  }

  const { user, membership, response } = await requireTripMember(req, tripId);
  if (response) return response;

  const trip = await db.trip.findUnique({ where: { id: tripId } });
  if (!trip) return NextResponse.json({ error: "Trip not found" }, { status: 404 });

  const [members, days, visitedByDay, totalPlaces, expenseAgg, expenseRefs, photos, journals] =
    await Promise.all([
      db.tripMember.findMany({
        where: { tripId },
        orderBy: { joinedAt: "asc" },
        // select на user вместо include user:true — в память сервера не тянет
        // лишние поля ряда юзера (сегодня там даже bcrypt-хеш)
        // paymentDetails — реквизиты для возврата долгов (экран расчёта)
        include: { user: { select: { name: true, email: true, avatarUrl: true, paymentDetails: true } } },
      }),
      db.day.findMany({
        where: { tripId },
        orderBy: { dayNumber: "asc" },
        select: {
          id: true,
          dayNumber: true,
          date: true,
          city: true,
          cityKey: true,
          title: true,
          summary: true,
          accentColor: true,
          _count: { select: { places: true } },
        },
      }),
      db.place.groupBy({ by: ["dayId"], _count: { _all: true }, where: { tripId, status: "visited" } }),
      db.place.count({ where: { tripId } }),
      // P1 #5: settlement (переводы между участниками) не считается тратой;
      // aggregate вместо findMany со всеми строками — нужен только итог
      db.expense.aggregate({
        _sum: { amount: true },
        where: { tripId, category: { not: "settlement" } },
      }),
      // Кто упомянут в тратах (плательщик/делящие): из них выделяем ушедших, чтобы расчёт
      // долгов не терял их доли (вышел/исключён/забанен — TripMember удалён, траты остались)
      db.expense.findMany({ where: { tripId }, select: { paidById: true, splitWith: true } }),
      db.photo.count({ where: { tripId } }),
      db.journalEntry.count({ where: { tripId } }),
    ]);

  // Группы покрывают все посещённые места с тем же tripId. Суммируем
  // именно их, не связывая общий счётчик с результатом отдельного запроса дней.
  const visitedPlaces = visitedByDay.reduce((sum, day) => sum + day._count._all, 0);
  const totalSpent = expenseAgg._sum.amount ?? 0;

  // Бывшие участники: есть в тратах, но уже не в поездке. Имя/эмодзи/цвет — из профиля
  // пользователя (displayName в TripMember удалён вместе со строкой участника).
  const memberIdSet = new Set(members.map((m) => m.userId));
  const formerIds = [...expenseUserIds(expenseRefs)].filter((id) => !memberIdSet.has(id));
  const formerUsers = formerIds.length
    ? await db.user.findMany({
        where: { id: { in: formerIds } },
        select: { id: true, name: true, emoji: true, color: true, avatarUrl: true },
      })
    : [];
  const formerParticipants = formerUsers.map((u) => ({
    id: u.id,
    name: u.name,
    color: u.color,
    emoji: u.emoji,
    role: null,
    budget: null,
    avatarUrl: u.avatarUrl,
    former: true,
  }));

  // totalBudget = сумма бюджетов участников (если он задан у ВСЕХ), иначе из настроек.
  // Зрители не считаются: они вне денег и бюджета не задают — раньше один зритель без
  // бюджета молча переключал итог на устаревшее общее поле. budgetSource говорит клиенту,
  // откуда число (карандаш в Hero при "members" правит бюджеты участников, а не общее поле).
  const budgetMembers = members.filter((m) => m.role !== "viewer");
  const allHaveBudget = budgetMembers.length > 0 && budgetMembers.every((m) => m.budget != null);
  const calculatedBudget = allHaveBudget
    ? budgetMembers.reduce((sum, m) => sum + (m.budget ?? 0), 0)
    : trip.totalBudget;

  // P1 #6: shared currentDayNumber formula (была своя здесь + другая в ai-summary)
  // 0 = поездка ещё не началась (см. trip-days.ts)
  const currentDayNumber = calculateCurrentDayNumber(trip.startDate, trip.totalDays);
  // Прогресс дней — из той же формулы; раньше здесь была своя математика
  // Date.UTC без месяца, считавшая diffDays от неправильной даты
  const dayProgress = Math.min(100, Math.round((currentDayNumber / trip.totalDays) * 100));
  const placeProgress = totalPlaces > 0 ? Math.round((visitedPlaces / totalPlaces) * 100) : 0;

  // Формируем participants-совместимый формат
  const isReplacementOnly = (s: string) => /^[\uFFFD\s]*$/.test(s);
  // PII (аудит 2026-09-13): email участников — только владельцу, а не всем подряд
  const isOwner = membership!.role === "owner";
  const canInvite = canInviteToTrip(membership.role, trip.allowMemberInvites);
  const visitedMap = new Map(visitedByDay.map((v) => [v.dayId, v._count._all]));
  const participants = members.map((m) => ({
    id: m.userId,
    name: isReplacementOnly(m.displayName) ? m.user.name : m.displayName,
    color: m.color,
    emoji: m.emoji,
    role: m.role,
    budget: m.budget,
    email: isOwner ? m.user.email : null,
    // avatarUrl — аватар вместо эмодзи (лента, бюджет); joinedAt — событие «присоединился» в ленте
    avatarUrl: m.user.avatarUrl,
    joinedAt: m.joinedAt,
    // «Куда переводить долги» в экране расчёта; пусто, если юзер не заполнил
    paymentDetails: m.user.paymentDetails ?? null,
  }));

  return NextResponse.json({
    settings: {
      id: trip.id,
      title: trip.title,
      startDate: trip.startDate,
      endDate: trip.endDate,
      totalDays: trip.totalDays,
      totalBudget: calculatedBudget,
      budgetSource: allHaveBudget ? "members" : "trip",
      currency: trip.currency,
      currentUserId: null,
      inviteCode: canInvite ? trip.inviteCode : null,
      allowMemberInvites: trip.allowMemberInvites,
      tripId: trip.id,
    },
    trip: {
      id: trip.id,
      title: trip.title,
      destination: trip.destination,
      inviteCode: canInvite ? trip.inviteCode : null,
      coverColor: trip.coverColor,
      coverEmoji: trip.coverEmoji,
      status: trip.status,
    },
    participants,
    formerParticipants,
    // members с вложенным user наружу не отдаём — только participants
    currentDayNumber,
    dayProgress,
    placeProgress,
    visitedPlaces,
    totalPlaces,
    totalSpent,
    remainingBudget: calculatedBudget - totalSpent,
    totalPhotos: photos,
    totalJournals: journals,
    days: days.map((d) => ({
      id: d.id,
      dayNumber: d.dayNumber,
      date: d.date,
      city: d.city,
      cityKey: d.cityKey,
      title: d.title,
      summary: d.summary,
      accentColor: d.accentColor,
      placesCount: d._count.places,
      visitedCount: visitedMap.get(d.id) ?? 0,
    })),
  });
}

// PATCH /api/trip?tripId=... { status } или { title } — меняет только владелец
const TRIP_STATUSES = ["planning", "active", "completed"];

export async function PATCH(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const tripId = searchParams.get("tripId") || "";
  if (!tripId) return NextResponse.json({ error: "tripId required" }, { status: 400 });

  const { user, membership, response } = await requireTripMember(req, tripId);
  if (response) return response;
  if (membership!.role !== "owner") {
    return NextResponse.json({ error: "Поездку меняет только владелец" }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const { status, title, allowMemberInvites, rotateInvite } = (body ?? {}) as {
    rotateInvite?: boolean;
    status?: string;
    title?: string;
    allowMemberInvites?: boolean;
  };

  const data: { status?: string; title?: string; allowMemberInvites?: boolean; inviteCode?: string } = {};
  if (rotateInvite === true) data.inviteCode = newTripCode();
  if (status !== undefined) {
    if (!status || !TRIP_STATUSES.includes(status)) {
      return NextResponse.json({ error: "status: planning | active | completed" }, { status: 400 });
    }
    data.status = status;
  }
  if (typeof title === "string") {
    const clean = title.trim().slice(0, 120);
    if (!clean) return NextResponse.json({ error: "Название не может быть пустым" }, { status: 400 });
    data.title = clean;
  }
  if (typeof allowMemberInvites === "boolean") {
    data.allowMemberInvites = allowMemberInvites;
  }
  if (Object.keys(data).length === 0) {
    return NextResponse.json({ error: "Нечего обновлять: жду status, title или allowMemberInvites" }, { status: 400 });
  }

  const updated = await withTripMembers(tripId, async (tx, members) => {
    if (!members.some(m => m.role === "owner" && m.userId === user.id)) return null;
    if (allowMemberInvites === false) {
      // Спрятать поле недостаточно, у участников могла остаться старая ссылка.
      const prev = await tx.trip.findUnique({ where: { id: tripId }, select: { allowMemberInvites: true } });
      if (prev?.allowMemberInvites) data.inviteCode = newTripCode();
    }
    return tx.trip.update({ where: { id: tripId }, data });
  });
  if (!updated) return NextResponse.json({ error: "Поездку меняет только владелец" }, { status: 403 });
  publish(tripId, "trip:updated", {});
  return NextResponse.json({
    ok: true,
    title: updated.title,
    status: updated.status,
    allowMemberInvites: updated.allowMemberInvites,
  });
}
