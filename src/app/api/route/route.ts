import { NextRequest, NextResponse } from "next/server";
import { walkingEndpoint } from "@/lib/walking-endpoint";
import { db } from "@/lib/db";
import { requireTripMember } from "@/lib/api-auth";
import { calculateCurrentDayNumber } from "@/lib/trip-days";

// GET /api/route?tripId=... — модель чтения маршрута (кандидат №1 аудита 2026-09-12).
// Дни+места+мета поездки одним запросом: раньше карта/маршрут/диалог читали
// /api/days и /api/trip параллельно — две разные проекции одних и тех же данных.
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const tripId = searchParams.get("tripId") || "";
  if (!tripId) {
    return NextResponse.json({ error: "tripId required" }, { status: 400 });
  }

  const { response } = await requireTripMember(req, tripId);
  if (response) return response;

  const trip = await db.trip.findUnique({
    where: { id: tripId },
    select: {
      id: true,
      title: true,
      destination: true,
      currency: true,
      startDate: true,
      endDate: true,
      totalDays: true,
    },
  });
  if (!trip) return NextResponse.json({ error: "Trip not found" }, { status: 404 });

  const days = await db.day.findMany({
    where: { tripId },
    orderBy: { dayNumber: "asc" },
    select: {
      id: true,
      dayNumber: true,
      date: true,
      city: true,
      cityKey: true,
      title: true,
      summary: true,
      accentColor: true,
      // select вместо полных строк: createdAt/updatedAt/tripId клиент не читает,
      // а это ~4KB на поездку из 45 мест (аудит перфоманса 2026-09-13)
      places: {
        where: { tripId },
        orderBy: [{ order: "asc" }, { id: "asc" }],
        select: {
          id: true,
          name: true,
          description: true,
          notes: true,
          category: true,
          lat: true,
          lng: true,
          dayId: true,
          timeOfDay: true,
          startMinute: true,
          durationMin: true,
          travelMin: true,
          fixed: true,
          status: true,
          budget: true,
          address: true,
          lodgingId: true,
          rating: true,
          visitedAt: true,
          order: true,
        },
      },
      // photos из read-model выпилены: ни один клиентский потребитель day.photos
      // их не читает — фото грузятся хуками usePhotos/usePhotosGeo
      _count: { select: { places: true, photos: true, expenses: true } },
    },
  });

  return NextResponse.json({
    days,
    meta: {
      // Только внутренний роутер получает план при обычном просмотре карты.
      localWalking: walkingEndpoint()?.internal ?? false,
      title: trip.title,
      destination: trip.destination,
      currency: trip.currency,
      startDate: trip.startDate,
      endDate: trip.endDate,
      totalDays: trip.totalDays,
      // Единая формула текущего дня (src/lib/trip-days.ts)
      currentDayNumber: calculateCurrentDayNumber(trip.startDate, trip.totalDays),
    },
  });
}
