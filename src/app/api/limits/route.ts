import { NextRequest, NextResponse } from "next/server";
import { initialTripBudget } from "@/lib/budget/money";
import { buildInitialDays, dayDateFor, dayEndFor, MAX_INITIAL_DAYS } from "@/lib/trip-days";
import { keyToStoredDate } from "@/lib/lodging";
import { db } from "@/lib/db";
import { requireUser, requireTripMember } from "@/lib/api-auth";
import { getPlanLimits, tripCreateGate } from "@/lib/app-config";
import { tripMemberCapacity } from "@/lib/trip-join";
import { isPremiumUser } from "@/lib/premium";

const PREMIUM_LIMITS = {
  maxTrips: Infinity,
  maxMembers: Infinity,
};

// GET /api/limits — лимиты текущего пользователя (сессия)
export async function GET(req: NextRequest) {
  const { user, response } = await requireUser(req);
  if (response) return response;

  const dbUser = await db.user.findUnique({ where: { id: user!.id }, select: { plan: true, planExpiry: true } });
  if (!dbUser) return NextResponse.json({ error: "User not found" }, { status: 404 });

  const premium = isPremiumUser(dbUser);
  // Лимиты free-плана настраиваются админом (Настройки → Приложение)
  const [freeLimits, settings, trips] = await Promise.all([
    getPlanLimits(),
    db.appSettings.findUnique({ where: { id: "app" }, select: { selfUpgradeEnabled: true } }),
    db.tripMember.findMany({
      where: { userId: user!.id, role: "owner" },
      select: {
        tripId: true,
        trip: { select: { _count: { select: { members: { where: { role: { not: "viewer" } } } } } } },
      },
    }),
  ]);
  const limits = premium ? PREMIUM_LIMITS : freeLimits;
  const tripCount = trips.length;
  const tripLimits = trips.map((m) => ({
    tripId: m.tripId,
    memberCount: m.trip._count.members,
    maxMembers: limits.maxMembers === Infinity ? null : limits.maxMembers,
    canInvite: m.trip._count.members < limits.maxMembers,
  }));

  return NextResponse.json({
    plan: premium ? "premium" : "free",
    isPremium: premium,
    selfUpgradeEnabled: settings?.selfUpgradeEnabled === true,
    planExpiry: dbUser.planExpiry,
    limits: {
      maxTrips: limits.maxTrips === Infinity ? null : limits.maxTrips,
      maxMembers: limits.maxMembers === Infinity ? null : limits.maxMembers,
    },
    usage: {
      trips: tripCount,
      canCreateTrip: tripCount < limits.maxTrips,
    },
    trips: tripLimits,
  });
}

// POST /api/limits — создать поездку с проверкой лимитов (owner = session)
export async function POST(req: NextRequest) {
  const { user, response } = await requireUser(req);
  if (response) return response;

  const body = await req.json().catch(() => null);
  const budget = initialTripBudget(body?.totalBudget);
  if (budget === null) return NextResponse.json({ error: "Проверьте сумму бюджета" }, { status: 400 });
  const { title, destination, startDate, totalDays, displayName, emoji, color, coverEmoji, coverColor } = body ?? {};

  if (typeof title !== "string" || !title.trim()) {
    return NextResponse.json({ error: "title required" }, { status: 400 });
  }

  const count = totalDays ?? 12;
  if (!Number.isInteger(count) || count < 1 || count > MAX_INITIAL_DAYS ||
      (startDate !== undefined && (typeof startDate !== "string" || !keyToStoredDate(startDate))) ||
      (destination != null && typeof destination !== "string")) {
    return NextResponse.json({ error: "Проверьте даты и направление" }, { status: 400 });
  }
  const start = dayDateFor(new Date(startDate ?? Date.now()), 1);
  // Старый клиент создавал маршрут без дней. Новая форма явно передаёт выбор владельца.
  const days = body.createDays === true ? buildInitialDays(start, count, destination ?? "") : null;
  const result = await tripCreateGate(user!.id, (tx) => tx.trip.create({
    data: {
      title: title.trim().slice(0, 100),
      creationSource: "blank",
      destination: destination?.trim().slice(0, 100) || "Направление не указано",
      startDate: start,
      totalDays: count,
      ...(days && { endDate: dayEndFor(start, days.length), days: { create: days } }),
      totalBudget: budget,
      coverEmoji: coverEmoji || emoji || "🌏",
      coverColor: coverColor || color || "#f97316",
      members: {
        create: {
          userId: user!.id,
          role: "owner",
          displayName: displayName || user!.name || "Я",
          emoji: emoji || "👤",
          color: color || "#f97316",
        },
      },
    },
    include: { members: true },
  }));
  if (!result.ok) return NextResponse.json(result.body, { status: result.status });
  return NextResponse.json(result.trip);
}

// PATCH /api/limits — лимит участников при приглашении
export async function PATCH(req: NextRequest) {
  const { response } = await requireUser(req);
  if (response) return response;

  const { tripId } = await req.json().catch(() => null) ?? {};
  if (typeof tripId !== "string" || !tripId) return NextResponse.json({ error: "tripId required" }, { status: 400 });

  const { response: memberResp } = await requireTripMember(req, tripId);
  if (memberResp) return memberResp;

  const members = await db.tripMember.findMany({ where: { tripId }, select: { userId: true, role: true } });
  const { current: memberCount, maxMembers } = await tripMemberCapacity(members);

  if (memberCount >= maxMembers) {
    return NextResponse.json(
      {
        canInvite: false,
        error: `Лимит участников (${maxMembers}) исчерпан. Владелец поездки может перейти на Premium.`,
        upgrade: true,
        current: memberCount,
        max: maxMembers === Infinity ? null : maxMembers,
      },
      { status: 403 }
    );
  }

  return NextResponse.json({
    canInvite: true,
    current: memberCount,
    max: maxMembers === Infinity ? null : maxMembers,
  });
}
