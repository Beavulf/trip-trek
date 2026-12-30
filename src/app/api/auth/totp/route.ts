import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { db } from "@/lib/db";
import { getJwtSecret, requireUser } from "@/lib/api-auth";
import { userRateLimit } from "@/lib/rate-limit";
import { checkSecondFactor, newEnrollment, newRecoveryCodes, setupLifetime } from "@/lib/totp";
import { recoveryGranted } from "@/lib/totp-login";
import { disconnectSessions, lockSessionOwner, requireActiveDevice, revokeOtherSessions, SessionUnavailable } from "@/lib/device-sessions";

const password = z.string().min(1).max(1024);
const code = z.string().min(1).max(40);
const input = z.union([
  z.strictObject({ action: z.literal("start"), password }),
  z.strictObject({ action: z.literal("confirm"), password, setupId: z.uuid(), code }),
  z.strictObject({ action: z.enum(["disable", "regenerate"]), password, code }),
  z.strictObject({ action: z.enum(["disable", "regenerate"]), password, recovery: z.literal(true) }),
]);
const reply = (data: object, status = 200) =>
  NextResponse.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
const failed = () => reply({ error: "Не удалось проверить защиту. Повторите попытку." }, 503);
const conflict = () => reply({ error: "Настройки изменились. Откройте раздел безопасности заново." }, 409);

export async function GET(req: NextRequest) {
  const { user, response } = await requireUser(req);
  if (response) return response;
  try {
    const owner = await db.user.findUnique({
      where: { id: user.id },
      select: { role: true, totp: { select: { enabledAt: true, recoveryHashes: true, revision: true } } },
    });
    if (!owner) return reply({ error: "Войдите заново." }, 401);
    const active = owner.totp?.enabledAt ? owner.totp : null;
    return reply({
      enabled: !!active, remaining: active?.recoveryHashes.length ?? 0, admin: owner.role === "admin",
      recovery: !!active && recoveryGranted(req, user.id, active.revision),
    });
  } catch {
    return failed();
  }
}

export async function POST(req: NextRequest) {
  const { user, response } = await requireUser(req);
  if (response) return response;
  const limited = userRateLimit(req, user.id, "account-totp", 12, 15 * 60_000);
  if (limited) return limited;
  try {
    const origin = req.headers.get("origin");
    const allowed = new URL(process.env.NEXTAUTH_URL || req.nextUrl.origin).origin;
    if ((origin && origin !== allowed) || req.headers.get("sec-fetch-site") === "cross-site") {
      return reply({ error: "Недопустимый источник запроса." }, 403);
    }
    if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
      return reply({ error: "Ожидался JSON." }, 415);
    }
    const parsed = input.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return reply({ error: "Проверьте пароль и код." }, 400);
    const body = parsed.data;
    const account = await db.user.findUnique({
      where: { id: user.id }, select: { password: true, email: true, passwordChangedAt: true },
    });
    if (!account || !(await bcrypt.compare(body.password, account.password))) {
      return reply({ error: "Текущий пароль неверен." }, 400);
    }

    const userId = user.id;
    const result = await db.$transaction(async tx => {
      // Тот же порядок блокировок, что при выдаче сессии. Пароль мог
      // измениться за время bcrypt, а устройство — потерять доступ.
      const owner = await lockSessionOwner(tx, userId);
      if (owner.passwordChangedAt?.getTime() !== account.passwordChangedAt?.getTime()) throw new SessionUnavailable();
      await requireActiveDevice(tx, userId, user.sessionId);
      const old = await tx.userTotp.findUnique({ where: { userId } });
      const revision = randomUUID();
      if (body.action === "start") {
        if (old?.enabledAt) return { response: conflict() };
        const { secretBox, secret, uri } = newEnrollment(getJwtSecret(), userId, account.email);
        const data = { secretBox, revision, createdAt: new Date(), lastStep: null, recoveryHashes: [] as string[] };
        await tx.userTotp.upsert({ where: { userId }, update: data, create: { userId, ...data } });
        return { response: reply({ setupId: revision, secret, uri }) };
      }

      if (!old) return { response: conflict() };
      if (body.action === "confirm") {
        if (old.enabledAt || body.setupId !== old.revision || Date.now() - old.createdAt.getTime() >= setupLifetime) {
          return { response: reply({ error: "Настройка устарела. Начните заново." }, 409) };
        }
      } else if (!old.enabledAt) return { response: conflict() };

      const match = "recovery" in body
        ? (recoveryGranted(req, userId, old.revision) ? { lastStep: old.lastStep } : null)
        : checkSecondFactor(old, body.code, getJwtSecret());
      if (!match) return { response: reply({ error: "recovery" in body
        ? "Время подтверждения истекло. Откройте настройки заново."
        : "Код не подошёл или уже использован. Попробуйте новый." }, 400) };

      const where = { userId, revision: old.revision };
      const next = body.action === "disable" ? null : newRecoveryCodes(userId);
      const write = next
        ? await tx.userTotp.updateMany({ where, data: {
          revision, enabledAt: old.enabledAt ?? new Date(), recoveryHashes: next.hashes, lastStep: match.lastStep,
        } })
        : await tx.userTotp.deleteMany({ where });
      if (write.count !== 1) return { response: conflict() };
      const revoked = await revokeOtherSessions(tx, userId, user.sessionId);
      return { revoked, response: reply({ enabled: !!next, codes: next?.codes ?? [] }) };
    });
    if (result.revoked) disconnectSessions(result.revoked);
    return result.response;
  } catch (error) {
    if (error instanceof SessionUnavailable) return reply({ error: "Войдите заново." }, 401);
    return failed();
  }
}
