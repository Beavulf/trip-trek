import type { Prisma, Trip } from "@prisma/client";

type CalendarTrip = Pick<Trip, "startDate" | "totalDays" | "destination" | "creationSource">;

/** Первым делом блокируем поездку. Добавление и удаление дня и смена дат
 * должны читать начало и номера дней только после завершения предыдущей записи. */
export async function lockTripCalendar(tx: Prisma.TransactionClient, tripId: string) {
  const [trip] = await tx.$queryRaw<CalendarTrip[]>`
    SELECT "startDate", "totalDays", "destination", "creationSource"
    FROM "Trip" WHERE "id" = ${tripId} FOR UPDATE
  `;
  return trip;
}
