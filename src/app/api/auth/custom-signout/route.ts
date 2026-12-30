import { NextRequest, NextResponse } from "next/server";
import { LANDING_SEEN_COOKIE } from "@/app/landing/showcase";
import { getUserFromRequest } from "@/lib/api-auth";
import { revokeSession, SessionUnavailable } from "@/lib/device-sessions";
import { clearSessionCookie } from "@/lib/session-cookie";

// Выход подтверждаем только после отзыва на сервере. Повторный выход допустим.
export async function POST(req: NextRequest) {
  if (req.headers.get("sec-fetch-site") === "cross-site") {
    return NextResponse.json({ error: "Недопустимый источник запроса" }, { status: 403 });
  }
  try {
    const user = await getUserFromRequest(req);
    if (user) await revokeSession(user.id, user.sessionId, user.sessionId);
  } catch (error) {
    if (!(error instanceof SessionUnavailable)) {
      return NextResponse.json({ error: "Не удалось завершить сеанс" }, { status: 503 });
    }
  }
  const response = NextResponse.json({ ok: true });
  clearSessionCookie(response);
  // Метка «своих»: после выхода форма входа открывается как обычно, без временного редиректа на лендинг
  response.cookies.set(LANDING_SEEN_COOKIE, "1", {
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 365 * 24 * 60 * 60,
  });
  return response;
}
