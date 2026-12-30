import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireTripMember } from "@/lib/api-auth";
import { EXPENSE_CATEGORIES } from "@/lib/types";
import { currencySymbol } from "@/lib/currencies";
import { userRateLimit } from "@/lib/rate-limit";

// GET /api/search?q=…&tripId=… — поиск только внутри поездки участника.
// Сверяем слова сразу по нескольким полям. Для выдачи не нужны полные записи.
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const q = searchParams.get("q")?.trim().toLowerCase() ?? "";
  const tripId = searchParams.get("tripId");

  if (!q || q.length < 2) return NextResponse.json({ results: [] });
  if (!tripId) {
    return NextResponse.json({ error: "tripId required" }, { status: 400 });
  }

  const { user, response } = await requireTripMember(req, tripId);
  if (response) return response;

  // Поиск грузит все таблицы поездки и фильтрует в JS — без лимита один
  // участник мог крутить это безостановочно (аудит 2026-09-12)
  const limited = userRateLimit(req, user!.id, "search", 30, 60_000);
  if (limited) return limited;

  const trip = await db.trip.findUnique({ where: { id: tripId }, select: { currency: true } });
  const sym = currencySymbol(trip?.currency);

  // каждое слово запроса должно встретиться хотя бы в одном из полей
  const words = q.split(/\s+/).filter(Boolean);
  const matches = (fields: (string | null | undefined)[]) => {
    const hay = fields.filter(Boolean).map((f) => f!.toLowerCase());
    return words.every((w) => hay.some((f) => f.includes(w)));
  };

  const results: Array<{
    id: string;
    type: "city" | "place" | "phrase" | "food" | "expense" | "journal" | "lodging";
    title: string;
    subtitle: string;
    meta?: string;
    icon: string;
    dayNumber?: number | null;
    cityKey?: string | null;
  }> = [];

  const [days, places, phrases, foods, expenses, journals, lodgings] = await Promise.all([
    db.day.findMany({ where: { tripId }, select: { id: true, dayNumber: true, city: true, cityKey: true, title: true }, orderBy: { dayNumber: "asc" } }),
    db.place.findMany({ where: { tripId }, select: { id: true, dayId: true, name: true, description: true, address: true, notes: true } }),
    db.phrase.findMany({ where: { tripId }, select: { id: true, ru: true, cn: true, pinyin: true } }),
    db.foodItem.findMany({ where: { tripId }, select: { id: true, name: true, nameCn: true, description: true, place: true, emoji: true, price: true } }),
    db.expense.findMany({ where: { tripId }, select: { id: true, description: true, category: true, amount: true } }),
    db.journalEntry.findMany({ where: { tripId }, select: { id: true, content: true, mood: true, dayId: true } }),
    db.lodging.findMany({ where: { tripId }, select: { id: true, name: true, nameLocal: true, city: true, address: true, bookingRef: true, notes: true }, orderBy: { checkIn: "asc" } }),
  ]);

  const dayById = new Map(days.map((d) => [d.id, d]));

  // Города из дней маршрута — ведут на карту с фильтром по городу
  const seenCities = new Set<string>();
  for (const d of days) {
    if (!d.city || seenCities.has(d.city)) continue;
    if (matches([d.city, d.title])) {
      seenCities.add(d.city);
      results.push({
        id: `city-${d.cityKey || d.city}`,
        type: "city",
        title: d.city,
        subtitle: `День ${d.dayNumber}${d.title ? ` · ${d.title}` : ""}`,
        meta: "Город",
        icon: "🏙️",
        dayNumber: d.dayNumber,
        cityKey: d.cityKey,
      });
    }
  }

  for (const p of places) {
    const day = dayById.get(p.dayId);
    if (!matches([p.name, p.description, p.address, p.notes])) continue;
    results.push({
      id: `place-${p.id}`,
      type: "place",
      title: p.name,
      subtitle: p.description?.slice(0, 80) || p.address || "",
      meta: `${day?.city ?? ""} · День ${day?.dayNumber ?? ""}`,
      icon: "📍",
      dayNumber: day?.dayNumber ?? null,
    });
  }

  for (const p of phrases) {
    if (!matches([p.ru, p.cn, p.pinyin])) continue;
    results.push({
      id: `phrase-${p.id}`,
      type: "phrase",
      title: p.ru,
      subtitle: `${p.cn} · ${p.pinyin}`,
      meta: "Фраза",
      icon: "💬",
    });
  }

  for (const f of foods) {
    if (!matches([f.name, f.nameCn, f.description, f.place])) continue;
    results.push({
      id: `food-${f.id}`,
      type: "food",
      title: f.name,
      subtitle: f.description.slice(0, 80),
      meta: `${f.emoji || "🍽️"} ${f.price || ""}`,
      icon: f.emoji || "🍽️",
    });
  }

  for (const e of expenses) {
    const category = EXPENSE_CATEGORIES[e.category]?.label ?? e.category;
    if (!matches([e.description, e.category, category])) continue;
    results.push({
      id: `expense-${e.id}`,
      type: "expense",
      title: e.description,
      subtitle: `${sym}${e.amount} · ${category}`,
      meta: "Трата",
      icon: "💸",
    });
  }

  for (const l of lodgings) {
    if (!matches([l.name, l.nameLocal, l.city, l.address, l.bookingRef, l.notes])) continue;
    results.push({
      id: `lodging-${l.id}`,
      type: "lodging",
      title: l.name,
      subtitle: l.address?.slice(0, 80) || l.city || "",
      meta: "Жильё",
      icon: "🏨",
    });
  }

  for (const j of journals) {
    if (!matches([j.content, j.mood])) continue;
    const day = dayById.get(j.dayId);
    results.push({
      id: `journal-${j.id}`,
      type: "journal",
      title: j.content.slice(0, 60) + (j.content.length > 60 ? "…" : ""),
      subtitle: j.mood || "",
      meta: `Дневник · ${day?.city ?? ""}`,
      icon: "📔",
      dayNumber: day?.dayNumber ?? null,
    });
  }

  return NextResponse.json({ results: results.slice(0, 30) });
}
