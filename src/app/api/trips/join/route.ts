import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/api-auth";
import { rateLimitMiddleware, userRateLimit } from "@/lib/rate-limit";
import { joinTripByCode } from "@/lib/trip-join";
import { publish } from "@/lib/ws-bus";

// POST /api/trips/join?code=CHINA2024 — присоединиться к поездке по invite-коду
export async function POST(req: NextRequest) {
  const { user, response } = await requireUser(req);
  if (response) return response;

  // Лимиты по IP и пользователю применяем до открытия транзакции.
  const limited =
    rateLimitMiddleware(req, "join-post", 30, 60_000) ||
    userRateLimit(req, user!.id, "join-post-user", 30, 60_000);
  if (limited) return limited;

  const { searchParams } = new URL(req.url);
  const code = searchParams.get("code");

  if (!code || code.length > 64) {
    return NextResponse.json({ error: "Invite code required" }, { status: 400 });
  }

  const { displayName, emoji, color } = await req.json().catch(() => null) ?? {};
  const result = await joinTripByCode(code, {
    userId: user!.id,
    displayName: (typeof displayName === "string" ? displayName.trim().slice(0, 50) : "") || "Новый участник",
    emoji: typeof emoji === "string" && emoji ? emoji.slice(0, 16) : "👤",
    color: typeof color === "string" && /^#[0-9a-fA-F]{3,8}$/.test(color) ? color : "#94a3b8",
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error, ...(result.extra ?? {}) }, { status: result.status });
  }
  const { tripId, member } = result;
  if (!member) return NextResponse.json({ tripId, alreadyMember: true });

  // После коммита другие клиенты уже увидят нового участника при перечитывании состава.
  publish(tripId, "member:joined", { tripId, displayName: member.displayName });
  return NextResponse.json({ tripId, memberId: member.id });
}

// GET /api/trips/join?code=CHINA2024 — превью поездки по invite-коду.
// Доступно и без входа: друг должен видеть, куда его зовут, ДО регистрации —
// иначе страница приглашения для неавторизованных выглядела как «неверный код».
// Отдаём минимум (название, обложка, участники) + rate-limit по IP:
// код инвайт-страницы перебирают боты.
export async function GET(req: NextRequest) {
  const limited = rateLimitMiddleware(req, "join-get", 30, 60_000);
  if (limited) return limited;

  const { searchParams } = new URL(req.url);
  const code = searchParams.get("code");

  if (!code) {
    return NextResponse.json({ error: "Invite code required" }, { status: 400 });
  }

  const trip = await db.trip.findUnique({
    where: { inviteCode: code },
    select: {
      title: true,
      destination: true,
      coverColor: true,
      coverEmoji: true,
      startDate: true,
      totalDays: true,
      members: {
        select: { displayName: true, emoji: true, color: true },
      },
    },
  }) || await db.trip.findUnique({
    where: { inviteCode: code.toUpperCase() },
    select: {
      title: true,
      destination: true,
      coverColor: true,
      coverEmoji: true,
      startDate: true,
      totalDays: true,
      members: {
        select: { displayName: true, emoji: true, color: true },
      },
    },
  }) || await db.trip.findUnique({
    where: { inviteCode: code.toLowerCase() },
    select: {
      title: true,
      destination: true,
      coverColor: true,
      coverEmoji: true,
      startDate: true,
      totalDays: true,
      members: {
        select: { displayName: true, emoji: true, color: true },
      },
    },
  });

  if (!trip) {
    return NextResponse.json({ error: "Invalid invite code" }, { status: 404 });
  }

  return NextResponse.json(trip);
}
