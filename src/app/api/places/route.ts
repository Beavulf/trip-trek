import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { publish } from "@/lib/ws-bus";
import { requireTripEditor } from "@/lib/api-auth";
import { pickPatchablePlace } from "@/lib/place-fields";
import { claimFirstUserPlaceAdded } from "@/lib/trip-activation";
import { restoredTiming } from "./schedule/input";

// POST /api/places — создать место. Поля и капы — через общий контракт place-fields.
export async function POST(req: NextRequest) {
  const body = await req.json();
  const input = pickPatchablePlace(body);
  const tripId = typeof body.tripId === "string" ? body.tripId : "";
  const { user, response } = await requireTripEditor(req, tripId);
  if (response) return response;
  if (!input.name || !input.dayId || !tripId || typeof input.lat !== "number" || typeof input.lng !== "number") {
    return NextResponse.json({ error: "name, dayId, tripId, lat, lng required" }, { status: 400 });
  }
  const timing = restoredTiming.safeParse(body);
  if (!timing.success) return NextResponse.json({ error: "Проверьте расписание места." }, { status: 400 });

  // dayId обязан принадлежать этой поездке (аудит 2026-09-12; как в journal)
  const day = await db.day.findFirst({ where: { id: input.dayId, tripId }, select: { id: true } });
  if (!day) {
    return NextResponse.json({ error: "day не принадлежит этой поездке" }, { status: 400 });
  }
  const placeName = input.name;
  const dayId = input.dayId;
  const lat = input.lat;
  const lng = input.lng;

  // order — серверное поле; явное число из тела разрешено только здесь (создание)
  const maxOrder = await db.place.aggregate({ where: { dayId }, _max: { order: true } });
  const order =
    typeof body.order === "number" && Number.isFinite(body.order)
      ? body.order
      : (maxOrder._max.order ?? -1) + 1;

  const { place, firstUserPlaceAdded } = await db.$transaction(async (tx) => {
    const place = await tx.place.create({
      data: {
        name: placeName,
        description: input.description ?? null,
        category: input.category ?? "sight",
        lat,
        lng,
        dayId,
        tripId,
        timeOfDay: input.timeOfDay ?? null,
        ...timing.data,
        budget: input.budget ?? null,
        address: input.address ?? null,
        order,
        status: "planned",
      },
    });
    const firstUserPlaceAdded = await claimFirstUserPlaceAdded(tx, tripId);
    return { place, firstUserPlaceAdded };
  });
  // Имя автора — с сервера, а не из тела запроса: иначе участник подписывал бы тосты и пуши чужим именем.
  // Из БД, а не из JWT: после переименования в токене остаётся старое имя до перелогина
  const author = await db.user.findUnique({ where: { id: user!.id }, select: { name: true } });
  publish(tripId, "place:created", { placeName: place.name, userName: author?.name || "Кто-то" }, user!.id);
  return NextResponse.json({ ...place, firstUserPlaceAdded });
}
