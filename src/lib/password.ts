import bcrypt from "bcryptjs";
import { db } from "@/lib/db";
import { notifyUser } from "@/lib/notify";
import { sendMail } from "@/lib/mail/mailer";
import { passwordChangedEmail } from "@/lib/mail/templates";
import { disconnectSessions, lockSessionOwner, requireActiveDevice, revokeDevices, SessionUnavailable } from "./device-sessions";
import { writeSessionCookie } from "./session-cookie";
import type { NextRequest, NextResponse } from "next/server";

// Пароль — единая точка записи. Любой сценарий (сброс по ссылке, смена в профиле,
// смена админом) проходит через changePassword: хеш + passwordChangedAt +
// сжигание ссылок сброса + уведомления. Проверка старого пароля и авторизация —
// забота вызывающего роута.

// Политика живёт в password-policy.ts (без bcrypt/БД — её читают и формы в браузере);
// здесь реэкспорт, чтобы серверные роуты импортировали всё из одного места
export { validatePasswordPolicy } from "@/lib/password-policy";

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}

/**
 * Записать новый пароль пользователю и сделать всё, что из этого следует.
 * Сам не проверяет права и старый пароль. Никогда не бросает после записи пароля.
 */
export async function changePassword(userId: string, newPassword: string, source?:
  | { resetHash: string }
  | { req: NextRequest; response: NextResponse; sessionId: string; verifiedHash: string }
): Promise<number> {
  const password = await hashPassword(newPassword);
  const { user, ids, passwordChangedAt } = await db.$transaction(async tx => {
    const owner = await lockSessionOwner(tx, userId);
    if (source && "resetHash" in source) {
      const burned = await tx.passwordResetToken.deleteMany({
        where: { userId, tokenHash: source.resetHash, expiresAt: { gt: new Date() } },
      });
      if (!burned.count) throw new SessionUnavailable();
    }
    const current = source && "sessionId" in source ? source : undefined;
    if (current) await requireActiveDevice(tx, userId, current.sessionId);
    const passwordChangedAt = new Date(Math.max(Date.now(), (owner.passwordChangedAt?.getTime() ?? 0) + 1));
    const user = await tx.user.update({
      where: { id: userId, password: current?.verifiedHash },
      data: { password, passwordChangedAt, legacySessionsBlocked: true },
      select: { id: true, email: true, name: true, emoji: true, color: true, plan: true, passwordChangedAt: true },
    });
    await tx.passwordResetToken.deleteMany({ where: { userId } });
    const ids = await revokeDevices(tx, userId);
    // В профиле перевыпускаем сессию атомарно со сменой пароля.
    // Ни администратору, ни получателю ссылки сброса cookie не выдаём.
    if (current) await writeSessionCookie(tx, current.req, current.response, user);
    return { user, ids, passwordChangedAt };
  });
  disconnectSessions(ids);

  // Колокольчик в приложении. Формулировка нейтральная: подходит и смене
  // самого пользователем, и сбросу по ссылке, и замене пароля админом
  // (notifyUser никогда не бросает)
  await notifyUser(userId, {
    type: "password",
    title: "Пароль вашего аккаунта изменён",
    body: "Если вы меняли пароль — всё в порядке. Если нет — срочно свяжитесь с админом через «Обратная связь».",
  });

  // Письмо дублирует колокольчик; без SMTP_HOST sendMail тихо пропустит отправку
  void sendMail({ to: user.email, ...passwordChangedEmail(user.name) });
  return passwordChangedAt.getTime();
}
