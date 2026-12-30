import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireTripEditor } from "@/lib/api-auth";
import { lockTripCalendar } from "@/lib/trip-calendar";
import { dayDateFor, dayEndFor } from "@/lib/trip-days";
import { publish } from "@/lib/ws-bus";
import { claimFirstDayAdded } from "@/lib/trip-activation";

// GET удалён (аудит перфоманса 2026-09-13): модель чтения дней+мест —
// GET /api/route (useRoute/useRouteDays). Здесь остались только мутации.

// POST /api/days — добавить новый день
export async function POST(req: NextRequest) {
  const body = await req.json();
  const { tripId, city, cityKey, title, summary, accentColor } = body;

  const { user, response } = await requireTripEditor(req, tripId);
  if (response) return response;

  if (!tripId) return NextResponse.json({ error: "tripId required" }, { status: 400 });

  // create+trip.update+claim атомарно — как places: claim «первый день blank-поездки»
  // — единственный способ показать цель first_day_added ровно один раз на поездку
  const result = await db.$transaction(async (tx) => {
    const trip = await lockTripCalendar(tx, tripId);
    if (!trip) return null;
    const maxDay = await tx.day.findFirst({
      where: { tripId },
      orderBy: { dayNumber: "desc" },
      select: { dayNumber: true },
    });
    const newDayNumber = (maxDay?.dayNumber ?? 0) + 1;
    const newDate = dayDateFor(trip.startDate, newDayNumber);
    const day = await tx.day.create({
      data: {
        tripId,
        dayNumber: newDayNumber,
        date: newDate,
        city: city || "Новый город",
        cityKey: cityKey || "custom",
        title: title || `День ${newDayNumber}`,
        summary: summary || "",
        accentColor: accentColor || "#f97316",
      },
    });
    // Обновим totalDays и endDate в поездке: endDate = конец последнего дня маршрута
    const endDate = dayEndFor(new Date(trip.startDate), newDayNumber);
    await tx.trip.update({
      where: { id: tripId },
      data: {
        totalDays: newDayNumber,
        endDate,
      },
    });
    const firstDayAdded = await claimFirstDayAdded(tx, tripId);
    return { day, firstDayAdded };
  });
  if (!result) return NextResponse.json({ error: "trip not found" }, { status: 404 });
  const { day, firstDayAdded } = result;

  // Молчаливая инвалидация (place:updated не входит в NOTIFICATION_MAP) —
  // чужие участники рефетчат маршрут и поездку
  publish(tripId, "place:updated", { dayId: day.id }, user?.id);
  return NextResponse.json({ ...day, firstDayAdded });
}

// DELETE /api/days?id=... — удалить день
export async function DELETE(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const id = searchParams.get("id");
  if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });

  const day = await db.day.findUnique({ where: { id }, select: { tripId: true, dayNumber: true } });
  if (!day) return NextResponse.json({ error: "day not found" }, { status: 404 });

  const { user, response } = await requireTripEditor(req, day.tripId);
  if (response) return response;

  const result = await db.$transaction(async (tx) => {
    const trip = await lockTripCalendar(tx, day.tripId);
    if (!trip) return "missing";
    const days = await tx.$queryRaw<{ id: string; dayNumber: number; title: string }[]>`
      SELECT "id", "dayNumber", "title" FROM "Day" WHERE "tripId" = ${day.tripId}
      ORDER BY "dayNumber", "id" FOR UPDATE
    `;
    if (!days.some((d) => d.id === id)) return "missing";
    if (days.length <= 1) return "only";

    await tx.day.delete({ where: { id } });
    const remaining = days.filter((d) => d.id !== id);
    for (const [i, d] of remaining.entries()) {
      if (d.dayNumber !== i + 1) {
        await tx.day.update({
          where: { id: d.id },
          data: {
            dayNumber: i + 1,
            date: dayDateFor(trip.startDate, i + 1),
            ...(d.title === `День ${d.dayNumber}` && { title: `День ${i + 1}` }),
          },
        });
      }
    }
    await tx.trip.update({
      where: { id: day.tripId },
      data: { totalDays: remaining.length, endDate: dayEndFor(trip.startDate, remaining.length) },
    });
    return "deleted";
  });
  if (result === "missing") return NextResponse.json({ error: "day not found" }, { status: 404 });
  if (result === "only") return NextResponse.json({ error: "Нельзя удалить единственный день" }, { status: 400 });

  publish(day.tripId, "place:updated", { dayId: id }, user?.id);
  return NextResponse.json({ ok: true });
}

// PATCH /api/days — обновить день (город, название)
export async function PATCH(req: NextRequest) {
  const body = await req.json();
  const { id, city, cityKey, title, summary, accentColor } = body;

  if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });

  // Lookup tripId from existing day for auth
  const existing = await db.day.findUnique({ where: { id }, select: { tripId: true } });
  if (!existing) return NextResponse.json({ error: "day not found" }, { status: 404 });
  const { user, response } = await requireTripEditor(req, existing.tripId);
  if (response) return response;

  const data: Record<string, unknown> = {};
  if (typeof city === "string") data.city = city.slice(0, 100);
  if (typeof cityKey === "string") data.cityKey = cityKey.slice(0, 100);
  if (typeof title === "string") data.title = title.slice(0, 200);
  if (typeof summary === "string") data.summary = summary.slice(0, 2000);
  if (typeof accentColor === "string") data.accentColor = accentColor.slice(0, 32);

  if (Object.keys(data).length === 0) {
    return NextResponse.json({ error: "no fields to update" }, { status: 400 });
  }

  const day = await db.day.update({ where: { id }, data });
  publish(existing.tripId, "place:updated", { dayId: id }, user?.id);
  return NextResponse.json(day);
}
