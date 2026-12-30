import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { publish } from "@/lib/ws-bus";
import { requireTripEditor } from "@/lib/api-auth";
import { pickPatchablePlace } from "@/lib/place-fields";

// Здесь допустимы только прежние скалярные значения. Фильтры Prisma клиент не передаёт.
const expectedFields = z.strictObject({
  name: z.string(), category: z.string(), timeOfDay: z.string().nullable(),
  description: z.string().nullable(), address: z.string().nullable(), notes: z.string().nullable(),
  budget: z.number().nullable(), lat: z.number(), lng: z.number(),
}).partial();

// PATCH /api/places/[id] — обновить место. Белый список и капы — общий контракт place-fields.
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // Lookup tripId from existing place for auth
  const existing = await db.place.findUnique({ where: { id }, select: { tripId: true } });
  if (!existing) return NextResponse.json({ error: "not found" }, { status: 404 });
  const { user, response } = await requireTripEditor(req, existing.tripId);
  if (response) return response;

  const body = await req.json().catch(() => null);
  const data = pickPatchablePlace(body);
  const keys = Object.keys(data);
  if (!keys.length) return NextResponse.json({ error: "Нет изменений для сохранения." }, { status: 400 });
  const expected = expectedFields.optional().safeParse(body.expected);
  if (!expected.success || (expected.data && (
    Object.keys(expected.data).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(expected.data!, key)) ||
    ("lat" in data) !== ("lng" in data)
  ))) {
    return NextResponse.json({ error: "Проверьте исходные данные места." }, { status: 400 });
  }
  if (data.status === "visited" && !data.visitedAt) {
    data.visitedAt = new Date();
  }
  // Переносить место можно только в день той же поездки (аудит 2026-09-12; как в photos/[id])
  if (typeof data.dayId === "string") {
    const day = await db.day.findFirst({ where: { id: data.dayId, tripId: existing.tripId }, select: { id: true } });
    if (!day) return NextResponse.json({ error: "day не принадлежит этой поездке" }, { status: 400 });
  }
  // Проверка и запись в одном UPDATE. Другие поля можно менять параллельно.
  const where = { id, tripId: existing.tripId };
  let place;
  try {
    place = await db.place.update({ where: { ...where, ...expected.data }, data });
  } catch (error) {
    if ((error as { code?: string })?.code !== "P2025") throw error;
    const current = await db.place.findUnique({ where });
    if (!current) return NextResponse.json({ error: "Место уже удалено." }, { status: 404 });
    return NextResponse.json({ error: "Место изменилось. Сравните версии.", current }, { status: 409 });
  }

  // WS: уведомить участников поездки
  const tripId = (place as { tripId?: string }).tripId;
  if (tripId) {
    // Имя автора — с сервера (БД, а не JWT: токен хранит имя на момент логина), не из тела запроса
    const author = await db.user.findUnique({ where: { id: user!.id }, select: { name: true } });
    publish(tripId, "place:updated", { placeId: id, placeName: place.name, userName: author?.name || "Кто-то" });
  }

  return NextResponse.json(place);
}

// DELETE /api/places/[id]
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  // Lookup tripId from existing place for auth
  const existing = await db.place.findUnique({ where: { id }, select: { tripId: true } });
  if (!existing) return NextResponse.json({ error: "not found" }, { status: 404 });
  const { response } = await requireTripEditor(req, existing.tripId);
  if (response) return response;

  const place = await db.place.delete({ where: { id } });
  const tripId = (place as { tripId?: string }).tripId;
  if (tripId) publish(tripId, "place:deleted", { placeId: id });
  return NextResponse.json({ ok: true });
}
