import type { NextRequest, NextResponse } from "next/server";
import type { Prisma, User } from "@prisma/client";
import jwt from "jsonwebtoken";
import { db } from "./db";
import { getJwtSecret } from "./api-auth";
import { SESSION_SECONDS, SessionUnavailable, createDeviceSession, lockSessionOwner } from "./device-sessions";

type SessionUser = Pick<User, "id" | "name" | "email" | "emoji" | "color" | "plan" | "passwordChangedAt">;

const cookie = {
  httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/",
} as const;

export function clearSessionCookie(response: NextResponse) {
  response.cookies.set("next-auth.session-token", "", { ...cookie, maxAge: 0 });
}

export async function writeSessionCookie(
  tx: Prisma.TransactionClient, req: NextRequest, response: NextResponse, user: SessionUser,
) {
  const { id, name, email, emoji, color, plan, passwordChangedAt } = user;
  const { sid, exp } = await createDeviceSession(tx, id, req.headers.get("user-agent") ?? "");
  const token = jwt.sign({
    id, name, email, emoji, color, plan, sid, exp, passwordVersion: passwordChangedAt?.getTime() ?? null,
  }, getJwtSecret(), { algorithm: "HS256" });
  response.cookies.set("next-auth.session-token", token, { ...cookie, maxAge: SESSION_SECONDS });
}

export async function issueLogin(req: NextRequest, response: NextResponse, user: SessionUser, revision: string | null) {
  await db.$transaction(async tx => {
    const owner = await lockSessionOwner(tx, user.id);
    const totp = await tx.userTotp.findUnique({
      where: { userId: user.id }, select: { revision: true, enabledAt: true },
    });
    // Условия могли измениться за время bcrypt или ввода второго фактора.
    if (owner.passwordChangedAt?.getTime() !== user.passwordChangedAt?.getTime()
      || (totp?.enabledAt ? totp.revision : null) !== revision) throw new SessionUnavailable();
    await writeSessionCookie(tx, req, response, user);
  });
  // Очистку не ставим на пути каждого запроса с cookie.
  void db.deviceSession.deleteMany({ where: { expiresAt: { lte: new Date() } } }).catch(() => {});
}
