import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { validTripBudget } from "@/lib/budget/money";
import { publish } from "@/lib/ws-bus";
import { requireTripEditor } from "@/lib/api-auth";

// PATCH /api/trip/budget — обновить общий бюджет поездки
export async function PATCH(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const { tripId, totalBudget } = body ?? {};
  if (typeof tripId !== "string" || !tripId) return NextResponse.json({ error: "tripId required" }, { status: 400 });
  const { response } = await requireTripEditor(req, tripId);
  if (response) return response;
  if (!validTripBudget(totalBudget)) {
    return NextResponse.json({ error: "totalBudget must be a non-negative number" }, { status: 400 });
  }
  const trip = await db.trip.update({
    where: { id: tripId },
    data: { totalBudget },
    select: { id: true, totalBudget: true, currency: true },
  });
  // Уведомляем других клиентов через WS что бюджет обновился
  await publish(tripId, "trip:updated", {});
  return NextResponse.json(trip);
}
