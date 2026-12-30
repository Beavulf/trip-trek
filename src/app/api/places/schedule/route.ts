import { NextRequest, NextResponse } from "next/server";
import { requireTripEditor } from "@/lib/api-auth";
import { db } from "@/lib/db";
import { publish } from "@/lib/ws-bus";
import { scheduleInput, type ScheduleRow } from "./input";

const conflict = { status: 409, error: "Маршрут изменился. Проверьте расписание ещё раз." };

function sameTiming(a: ScheduleRow, b: Pick<ScheduleRow, "startMinute" | "durationMin" | "travelMin" | "fixed">) {
  return a.startMinute === b.startMinute && a.durationMin === b.durationMin &&
    a.travelMin === b.travelMin && a.fixed === b.fixed;
}

// Сохранение и отмена сравнивают весь день, включая соседние места и порядок.
export async function PATCH(req: NextRequest) {
  const input = scheduleInput.safeParse(await req.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: "Проверьте места и время в расписании." }, { status: 400 });
  const { tripId, dayId, expected, changes } = input.data;
  const { user, response } = await requireTripEditor(req, tripId);
  if (response) return response;
  const before = new Map(expected.map((row) => [row.id, row]));
  const pending = changes.filter((row) => !sameTiming(before.get(row.id)!, row));

  const result = await db.$transaction(async (tx) => {
    // FOR UPDATE дня ждёт вставок и переносов по FK. Роль не должна смениться во время записи.
    const [day] = await tx.$queryRaw<{ role: string }[]>`
      SELECT m."role" FROM "Day" d
      JOIN "TripMember" m ON m."tripId" = d."tripId" AND m."userId" = ${user.id}
      WHERE d."id" = ${dayId} AND d."tripId" = ${tripId}
      FOR UPDATE OF d FOR SHARE OF m
    `;
    if (!day) return { status: 404, error: "День поездки больше недоступен." };
    if (day.role === "viewer") return { status: 403, error: "Редактирование недоступно." };
    // Отдельное чтение после получения блокировки видит завершившиеся вставки.
    const rows = await tx.$queryRaw<ScheduleRow[]>`
      SELECT "id", "order", "timeOfDay", "status", "startMinute", "durationMin", "travelMin", "fixed"
      FROM "Place" WHERE "tripId" = ${tripId} AND "dayId" = ${dayId}
      ORDER BY "id" FOR UPDATE
    `;
    if (rows.length !== before.size || rows.some((row) => {
      const old = before.get(row.id);
      return !old || old.order !== row.order || old.status !== row.status ||
        old.timeOfDay !== row.timeOfDay || !sameTiming(old, row);
    })) return conflict;

    for (const { id, ...data } of pending) {
      await tx.place.update({ where: { id, dayId, tripId }, data });
    }
    return { ok: true };
  }, { isolationLevel: "ReadCommitted" }).catch((error: unknown) => {
    const failure = error as { code?: string; meta?: { code?: string } } | null;
    if (failure?.code === "P2034" || failure?.meta?.code === "40P01") return conflict;
    throw error;
  });
  if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status });
  if (pending.length) publish(tripId, "place:updated", { dayId }, user.id);
  return NextResponse.json(result);
}
