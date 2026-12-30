import { NextRequest, NextResponse } from "next/server";
import { initialTripBudget } from "@/lib/budget/money";
import { db } from "@/lib/db";
import { canInviteToTrip } from "@/lib/trip-members";
import { requireUser } from "@/lib/api-auth";
import { tripCreateGate } from "@/lib/app-config";
import { BASE_CURRENCY } from "@/lib/currencies";
import { buildInitialDays, dayDateFor, dayEndFor } from "@/lib/trip-days";

// GET /api/trips — только поездки текущего пользователя (из сессии, не из query)
export async function GET(req: NextRequest) {
  const { user, response } = await requireUser(req);
  if (response) return response;

  const memberships = await db.tripMember.findMany({
    where: { userId: user!.id },
    include: {
      trip: {
        omit: { shareToken: true },
        include: {
          // безопасный срез: без user — там bcrypt-хеш пароля и email участников
          members: { select: { userId: true, role: true, displayName: true, emoji: true, color: true } },
          _count: { select: { places: true, photos: true, expenses: true, journals: true } },
        },
      },
    },
    orderBy: { joinedAt: "desc" },
  });

  const trips = memberships.map((m) => ({
    ...m.trip,
    // та же политика, что в GET /api/trip: без allowMemberInvites код — только владельцу
    inviteCode: canInviteToTrip(m.role, m.trip.allowMemberInvites) ? m.trip.inviteCode : null,
    myRole: m.role,
    myDisplayName: m.displayName,
  }));
  return NextResponse.json(trips);
}

// POST /api/trips — создать поездку; owner = session user
export async function POST(req: NextRequest) {
  const { user, response } = await requireUser(req);
  if (response) return response;

  const body = await req.json().catch(() => null);
  const budget = initialTripBudget(body?.totalBudget);
  if (budget === null) return NextResponse.json({ error: "Проверьте сумму бюджета" }, { status: 400 });
  const { title, destination, startDate, endDate, totalDays, currency, displayName, emoji, color } = body ?? {};

  if (typeof title !== "string" || !title.trim()) {
    return NextResponse.json({ error: "title required" }, { status: 400 });
  }
  // Единая валюта хранения — USD (см. BASE_CURRENCY): другая сломала бы подписи и суммы бюджета
  if (currency && String(currency).toUpperCase() !== BASE_CURRENCY) {
    return NextResponse.json({ error: "Пока поддерживается только валюта USD" }, { status: 400 });
  }

  // Дни создаём сразу: «Дней: 12» в форме — это 12 дней в маршруте, а не число, которое потом теряется.
  // Без них быстрое добавление отвечало «Нет дней в маршруте», а первый «Добавить день» сбрасывал totalDays в 1
  const start = dayDateFor(new Date(startDate || Date.now()), 1);
  const initialDays = buildInitialDays(start, totalDays || 12, destination || "");

  const result = await tripCreateGate(user!.id, (tx) => tx.trip.create({
    data: {
      title: String(title).slice(0, 100),
      creationSource: "custom",
      destination: (destination || "Unknown").slice(0, 100),
      startDate: start,
      // Конец поездки — конец последнего дня маршрута (как в POST /api/days), если клиент не задал свой
      endDate: endDate ? new Date(endDate) : dayEndFor(start, initialDays.length),
      totalDays: initialDays.length,
      days: { create: initialDays },
      totalBudget: budget,
      currency: BASE_CURRENCY,
      members: {
        create: {
          userId: user!.id,
          role: "owner",
          displayName: displayName || user!.name || "Я",
          emoji: emoji || "👤",
          color: color || "#f97316",
        },
      },
    },
    include: { members: true },
  }));
  if (!result.ok) return NextResponse.json(result.body, { status: result.status });
  return NextResponse.json(result.trip);
}
