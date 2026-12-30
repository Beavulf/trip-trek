import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { requireTripOwner } from "@/lib/api-auth";
import { daysBetween, keyToStoredDate } from "@/lib/lodging";
import { lockTripCalendar } from "@/lib/trip-calendar";
import { buildInitialDays, dayDateFor, dayEndFor, formatTripDate, MAX_INITIAL_DAYS, tripDateKey } from "@/lib/trip-days";
import { publish } from "@/lib/ws-bus";

function validDate(value: unknown): value is string {
  return typeof value === "string" && !value.startsWith("0000") && !!keyToStoredDate(value);
}

function dayContents(count: Record<"places" | "photos" | "journals" | "expenses", number>, edited: boolean) {
  if (count.places) return "места";
  if (count.photos) return "фото";
  if (count.journals) return "записи дневника";
  if (count.expenses) return "траты";
  return edited ? "изменения" : "";
}

// PATCH /api/trip/dates — обновить даты поездки (только владелец)
export async function PATCH(req: NextRequest) {
  const { tripId, startDate, endDate } = (await req.json().catch(() => null)) ?? {};
  if (typeof tripId !== "string" || !tripId) return NextResponse.json({ error: "tripId required" }, { status: 400 });
  const { user, response } = await requireTripOwner(req, tripId);
  if (response) return response;

  if ((startDate === undefined && endDate === undefined) ||
      (startDate !== undefined && !validDate(startDate)) || (endDate !== undefined && !validDate(endDate))) {
    return NextResponse.json({ error: "Проверьте даты поездки." }, { status: 400 });
  }

  const result = await db.$transaction(async (tx) => {
    const current = await lockTripCalendar(tx, tripId);
    if (!current) return { status: 404, error: "Поездка не найдена." };

    // При переносе только старта сохраняем длительность, а не старую дату окончания.
    const startKey = startDate ?? tripDateKey(current.startDate);
    const start = new Date(startKey);
    const totalDays = endDate ? daysBetween(startKey, endDate) + 1 : current.totalDays;
    if (totalDays < 1) return { status: 400, error: "Окончание поездки не может быть раньше начала." };

    // FOR UPDATE также ждёт незавершённых вставок со ссылкой на Day (FK берёт KEY SHARE).
    // Проверяем содержимое отдельным запросом ПОСЛЕ блокировки, чтобы видеть эти записи.
    const days = await tx.$queryRaw<{ dayNumber: number }[]>`
      SELECT "dayNumber" FROM "Day" WHERE "tripId" = ${tripId}
      ORDER BY "dayNumber", "id" FOR UPDATE
    `;
    const kept = days.filter((d) => d.dayNumber <= totalDays);
    const numbers = new Set(kept.map((d) => d.dayNumber));
    if (numbers.size !== kept.length || kept.some((d) => d.dayNumber < 1)) {
      return { status: 409, error: "Проверьте нумерацию дней в маршруте перед сменой дат." };
    }
    // Разрешаем перенос и сокращение длинных маршрутов. Даже у старой поездки
    // с пропусками не создаём за один запрос тысячи пустых дней.
    const maxDays = Math.max(MAX_INITIAL_DAYS, current.totalDays, days.at(-1)?.dayNumber ?? 0);
    if (totalDays > maxDays) {
      return { status: 400, error: `Выберите период не длиннее ${maxDays} дней.` };
    }
    if (totalDays - numbers.size > MAX_INITIAL_DAYS) {
      return { status: 400, error: `За один раз можно добавить до ${MAX_INITIAL_DAYS} дней. Выберите более короткий период.` };
    }

    if (days.length > kept.length) {
      const extra = await tx.day.findMany({
        where: { tripId, dayNumber: { gt: totalDays } },
        orderBy: { dayNumber: "desc" },
        include: { _count: { select: { places: true, photos: true, expenses: true, journals: true } } },
      });
      // Удалим только пустые заготовки, созданные формой поездки или этим редактором.
      const destination = current.destination === "Направление не указано" || current.destination === "Unknown"
        ? "" : current.destination;
      const [initial] = buildInitialDays(start, 1, destination);
      for (const d of extra) {
        const blank = (d.city === "Не задан" && d.cityKey === "" && d.accentColor === null && d.summary === null) ||
          (["blank", "custom"].includes(current.creationSource) && d.city === initial.city &&
            d.cityKey === initial.cityKey && d.summary === initial.summary && d.accentColor === initial.accentColor);
        const reason = dayContents(d._count, !blank || d.title !== `День ${d.dayNumber}`);
        if (reason) {
          const earliest = formatTripDate(dayDateFor(start, d.dayNumber), { day: "numeric", month: "long", year: "numeric" });
          return { status: 409, error: `В дне №${d.dayNumber} есть ${reason}. Чтобы сохранить этот день, выберите ${earliest} или более позднюю дату окончания.` };
        }
      }
      await tx.day.deleteMany({ where: { tripId, id: { in: extra.map((d) => d.id) } } });
    }

    // Аналог dayDateFor сразу для всего маршрута. Арифметика date + int
    // не зависит от часового пояса Postgres и не требует по запросу на день.
    await tx.$executeRaw`
      UPDATE "Day" SET "date" = ${startKey}::date + ("dayNumber" - 1)
      WHERE "tripId" = ${tripId} AND "date" <> ${startKey}::date + ("dayNumber" - 1)
    `;
    const missing: Prisma.DayCreateManyInput[] = [];
    for (let n = 1; n <= totalDays; n++) {
      if (!numbers.has(n)) {
        missing.push({ tripId, dayNumber: n, date: dayDateFor(start, n), city: "Не задан", cityKey: "", title: `День ${n}` });
      }
    }
    if (missing.length) await tx.day.createMany({ data: missing });
    const trip = await tx.trip.update({
      where: { id: tripId },
      data: { startDate: start, totalDays, endDate: dayEndFor(start, totalDays) },
    });
    return { trip };
  }, { isolationLevel: "ReadCommitted" }).catch((error: unknown) => {
    const failure = error as { code?: string; meta?: { code?: string } } | null;
    if (failure?.code === "P2034" || failure?.meta?.code === "40P01") {
      return { status: 409, error: "Маршрут изменился во время сохранения. Обновите страницу и проверьте даты." };
    }
    throw error;
  });

  if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status });
  // Как в /api/days, у всех участников одновременно обновляем поездку и маршрут.
  publish(tripId, "place:updated", {}, user?.id);
  return NextResponse.json(result.trip);
}
