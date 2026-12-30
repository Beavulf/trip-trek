import { canInviteToTrip } from "@/lib/trip-members";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/api-auth";
import { maskKey, validateAiBaseUrl } from "@/lib/ai-key";
import { isPremiumUser } from "@/lib/premium";
import { withKeyLock } from "@/lib/key-lock";
import { applyPatch, sanitizePatch, sanitizeState } from "@/lib/onboarding-state";
import { isAvatarUploadUrl, isProfileEmoji } from "@/lib/avatar-presets";
import { userRateLimit } from "@/lib/rate-limit";
import { isTimeZone } from "@/lib/split/reminders";

// GET /api/user — профиль текущего пользователя (сессия)
export async function GET(req: NextRequest) {
  const { user: authUser, response } = await requireUser(req);
  if (response) return response;
  const userId = authUser!.id;

  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      name: true,
      emoji: true,
      color: true,
      avatarUrl: true,
      plan: true,
      planExpiry: true,
      createdAt: true,
      // Ключ ИИ наружу не отдаём — ниже превращаем в замаскированный хвост.
      // Адрес и модель — не секреты, возвращаются как есть (для UI профиля).
      aiApiKey: true,
      aiBaseUrl: true,
      aiModel: true,
      // Реквизиты для возврата: юзер видит и правит свои (не секрет для себя)
      paymentDetails: true,
    },
  });

  if (!user) return NextResponse.json({ error: "user not found" }, { status: 404 });

  const [photos, spent, journals, messages, visitedPlaces, donations] = await Promise.all([
    db.photo.count({ where: { userId } }),
    // Переводы (settlement) — не траты: каждая отметка «Перевели» раньше накручивала «Потрачено» и
    // выдавала «Шопоголика»/«Тяжеловеса» (как и в /api/trip, итог трат считается без переводов).
    // Сумма — агрегатом в БД: раньше выгружались все траты пользователя ради одного числа
    db.expense.aggregate({ where: { paidById: userId, category: { not: "settlement" } }, _sum: { amount: true } }),
    db.journalEntry.count({ where: { userId } }),
    db.boardMessage.count({ where: { userId } }),
    db.place.count({
      where: {
        status: "visited",
        trip: { members: { some: { userId } } },
      },
    }),
    // Бейдж «Поддержал проект»: только привязанные донаты (ADR-0011) — запрос ПОСЛЕДНИМ,
    // в хвосте деструктуризации (перестановка в середине сдвигала visitedPlaces/donations)
    db.donation.count({ where: { matchedUserId: userId } }),
  ]);

  const memberships = await db.tripMember.findMany({
    where: { userId },
    include: {
      trip: {
        select: {
          id: true,
          title: true,
          destination: true,
          coverColor: true,
          coverEmoji: true,
          startDate: true,
          endDate: true,
          totalDays: true,
          status: true,
          inviteCode: true,
          allowMemberInvites: true,
          _count: {
            select: {
              places: true,
              photos: true,
              expenses: true,
              journals: true,
              members: true,
            },
          },
        },
      },
    },
    orderBy: { joinedAt: "desc" },
  });

  const trips = memberships.map((m) => ({
    id: m.trip.id,
    title: m.trip.title,
    destination: m.trip.destination,
    coverColor: m.trip.coverColor,
    coverEmoji: m.trip.coverEmoji,
    startDate: m.trip.startDate,
    endDate: m.trip.endDate,
    totalDays: m.trip.totalDays,
    status: m.trip.status,
    // та же политика, что в GET /api/trip: без allowMemberInvites код — только владельцу
    inviteCode: canInviteToTrip(m.role, m.trip.allowMemberInvites) ? m.trip.inviteCode : null,
    role: m.role,
    members: m.trip._count.members,
    places: m.trip._count.places,
    photos: m.trip._count.photos,
    expenses: m.trip._count.expenses,
    journals: m.trip._count.journals,
  }));

  const totalSpent = spent._sum.amount ?? 0;
  const isPremium = isPremiumUser(user);

  const unlocked: { emoji: string; label: string; unlocked: boolean }[] = [];
  if (trips.length >= 1) unlocked.push({ emoji: "🌏", label: "Первое путешествие", unlocked: true });
  if (trips.length >= 3) unlocked.push({ emoji: "🗺️", label: "Исследователь", unlocked: true });
  if (trips.length >= 5) unlocked.push({ emoji: "✈️", label: "Глобал-тревелер", unlocked: true });
  if (photos >= 10) unlocked.push({ emoji: "📸", label: "Фотограф", unlocked: true });
  if (photos >= 50) unlocked.push({ emoji: "🎬", label: "Папарацци", unlocked: true });
  if (journals >= 5) unlocked.push({ emoji: "📔", label: "Дневник", unlocked: true });
  if (journals >= 20) unlocked.push({ emoji: "✍️", label: "Летописец", unlocked: true });
  if (totalSpent >= 100) unlocked.push({ emoji: "💰", label: "Шопоголик", unlocked: true });
  if (totalSpent >= 1000) unlocked.push({ emoji: "💎", label: "Тяжеловес", unlocked: true });
  if (messages >= 10) unlocked.push({ emoji: "💬", label: "Болтун", unlocked: true });
  if (messages >= 50) unlocked.push({ emoji: "📢", label: "Оратор", unlocked: true });
  if (visitedPlaces >= 10) unlocked.push({ emoji: "📍", label: "Маршрут", unlocked: true });
  // По isPremiumUser, а не по голому plan: с истёкшим сроком штамп оставался «оттиснутым»,
  // хотя карточка рядом уже предлагала купить Premium
  if (isPremium) unlocked.push({ emoji: "👑", label: "Premium", unlocked: true });
  if (donations > 0) unlocked.push({ emoji: "❤️", label: "Поддержал проект", unlocked: true });

  const allAchievements = [
    { emoji: "🌏", label: "Первое путешествие", req: "1 поездка" },
    { emoji: "🗺️", label: "Исследователь", req: "3 поездки" },
    { emoji: "✈️", label: "Глобал-тревелер", req: "5 поездок" },
    { emoji: "📸", label: "Фотограф", req: "10 фото" },
    { emoji: "🎬", label: "Папарацци", req: "50 фото" },
    { emoji: "📔", label: "Дневник", req: "5 записей" },
    { emoji: "✍️", label: "Летописец", req: "20 записей" },
    { emoji: "💰", label: "Шопоголик", req: "$100 потрачено" },
    { emoji: "💎", label: "Тяжеловес", req: "$1000 потрачено" },
    { emoji: "💬", label: "Болтун", req: "10 сообщений" },
    { emoji: "📢", label: "Оратор", req: "50 сообщений" },
    { emoji: "📍", label: "Маршрут", req: "10 посещённых мест" },
    { emoji: "👑", label: "Premium", req: "Premium подписка" },
    { emoji: "❤️", label: "Поддержал проект", req: "Донат через «Поддержать»" },
  ];

  const ownedTrips = trips.filter((t) => t.role === "owner").length;
  const maxOwnedTrips = isPremium ? null : 1;
  const maxMembersPerTrip = isPremium ? null : 5;

  const { aiApiKey, aiBaseUrl, aiModel, ...safeUser } = user;

  return NextResponse.json({
    ...safeUser,
    aiKeyTail: aiApiKey ? maskKey(aiApiKey) : null,
    aiBaseUrl: aiBaseUrl ?? "",
    aiModel: aiModel ?? "",
    isPremium,
    stats: {
      trips: trips.length,
      ownedTrips,
      photos,
      totalSpent: Math.round(totalSpent * 100) / 100,
      journals,
      messages,
      visitedPlaces,
    },
    limits: {
      maxOwnedTrips,
      maxMembersPerTrip,
      canCreateTrip: isPremium || ownedTrips < 1,
    },
    trips,
    achievements: allAchievements.map((a) => ({
      ...a,
      unlocked: unlocked.some((u) => u.label === a.label),
    })),
  });
}

// PATCH /api/user — обновить свой профиль
export async function PATCH(req: NextRequest) {
  const { user: authUser, response } = await requireUser(req);
  if (response) return response;
  const userId = authUser!.id;

  // Потолок на запись профиля: обучение и профиль пишут сюда часто, но не сотнями в час
  const limited = userRateLimit(req, userId, "user-patch", 300, 60 * 60_000);
  if (limited) return limited;

  // Битое тело — 400, а не необработанное исключение (500)
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "invalid body" }, { status: 400 });
  }
  const { name, emoji, color, avatarUrl, aiApiKey, aiBaseUrl, aiModel, onboardingCompleted, onboardingState, paymentDetails, timeZone } = body;

  const data: Record<string, unknown> = {};
  if (typeof name === "string" && name.trim()) data.name = name.trim().slice(0, 80);
  // Эмодзи дублируется в TripMember всех поездок и виден участникам: принимаем один эмодзи, не любую строку
  if (emoji !== undefined) {
    if (!isProfileEmoji(emoji)) {
      return NextResponse.json({ error: "emoji: недопустимое значение" }, { status: 400 });
    }
    data.emoji = emoji;
  }
  if (typeof color === "string" && color.match(/^#[0-9a-fA-F]{6}$/)) data.color = color;
  // avatarUrl: строка — установить фото, null — убрать фото (вернуться к эмодзи).
  // Принимаем только пути аватарок этого инстанса: произвольная строка позже
  // уходила аргументом в storageRemove при следующей загрузке аватара, и через
  // это можно было удалить чужой файл (аудит 2026-09-12). Одной проверки префикса мало:
  // `/uploads/avatars/avatar-x/../../<файл>` проходил её и вёл в чужое фото — поэтому
  // имя проверяется целиком (isAvatarUploadUrl), без слэшей и точек.
  if (typeof avatarUrl === "string") {
    if (!isAvatarUploadUrl(avatarUrl)) {
      return NextResponse.json({ error: "avatarUrl: недопустимый путь" }, { status: 400 });
    }
    const own = await db.user.findFirst({ where: { id: userId, avatarUrl }, select: { id: true } });
    if (!own) return NextResponse.json({ error: "Загрузите фото профиля файлом" }, { status: 400 });
  }
  if (avatarUrl === null) data.avatarUrl = null;
  // Ключ ИИ (BYOK): строка — установить, null — убрать. Валидация мягкая:
  // ключи бывают разной длины, главное — не логировать и не отдавать наружу.
  // Чистим мусор вставки: проболы/переводы строк внутри, кавычки по краям.
  if (typeof aiApiKey === "string") {
    const cleaned = aiApiKey.trim().replace(/\s+/g, "").replace(/^["'`]+|["'`]+$/g, "");
    if (cleaned) data.aiApiKey = cleaned;
  }
  if (aiApiKey === null) data.aiApiKey = null;
  // Свой адрес провайдера (полный BYOK): та же https-валидация, что в админке —
  // на этот URL сервер ходит с Bearer-ключом. Адрес без своего ключа игнорируется
  // резолвом, но хранить его не запрещаем: ключ могут добавить позже.
  if (aiBaseUrl !== undefined) {
    if (typeof aiBaseUrl === "string" && aiBaseUrl.trim()) {
      const checked = validateAiBaseUrl(aiBaseUrl.trim());
      if (!checked.ok) {
        return NextResponse.json({ error: `aiBaseUrl: ${checked.error}` }, { status: 400 });
      }
      data.aiBaseUrl = checked.value;
    } else {
      data.aiBaseUrl = null;
    }
  }
  if (aiModel !== undefined) {
    const trimmed = typeof aiModel === "string" ? aiModel.trim().slice(0, 120) : "";
    data.aiModel = trimmed || null;
  }
  // Обучение: true — тур пройден или пропущен, false — сброс («Пройти заново» в профиле)
  if (typeof onboardingCompleted === "boolean") {
    data.onboardingCompletedAt = onboardingCompleted ? new Date() : null;
  }
  // Подробный прогресс обучения — патч, а не целиком: две вкладки/устройства не затирают друг друга.
  // Невалидный патч молча игнорируем (обучение не должно ломать сохранение профиля)
  const onboardingPatch = onboardingState !== undefined ? sanitizePatch(onboardingState) : null;
  // Реквизиты для возврата: произвольная строка (карта/телефон), null — убрать.
  // Не секретнее имени: юзер сам решает, что сюда писать, видят только участники
  // его поездок (GET /api/trip participants), публичные выгрузки поле не отдают
  if (paymentDetails !== undefined) {
    data.paymentDetails =
      typeof paymentDetails === "string" ? paymentDetails.trim().slice(0, 300) || null : null;
  }

  // Пояс устройства: по нему считается «днём» для автонапоминаний о долгах
  if (timeZone !== undefined) {
    if (!isTimeZone(timeZone)) return NextResponse.json({ error: "timeZone: неизвестный пояс" }, { status: 400 });
    data.timeZone = timeZone;
  }

  if (Object.keys(data).length === 0 && !onboardingPatch) {
    return NextResponse.json({ error: "no fields to update" }, { status: 400 });
  }

  const update = () =>
    db.user.update({
      where: { id: userId },
      data,
      // aiApiKey нужен только чтобы отдать маску aiKeyTail — сам ключ наружу не идёт;
      // адрес/модель возвращаем, чтобы UI профиля синхронизировался без перезагрузки
      select: { id: true, name: true, emoji: true, color: true, avatarUrl: true, aiApiKey: true, aiBaseUrl: true, aiModel: true, onboardingCompletedAt: true, onboardingState: true, paymentDetails: true },
    });
  // Слияние патча = чтение + запись: под замком на пользователя, иначе два быстрых закрытия
  // обучения подряд (пауза + отметка) затёрли бы друг друга
  const user = onboardingPatch
    ? await withKeyLock(`onboarding:${userId}`, async () => {
        const cur = await db.user.findUnique({ where: { id: userId }, select: { onboardingState: true } });
        data.onboardingState = applyPatch(sanitizeState(cur?.onboardingState), onboardingPatch, new Date());
        return update();
      })
    : await update();

  if (data.name || data.emoji || data.color) {
    const memberUpdate: Record<string, unknown> = {};
    if (data.name) memberUpdate.displayName = data.name;
    if (data.emoji) memberUpdate.emoji = data.emoji;
    if (data.color) memberUpdate.color = data.color;
    await db.tripMember.updateMany({
      where: { userId },
      data: memberUpdate,
    });
  }

  const { aiApiKey: _key, ...safeUser } = user;
  return NextResponse.json({
    ...safeUser,
    // Клиент сразу показывает «Свой ключ подключён (…хвост)» без перезагрузки
    aiKeyTail: _key ? maskKey(_key) : null,
    aiBaseUrl: safeUser.aiBaseUrl ?? "",
    aiModel: safeUser.aiModel ?? "",
    onboardingCompleted: safeUser.onboardingCompletedAt != null,
    onboardingState: sanitizeState(safeUser.onboardingState),
  });
}
