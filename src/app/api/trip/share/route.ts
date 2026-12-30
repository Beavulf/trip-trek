import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { db } from "@/lib/db";
import { publish } from "@/lib/ws-bus";
import { withTripMembers } from "@/lib/trip-members";
import { requireTripEditor, requireTripOwner } from "@/lib/api-auth";
import { isShareExpired, parseExpiryDays, shareExpiryFromDays } from "@/lib/public-share";

// Публичная read-only страница поездки: /p/<shareToken>. Управляет только
// владелец (POST): включить/выключить ссылку, перегенерировать токен (rotate),
// разрешить ли гостям скачивать ZIP всех фото (shareAllowDownload) и до какого
// срока ссылка действует (expiresInDays: 1/7/30/90 суток от сейчас, null — бессрочно).
// Состояние (GET) читают все участники кроме зрителей — ссылку копируют
// и отправляют друзьям те, кто в поездке участвовал.
// Выключение или rotate мгновенно закрывает старую ссылку — страница ходит
// в БД по токену на каждый запрос, кэша с секретом нет.

function newShareToken(): string {
  return randomBytes(16).toString("hex");
}

const SHARE_SELECT = {
  shareEnabled: true,
  shareToken: true,
  shareAllowDownload: true,
  sharePhotoGps: true,
  shareLodging: true,
  shareExpiresAt: true,
} as const;

function shareState(trip: {
  shareEnabled: boolean;
  shareToken: string | null;
  shareAllowDownload: boolean;
  sharePhotoGps: boolean;
  shareLodging: boolean;
  shareExpiresAt: Date | null;
}) {
  return {
    enabled: trip.shareEnabled,
    token: trip.shareEnabled ? trip.shareToken : null,
    photoGps: trip.sharePhotoGps,
    lodging: trip.shareLodging,
    allowDownload: trip.shareAllowDownload,
    expiresAt: trip.shareExpiresAt?.toISOString() ?? null,
    expired: isShareExpired(trip.shareExpiresAt),
  };
}

// GET /api/trip/share?tripId=... — состояние ссылки (участникам кроме зрителей)
export async function GET(req: NextRequest) {
  const tripId = new URL(req.url).searchParams.get("tripId") || "";
  if (!tripId) return NextResponse.json({ error: "tripId required" }, { status: 400 });
  const { response } = await requireTripEditor(req, tripId);
  if (response) return response;

  const trip = await db.trip.findUnique({
    where: { id: tripId },
    select: SHARE_SELECT,
  });
  if (!trip) return NextResponse.json({ error: "Trip not found" }, { status: 404 });
  return NextResponse.json(shareState(trip), { headers: { "Cache-Control": "private, no-store" } });
}

// POST /api/trip/share { tripId, enabled?, rotate?, allowDownload?, expiresInDays? } — владелец.
// enabled, allowDownload и срок независимы: можно менять тумблер скачивания,
// не трогая ссылку (и наоборот).
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as {
    tripId?: string;
    enabled?: boolean;
    rotate?: boolean;
    allowDownload?: boolean;
    photoGps?: boolean;
    lodging?: boolean;
    expiresInDays?: number | null;
  };
  const tripId = typeof body?.tripId === "string" ? body.tripId : "";
  if (!tripId) return NextResponse.json({ error: "tripId required" }, { status: 400 });
  const { user, response } = await requireTripOwner(req, tripId);
  if (response) return response;

  const hasEnabled = typeof body.enabled === "boolean";
  const hasAllowDownload = typeof body.allowDownload === "boolean";
  const hasExpiry = "expiresInDays" in body;
  const expiryDays = hasExpiry ? parseExpiryDays(body.expiresInDays) : undefined;
  if (hasExpiry && expiryDays === undefined) {
    return NextResponse.json({ error: "expiresInDays: 1, 7, 30, 90 или null" }, { status: 400 });
  }
  if (("photoGps" in body && typeof body.photoGps !== "boolean") ||
      ("lodging" in body && typeof body.lodging !== "boolean")) {
    return NextResponse.json({ error: "Неверные настройки приватности" }, { status: 400 });
  }
  if (!hasEnabled && !hasAllowDownload && !hasExpiry && !("photoGps" in body) && !("lodging" in body)) {
    return NextResponse.json({ error: "Выберите настройку доступа" }, { status: 400 });
  }

  const data: {
    shareEnabled?: boolean;
    shareToken?: string | null;
    shareAllowDownload?: boolean;
    sharePhotoGps?: boolean;
    shareLodging?: boolean;
    shareExpiresAt?: Date | null;
  } = {};
  if (hasExpiry) data.shareExpiresAt = expiryDays === null ? null : shareExpiryFromDays(expiryDays!);
  if (hasEnabled) data.shareEnabled = body.enabled;
  if (body.enabled === false) data.shareToken = null;
  if (typeof body.photoGps === "boolean") data.sharePhotoGps = body.photoGps;
  if (typeof body.lodging === "boolean") data.shareLodging = body.lodging;
  if (hasAllowDownload) data.shareAllowDownload = body.allowDownload;
  const trip = await withTripMembers(tripId, async (tx, members) => {
    if (!members.some((m) => m.userId === user.id && m.role === "owner")) return null;
    if (body.enabled === true) {
      const existing = await tx.trip.findUnique({ where: { id: tripId }, select: { shareEnabled: true, shareToken: true } });
      // Закрытый адрес больше не оживает, в том числе у поездок до обновления.
      if (!existing?.shareEnabled || body.rotate === true || !existing.shareToken) data.shareToken = newShareToken();
      if (!existing?.shareEnabled && !hasExpiry) data.shareExpiresAt = shareExpiryFromDays(7);
    }
    return tx.trip.update({ where: { id: tripId }, data, select: SHARE_SELECT });
  });
  if (!trip) return NextResponse.json({ error: "Настройки ссылки доступны владельцу" }, { status: 403 });
  publish(tripId, "share:updated");
  return NextResponse.json(shareState(trip), { headers: { "Cache-Control": "private, no-store" } });
}
