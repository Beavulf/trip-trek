import { createHash, randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { disconnectDeviceSockets } from "./ws-bus";

type Tx = Prisma.TransactionClient;
export const SESSION_SECONDS = 30 * 24 * 60 * 60;
const SEEN_INTERVAL = 5 * 60_000;

export interface SessionStamp {
  iat?: number;
  exp?: number;
  sid?: string;
  passwordVersion?: number | null;
}

export function sessionIsCurrent(token: SessionStamp, changedAt: Date | null): boolean {
  if (token.passwordVersion !== undefined) return token.passwordVersion === (changedAt?.getTime() ?? null);
  return !changedAt || (typeof token.iat === "number" && token.iat * 1000 >= changedAt.getTime());
}

/** Никаких IP, моделей, версий или произвольного текста из заголовков. */
export function deviceName(ua: string) {
  if (/TripTrekAndroid\//i.test(ua)) return "TripTrek · Android";
  const os = /Android/i.test(ua) ? "Android"
    : /iPad/i.test(ua) ? "iPad"
    : /iPhone|iPod/i.test(ua) ? "iPhone"
    : /Windows/i.test(ua) ? "Windows"
    : /Macintosh/i.test(ua) ? "macOS"
    : /Linux/i.test(ua) ? "Linux" : "";
  const browser = /Edg(?:A|iOS|e)?\//i.test(ua) ? "Edge"
    : /Firefox|FxiOS/i.test(ua) ? "Firefox"
    : /Chrome|CriOS/i.test(ua) ? "Chrome"
    : /Safari/i.test(ua) ? "Safari" : "Браузер";
  return os ? browser + " · " + os : browser;
}

export class SessionUnavailable extends Error {}

// Сериализуем только выдачу, импорт старого JWT и изменения списка сессий.
// Обычные HTTP-запросы и загрузка фотографий блокировки не берут.
export async function lockSessionOwner(tx: Tx, userId: string) {
  const [owner] = await tx.$queryRaw<{ passwordChangedAt: Date | null; legacySessionsBlocked: boolean }[]>`
    SELECT "passwordChangedAt", "legacySessionsBlocked" FROM "User" WHERE "id" = ${userId} FOR UPDATE
  `;
  if (!owner) throw new SessionUnavailable();
  return owner;
}

export async function createDeviceSession(tx: Tx, userId: string, ua: string) {
  const id = randomUUID();
  const exp = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
  await tx.deviceSession.create({
    data: { id, userId, device: deviceName(ua), expiresAt: new Date(exp * 1000) },
  });
  return { sid: id, exp };
}

// До появления sid токен не меняем. Хеш подписанных данных нужен для
// повторяемого идентификатора на всех запросах, сам JWT в БД не попадает.
export function legacySessionId(token: string) {
  return createHash("sha256").update(token.slice(0, token.lastIndexOf("."))).digest("hex");
}

async function importLegacy(userId: string, id: string, stamp: SessionStamp, ua: string) {
  if (!Number.isSafeInteger(stamp.iat) || !stamp.iat) return null;
  const expiresAt = new Date(Math.min(stamp.exp ?? Infinity, stamp.iat + SESSION_SECONDS) * 1000);
  if (!(expiresAt.getTime() > Date.now())) return null;
  const createdAt = new Date(stamp.iat * 1000);
  return db.$transaction(async tx => {
    const owner = await lockSessionOwner(tx, userId);
    if (owner.legacySessionsBlocked || !sessionIsCurrent(stamp, owner.passwordChangedAt)) return null;
    // Удалять запись отозванного старого JWT до конца срока нельзя:
    // иначе повторное обращение импортирует его как новое устройство.
    return tx.deviceSession.upsert({
      where: { id },
      create: { id, userId, device: deviceName(ua), expiresAt, createdAt },
      update: {},
      select: { userId: true, expiresAt: true, revokedAt: true, lastSeenAt: true },
    });
  }).catch(error => {
    if (error instanceof SessionUnavailable) return null;
    throw error;
  });
}

/** Вызов только после проверки подписи. Ошибка БД пробрасывается как 503. */
export async function checkDeviceSession(token: string, stamp: SessionStamp & { id: string }, ua: string) {
  const userId = stamp.id;
  if (stamp.sid !== undefined && (typeof stamp.sid !== "string" || !stamp.sid || !stamp.exp)) return null;
  const id = stamp.sid ?? legacySessionId(token);
  const row = await db.deviceSession.findUnique({
    where: { id },
    select: { userId: true, expiresAt: true, revokedAt: true, lastSeenAt: true },
  }) ?? (stamp.sid ? null : await importLegacy(userId, id, stamp, ua));
  const now = new Date();
  if (!row || row.userId !== userId || row.revokedAt || row.expiresAt <= now) return null;
  // Смена пароля атомарно отзывает все строки. На горячем пути достаточно
  // одного чтения по PK без запроса к User и без записи на каждый запрос.
  const cutoff = new Date(now.getTime() - SEEN_INTERVAL);
  if (row.lastSeenAt < cutoff) {
    void db.deviceSession.updateMany({
      where: { id, lastSeenAt: { lt: cutoff }, revokedAt: null },
      data: { lastSeenAt: now },
    }).catch(() => {});
  }
  return { sessionId: id, sessionExpiresAt: row.expiresAt.getTime() };
}

export async function requireActiveDevice(tx: Tx, userId: string, id: string) {
  const active = await tx.deviceSession.findFirst({
    where: { id, userId, revokedAt: null, expiresAt: { gt: new Date() } },
    select: { id: true },
  });
  if (!active) throw new SessionUnavailable();
}

/** Владелец уже заблокирован. Фиксируем точный набор для отключения сокетов после commit. */
export async function revokeDevices(tx: Tx, userId: string, filter: Prisma.DeviceSessionWhereInput = {}) {
  const now = new Date();
  const rows = await tx.deviceSession.updateManyAndReturn({
    where: { ...filter, userId, revokedAt: null, expiresAt: { gt: now } },
    data: { revokedAt: now }, select: { id: true },
  });
  return rows.map(row => row.id);
}

export async function revokeOtherSessions(tx: Tx, userId: string, currentId: string) {
  await tx.user.update({ where: { id: userId }, data: { legacySessionsBlocked: true }, select: { id: true } });
  await requireActiveDevice(tx, userId, currentId);
  return revokeDevices(tx, userId, { id: { not: currentId } });
}

export async function revokeSession(userId: string, currentId: string, id?: string) {
  const ids = await db.$transaction(async tx => {
    if (id === undefined) return revokeOtherSessions(tx, userId, currentId);
    await lockSessionOwner(tx, userId);
    await requireActiveDevice(tx, userId, currentId);
    return revokeDevices(tx, userId, { id });
  });
  disconnectSessions(ids);
  return ids.length;
}

export function disconnectSessions(ids: string[]) {
  if (ids.length) disconnectDeviceSockets(ids);
}
