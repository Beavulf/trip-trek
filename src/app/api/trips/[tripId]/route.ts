import { canInviteToTrip } from "@/lib/trip-members";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { publish } from "@/lib/ws-bus";
import { requireTripMember, requireTripOwner } from "@/lib/api-auth";
import { BASE_CURRENCY } from "@/lib/currencies";

// GET /api/trips/[id] — детали поездки (только для участников).
// P0: раньше был без авторизации и отдавал user-записи участников вместе с хешами паролей.
const SAFE_USER_FIELDS = { id: true, name: true, emoji: true, color: true, avatarUrl: true, plan: true } as const;

export async function GET(req: NextRequest, { params }: { params: Promise<{ tripId: string }> }) {
  const { tripId } = await params;
  const { membership, response } = await requireTripMember(req, tripId);
  if (response) return response;
  const trip = await db.trip.findUnique({
    where: { id: tripId },
    omit: { shareToken: true },
    include: {
      members: { include: { user: { select: SAFE_USER_FIELDS } } },
      _count: { select: { places: true, photos: true, expenses: true, journals: true, days: true } },
    },
  });
  if (!trip) return NextResponse.json({ error: "Trip not found" }, { status: 404 });
  // Политика приглашений как в GET /api/trip: пока allowMemberInvites=false,
  // код видит только владелец (иначе «отзыв ссылки» обходился чтением этого роута)
  if (!canInviteToTrip(membership.role, trip.allowMemberInvites)) {
    delete (trip as { inviteCode?: string }).inviteCode;
  }
  return NextResponse.json(trip);
}

// PATCH /api/trips/[id] — обновить поездку. Только владелец:
// название, даты, валюта и статус — настройки поездки, участник не должен их менять.
// totalBudget здесь сознательно НЕТ: совместное редактирование бюджета участников
// идёт через PATCH /api/trip/budget ( member-level, UI-карандаш у всех членов) —
// решение по аудиту 2026-09-12, чтобы у поля был один путь.
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ tripId: string }> }) {
  const { tripId } = await params;
  const { response } = await requireTripOwner(req, tripId);
  if (response) return response;
  const body = await req.json();
  const allowed = ["title", "destination", "startDate", "endDate", "totalDays", "currency", "status", "coverColor", "coverEmoji"];
  const data: Record<string, unknown> = {};
  for (const k of allowed) {
    if (k in body) {
      if (k === "startDate" || k === "endDate") {
        data[k] = body[k] ? new Date(body[k]) : null;
      } else if (k === "title" || k === "destination") {
        // тот же кап, что в POST /api/trips — PATCH не должен раздувать поля без границ
        data[k] = String(body[k]).slice(0, 100);
      } else if (k === "currency") {
        // Суммы всех трат и бюджетов хранятся в USD: смена метки валюты без пересчёта исказила бы их
        if (String(body[k]).toUpperCase() !== BASE_CURRENCY) {
          return NextResponse.json({ error: "Пока поддерживается только валюта USD" }, { status: 400 });
        }
        data[k] = BASE_CURRENCY;
      } else {
        data[k] = body[k];
      }
    }
  }
  const trip = await db.trip.update({ where: { id: tripId }, data });
  publish(tripId, "trip:updated", {});
  return NextResponse.json(trip);
}

// DELETE /api/trips/[id]
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ tripId: string }> }) {
  const { tripId } = await params;
  // Only the trip owner can delete the entire trip
  const { response } = await requireTripOwner(req, tripId);
  if (response) return response;
  await db.trip.delete({ where: { id: tripId } });
  return NextResponse.json({ ok: true });
}
