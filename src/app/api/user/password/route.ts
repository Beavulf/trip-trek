import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import bcrypt from "bcryptjs";
import { requireUser } from "@/lib/api-auth";
import { SessionUnavailable } from "@/lib/device-sessions";
import { userRateLimit } from "@/lib/rate-limit";
import { changePassword, validatePasswordPolicy } from "@/lib/password";

// POST /api/user/password — смена пароля залогиненным пользователем.
// Текущее устройство остаётся в системе (перевыпускаем cookie с новым iat),
// все прочие сессии умирают через passwordChangedAt (см. custom-session).
export async function POST(req: NextRequest) {
  try {
    const { user: auth, response } = await requireUser(req);
    if (response) return response;

    const rateLimit = userRateLimit(req, auth!.id, "user-password", 10, 60 * 60_000);
    if (rateLimit) return rateLimit;

    const { currentPassword, newPassword } = await req.json().catch(() => ({}));

    const policyError = validatePasswordPolicy(newPassword);
    if (policyError) {
      return NextResponse.json({ error: policyError }, { status: 400 });
    }
    if (typeof currentPassword !== "string" || !currentPassword) {
      return NextResponse.json({ error: "Введите текущий пароль" }, { status: 400 });
    }

    const user = await db.user.findUnique({ where: { id: auth!.id }, select: { id: true, password: true } });
    if (!user || !(await bcrypt.compare(currentPassword, user.password))) {
      return NextResponse.json({ error: "Текущий пароль неверен" }, { status: 400 });
    }

    const res = NextResponse.json({ ok: true });
    await changePassword(user.id, newPassword, {
      req, response: res, sessionId: auth.sessionId, verifiedHash: user.password,
    });
    return res;
  } catch (e) {
    if (e instanceof SessionUnavailable) return NextResponse.json({ error: "Войдите заново" }, { status: 401 });
    console.error("[user/password] failed");
    return NextResponse.json({ error: "Не удалось изменить пароль. Попробуйте позже." }, { status: 500 });
  }
}
