import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { Secret, TOTP } from "otpauth";
import type { UserTotp } from "@prisma/client";

const period = 30;
export const setupLifetime = 10 * 60_000;

function boxKey(master: string, userId: string) {
  return Buffer.from(hkdfSync("sha256", master, userId, "TripTrek/TOTP/secret/v1", 32));
}

/** Случайный ключ приложения-аутентификатора отдаётся только при новой настройке. */
export function newEnrollment(master: string, userId: string, email: string) {
  const secret = new Secret({ size: 20 });
  const otp = new TOTP({ issuer: "TripTrek", label: email, secret, period, digits: 6, algorithm: "SHA1" });
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", boxKey(master, userId), iv);
  const data = Buffer.concat([cipher.update(secret.base32, "ascii"), cipher.final()]);
  const secretBox = Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64url");
  return { secretBox, secret: secret.base32, uri: otp.toString() };
}

function openSecret(master: string, row: UserTotp) {
  const box = Buffer.from(row.secretBox, "base64url");
  if (box.length !== 60) throw new Error("Повреждена запись второго фактора.");
  const decipher = createDecipheriv("aes-256-gcm", boxKey(master, row.userId), box.subarray(0, 12));
  decipher.setAuthTag(box.subarray(12, 28));
  return Buffer.concat([decipher.update(box.subarray(28)), decipher.final()]).toString("ascii");
}

// Каждый код содержит 80 случайных бит. Проверка не требует расшифровки
// TOTP, чтобы при замене секрета сервера сохранить путь восстановления.
function recoveryHash(userId: string, code: string) {
  return createHash("sha256").update("TripTrek/recovery/v1/" + userId + "/" + code).digest("hex");
}

export function newRecoveryCodes(userId: string) {
  const codes = Array.from({ length: 8 }, () => new Secret({ size: 10 }).base32);
  return {
    hashes: codes.map(code => recoveryHash(userId, code)),
    codes: codes.map(code => code.match(/.{4}/g)!.join("-")),
  };
}

/** Вызывающий код обязан записать результат условно по исходной revision.
 * Если конкурент уже использовал этот код, доступ выдавать нельзя. */
export function checkSecondFactor(row: UserTotp, input: unknown, master: string, now = Date.now()) {
  if (typeof input !== "string" || input.length > 40) return null;
  const code = input.trim().toUpperCase().replace(/[ -]/g, "");
  if (row.enabledAt && /^[A-Z2-7]{16}$/.test(code)) {
    const expected = Buffer.from(recoveryHash(row.userId, code), "hex");
    const hashes = row.recoveryHashes.filter(hash => {
      const actual = Buffer.from(hash, "hex");
      return actual.length !== expected.length || !timingSafeEqual(actual, expected);
    });
    if (hashes.length === row.recoveryHashes.length) return null;
    return { lastStep: row.lastStep, recoveryHashes: hashes, recovery: true };
  }
  if (!/^\d{6}$/.test(code)) return null;
  try {
    const otp = new TOTP({ secret: openSecret(master, row), period, digits: 6, algorithm: "SHA1" });
    const delta = otp.validate({ token: code, timestamp: now, window: 1 });
    if (delta === null) return null;
    const step = Math.floor(now / (period * 1000)) + delta;
    if (row.lastStep !== null && step <= row.lastStep) return null;
    return { lastStep: step, recoveryHashes: row.recoveryHashes, recovery: false };
  } catch {
    // При смене ключа отклоняем TOTP. В лог не должны попасть аргументы расшифровки.
    return null;
  }
}
