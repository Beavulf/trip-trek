import { NextRequest, NextResponse } from "next/server";
import { boundedBody } from "@/lib/limited-body";
import { uploadKind } from "@/lib/upload-access";
import { requireUser } from "@/lib/api-auth";
import { tripCreateGate } from "@/lib/app-config";
import { userRateLimit } from "@/lib/rate-limit";
import { pickLodgingInput, toDateKey } from "@/lib/lodging";
import { BASE_CURRENCY } from "@/lib/currencies";
import { sanitizeImportedSplit, pickOriginalAmount } from "@/lib/budget/expense-input";

// POST /api/trip/import — импорт поездки из JSON-бэкапа (формат backup v2.0)
// Создаёт НОВУЮ поездку для текущего пользователя (owner). Все userId-ссылки
// в expenses/photos/journals/messages заменяются на текущего пользователя.
// Все cuid в бэкапе заменяются на новые, чтобы не конфликтовать с существующими.

interface BackupV2 {
  app: string;
  trip: {
    id?: string;
    title: string;
    destination?: string;
    startDate: string;
    endDate?: string | null;
    totalDays: number;
    totalBudget: number;
    currency: string;
    inviteCode?: string;
    coverColor?: string;
    coverEmoji?: string;
    status?: string;
    createdAt?: string;
    updatedAt?: string;
  };
  days: Array<{
    id?: string;
    tripId?: string;
    dayNumber: number;
    date: string;
    city: string;
    cityKey: string;
    title: string;
    summary?: string | null;
    accentColor?: string | null;
  }>;
  places: Array<{
    id?: string;
    tripId?: string;
    name: string;
    description?: string | null;
    category: string;
    lat: number;
    lng: number;
    dayId?: string;
    timeOfDay?: string | null;
    status?: string;
    budget?: number | null;
    address?: string | null;
    notes?: string | null;
    rating?: number | null;
    visitedAt?: string | null;
    order?: number;
    lodgingId?: string | null;
    createdAt?: string;
    updatedAt?: string;
  }>;
  photos?: Array<{
    id?: string;
    tripId?: string;
    url: string;
    thumbUrl?: string | null;
    caption?: string | null;
    placeId?: string | null;
    dayId?: string;
    userId?: string | null;
    lat?: number | null;
    lng?: number | null;
    address?: string | null;
    takenAt?: string;
    createdAt?: string;
  }>;
  expenses?: Array<{
    id?: string;
    tripId?: string;
    amount: number;
    category: string;
    description: string;
    paidById?: string;
    dayId?: string | null;
    splitWith?: string;
    excludeSelf?: boolean;
    settlementKey?: string | null;
    originalAmount?: number | null;
    originalCurrency?: string | null;
    createdAt?: string;
  }>;
  journals?: Array<{
    id?: string;
    tripId?: string;
    dayId?: string;
    userId?: string | null;
    mood?: string | null;
    content: string;
    createdAt?: string;
  }>;
  messages?: Array<{
    id?: string;
    tripId?: string;
    content: string;
    userId?: string | null;
    pinned?: boolean;
    createdAt?: string;
  }>;
  checklist?: Array<{
    id?: string;
    tripId?: string;
    text: string;
    category?: string;
    done?: boolean;
    order?: number;
    createdAt?: string;
  }>;
  info?: Array<{
    id?: string;
    tripId?: string;
    type: string;
    title: string;
    content: string;
    icon?: string | null;
    order?: number;
    createdAt?: string;
  }>;
  phrases?: Array<{
    id?: string;
    tripId?: string;
    category: string;
    ru: string;
    cn: string;
    pinyin: string;
    audio?: string | null;
    favorite?: boolean;
    order?: number;
    createdAt?: string;
  }>;
  foods?: Array<{
    id?: string;
    tripId?: string;
    name: string;
    nameCn?: string | null;
    description?: string;
    city?: string;
    place?: string | null;
    price?: string | null;
    emoji?: string | null;
    imageUrl?: string | null;
    tried?: boolean;
    rating?: number | null;
    order?: number;
    createdAt?: string;
  }>;
  budgetPlans?: Array<{
    id?: string;
    tripId?: string;
    category: string;
    amount: number;
  }>;
  // Проживания (есть только в бэкапах после появления вкладки «Жильё»)
  lodgings?: Array<Record<string, unknown>>;
}

const MAX_IMPORT_BYTES = 20 * 1024 * 1024;

// Prisma-коды «данные не подошли»: слишком длинное значение, дубль, битая ссылка, null/обязательное поле
const IMPORT_DATA_ERROR_CODES = new Set(["P2000", "P2002", "P2003", "P2011", "P2012"]);

export async function POST(req: NextRequest) {
  const { user: authUser, response } = await requireUser(req);
  if (response) return response;
  const userId = authUser!.id;

  // Импорт тяжёлый — 2 в час
  const limited = userRateLimit(req, userId, "import", 2, 60 * 60_000);
  if (limited) return limited;

  const read = await boundedBody(req, MAX_IMPORT_BYTES);
  if (read.error) return read.error;
  let body: BackupV2;
  try {
    body = await read.body.json();
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }
  if (!body?.trip?.title || !Array.isArray(body?.days)) {
    return NextResponse.json({ error: "invalid backup format" }, { status: 400 });
  }

  if ((body.photos && !Array.isArray(body.photos)) || (body.foods && !Array.isArray(body.foods))) {
    return NextResponse.json({ error: "invalid backup format" }, { status: 400 });
  }
  const sources = { members: { some: { userId, role: "owner" } } };
  let skippedMedia = 0;
  // Чтение файла уже завершено. Блокировку держим только пока создаём поездку вместе со всеми данными.
  const imported = await tripCreateGate(userId, async (tx, user) => {
  // Создаём новую поездку и текущего пользователя как owner-участника
  const trip = await tx.trip.create({
    data: {
      title: body.trip.title,
      creationSource: "import",
      destination: body.trip.destination || "Unknown",
      startDate: new Date(body.trip.startDate),
      endDate: body.trip.endDate ? new Date(body.trip.endDate) : null,
      totalDays: body.trip.totalDays || body.days.length,
      totalBudget: body.trip.totalBudget ?? 0,
      // Суммы в бэкапе — USD (единая валюта хранения); чужую метку валюты не принимаем
      currency: BASE_CURRENCY,
      coverColor: body.trip.coverColor || "#f97316",
      coverEmoji: body.trip.coverEmoji || "🌏",
      status: body.trip.status || "active",
      members: {
        create: {
          userId,
          role: "owner",
          displayName: user.name,
          emoji: user.emoji,
          color: user.color,
        },
      },
    },
  });

  // Карта старый dayId → новый dayId
  const dayIdMap = new Map<string, string>();

  // 1) Дни
  for (const d of body.days) {
    const newDay = await tx.day.create({
      data: {
        tripId: trip.id,
        dayNumber: d.dayNumber,
        date: new Date(d.date),
        city: d.city,
        cityKey: d.cityKey,
        title: d.title,
        summary: d.summary || null,
        accentColor: d.accentColor || null,
      },
    });
    if (d.id) dayIdMap.set(d.id, newDay.id);
  }

  // 2) Места (placeId пока не сохраняем — нам важны координаты, день, имя).
  //    Связь с жильём запоминаем: само жильё создаётся позже, шагом 12
  const placesByLodging = new Map<string, string[]>();
  for (const p of body.places || []) {
    const newDayId = p.dayId ? dayIdMap.get(p.dayId) : null;
    if (!newDayId) continue; // пропускаем места без привязки к дню
    const newPlace = await tx.place.create({
      data: {
        tripId: trip.id,
        dayId: newDayId,
        name: p.name,
        description: p.description || null,
        category: p.category,
        lat: p.lat,
        lng: p.lng,
        timeOfDay: p.timeOfDay || null,
        status: p.status || "planned",
        budget: p.budget ?? null,
        address: p.address || null,
        notes: p.notes || null,
        rating: p.rating ?? null,
        visitedAt: p.visitedAt ? new Date(p.visitedAt) : null,
        order: p.order ?? 0,
      },
    });
    if (p.lodgingId) placesByLodging.set(p.lodgingId, [...(placesByLodging.get(p.lodgingId) ?? []), newPlace.id]);
  }

  // Ссылка из JSON сама по себе не даёт прав. Переносим только кадры из своих поездок.
  for (const ph of body.photos || []) {
    const newDayId = ph?.dayId ? dayIdMap.get(ph.dayId) : null;
    const source = newDayId && uploadKind(ph.url) === "photo" && await tx.photo.findFirst({
      where: { url: ph.url, trip: sources },
      select: { url: true, thumbUrl: true, hiddenFromPublic: true, width: true, height: true },
    });
    if (!newDayId || !source) { skippedMedia++; continue; }
    await tx.photo.create({
      data: {
        tripId: trip.id,
        dayId: newDayId,
        ...source,
        thumbUrl: uploadKind(source.thumbUrl) === "photo" ? source.thumbUrl : null,
        caption: ph.caption || null,
        lat: ph.lat ?? null,
        lng: ph.lng ?? null,
        address: ph.address || null,
        userId,
        takenAt: ph.takenAt ? new Date(ph.takenAt) : new Date(),
      },
    });
  }

  // 4) Траты — paidById → текущий пользователь. Переводы между прежними участниками не переносим:
  //    плательщик подменяется на импортёра, получателей в новой поездке нет — запись превратилась бы
  //    в «переводы самому себе» и раздула «потратил» у импортёра. Делёж чистим от id прежних
  //    участников (в новой поездке только владелец): трата становится личной, а не долгом «в никуда».
  const importerOnly = new Set([userId]);
  for (const ex of body.expenses || []) {
    if (ex.category === "settlement") continue;
    const newDayId = ex.dayId ? dayIdMap.get(ex.dayId) : null;
    const split = sanitizeImportedSplit(ex.splitWith, userId, importerOnly, ex.excludeSelf);
    await tx.expense.create({
      data: {
        tripId: trip.id,
        amount: ex.amount,
        category: ex.category,
        description: ex.description,
        paidById: userId,
        dayId: newDayId || null,
        splitWith: split.splitWith,
        excludeSelf: split.excludeSelf,
        // «≈ 100 CNY» под суммой в истории: исходная сумма и валюта переживают бэкап
        ...pickOriginalAmount(ex.originalAmount, ex.originalCurrency),
      },
    });
  }

  // 5) Записи дневника
  for (const j of body.journals || []) {
    const newDayId = j.dayId ? dayIdMap.get(j.dayId) : null;
    if (!newDayId) continue;
    await tx.journalEntry.create({
      data: {
        tripId: trip.id,
        dayId: newDayId,
        userId,
        mood: j.mood || null,
        content: j.content,
      },
    });
  }

  // 6) Сообщения на доске
  for (const m of body.messages || []) {
    await tx.boardMessage.create({
      data: {
        tripId: trip.id,
        content: m.content,
        userId,
        pinned: !!m.pinned,
      },
    });
  }

  // 7) Чек-лист
  for (const c of body.checklist || []) {
    await tx.checklistItem.create({
      data: {
        tripId: trip.id,
        text: c.text,
        category: c.category || "preparation",
        done: !!c.done,
        order: c.order ?? 0,
      },
    });
  }

  // 8) Инфо-блоки
  for (const inf of body.info || []) {
    await tx.infoItem.create({
      data: {
        tripId: trip.id,
        type: inf.type,
        title: inf.title,
        content: inf.content,
        icon: inf.icon || null,
        order: inf.order ?? 0,
      },
    });
  }

  // 9) Фразы разговорника
  for (const p of body.phrases || []) {
    await tx.phrase.create({
      data: {
        tripId: trip.id,
        category: p.category,
        ru: p.ru,
        cn: p.cn,
        pinyin: p.pinyin,
        audio: p.audio || null,
        favorite: !!p.favorite,
        order: p.order ?? 0,
      },
    });
  }

  // 10) Блюда
  for (const f of body.foods || []) {
    const source = f.imageUrl && uploadKind(f.imageUrl) === "food" ? await tx.foodItem.findFirst({
      where: { imageUrl: f.imageUrl, trip: sources }, select: { imageUrl: true },
    }) : null;
    if (f.imageUrl && !source) skippedMedia++;
    await tx.foodItem.create({
      data: {
        tripId: trip.id,
        name: f.name,
        nameCn: f.nameCn || null,
        description: f.description || "",
        city: f.city || "",
        place: f.place || null,
        price: f.price || null,
        emoji: f.emoji || null,
        imageUrl: source?.imageUrl ?? null,
        tried: !!f.tried,
        rating: f.rating ?? null,
        order: f.order ?? 0,
      },
    });
  }

  // 11) Планы бюджета
  for (const b of body.budgetPlans || []) {
    await tx.budgetPlan.upsert({
      where: { tripId_category: { tripId: trip.id, category: b.category } },
      update: { amount: b.amount },
      create: { tripId: trip.id, category: b.category, amount: b.amount },
    });
  }

  // 12) Проживания — через тот же нормализатор, что и POST /api/lodgings: даты в бэкапе
  //     лежат ISO-строками, а нормализатор ждёт ключ ГГГГ-ММ-ДД. Битые записи пропускаем.
  for (const l of body.lodgings || []) {
    const parsed = pickLodgingInput(
      {
        ...l,
        checkIn: typeof l.checkIn === "string" ? toDateKey(l.checkIn) : l.checkIn,
        checkOut: typeof l.checkOut === "string" ? toDateKey(l.checkOut) : l.checkOut,
      },
      "create"
    );
    if (!parsed.ok || !parsed.data.name || !parsed.data.checkIn || !parsed.data.checkOut) continue;
    const { name, checkIn, checkOut, ...rest } = parsed.data;
    const lodging = await tx.lodging.create({ data: { ...rest, name, checkIn, checkOut, tripId: trip.id } });
    // Без связи сумма перенесённого отеля считалась бы дважды: и в месте, и в цене жилья
    const linked = typeof l.id === "string" ? placesByLodging.get(l.id) : undefined;
    if (linked) await tx.place.updateMany({ where: { id: { in: linked } }, data: { lodgingId: lodging.id } });
  }


    return trip;
  }, {
    // Дефолт интерактивной транзакции Prisma — 5 с: большой бэкап (сотни мест и трат
    // отдельными create) упирался в него и отдавал 500 «Transaction already closed»
    timeout: 60_000,
    maxWait: 10_000,
  }).catch((e: unknown) => {
    // Битый бэкап (неверный тип поля, невалидная дата, нарушение ограничения) — ошибка
    // файла, а не сервера: 400 с понятным текстом. Остальное (БД недоступна, таймаут) — 500.
    const name = (e as { name?: string } | null)?.name;
    const code = (e as { code?: string } | null)?.code;
    if (name === "PrismaClientValidationError" || (typeof code === "string" && IMPORT_DATA_ERROR_CODES.has(code))) {
      console.error("[import] backup rejected", { name, code });
      return null;
    }
    throw e;
  });
  if (!imported) {
    return NextResponse.json({ error: "Не удалось импортировать: файл бэкапа повреждён или не подходит" }, { status: 400 });
  }

  if (!imported.ok) return NextResponse.json(imported.body, { status: imported.status });
  return NextResponse.json({ ok: true, tripId: imported.trip.id, title: imported.trip.title, skippedMedia });
}
