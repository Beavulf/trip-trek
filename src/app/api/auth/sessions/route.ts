import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/api-auth";
import { db } from "@/lib/db";
import { SessionUnavailable, revokeSession } from "@/lib/device-sessions";
import { clearSessionCookie } from "@/lib/session-cookie";

const headers = { "Cache-Control": "private, no-store" };
const failure = (status: number, error: string) => NextResponse.json({ error }, { status, headers });
const unauthorized = () => failure(401, "Сеанс завершён. Войдите снова.");

export async function GET(req: NextRequest) {
  const { user, response } = await requireUser(req);
  if (response) return response;
  try {
    const rows = await db.deviceSession.findMany({
      where: { userId: user.id, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true, device: true, createdAt: true, lastSeenAt: true, expiresAt: true },
      orderBy: [{ lastSeenAt: "desc" }, { id: "asc" }],
    });
    const sessions = rows.map(row => ({ ...row, current: row.id === user.sessionId }));
    if (!sessions.some(s => s.current)) return unauthorized();
    sessions.sort((a, b) => Number(b.current) - Number(a.current));
    return NextResponse.json({ userId: user.id, sessions }, { headers });
  } catch {
    return failure(503, "Не удалось получить список устройств.");
  }
}

export async function DELETE(req: NextRequest) {
  const { user, response } = await requireUser(req);
  if (response) return response;
  if (req.headers.get("sec-fetch-site") === "cross-site") return failure(403, "Недопустимый источник запроса.");
  if (req.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
    return failure(415, "Ожидался application/json.");
  }
  const body = await req.json().catch(() => null);
  if (!body || typeof body.currentId !== "string" ||
    !(body.others === true && body.id === undefined ||
      body.others === undefined && typeof body.id === "string" && body.id.length > 0 && body.id.length <= 64)) {
    return failure(400, "Выберите устройство или все остальные сеансы.");
  }
  if (body.currentId !== user.sessionId) return failure(409, "Сеанс изменился. Обновите список устройств.");
  try {
    const revoked = await revokeSession(user.id, user.sessionId, body.id);
    if (body.id && !revoked) return failure(404, "Сеанс уже завершён или не найден.");
    const loggedOut = body.id === user.sessionId;
    const result = NextResponse.json({ ok: true, loggedOut, revoked }, { headers });
    if (loggedOut) clearSessionCookie(result);
    return result;
  } catch (e) {
    return e instanceof SessionUnavailable ? unauthorized() : failure(503, "Не удалось завершить сеанс.");
  }
}
