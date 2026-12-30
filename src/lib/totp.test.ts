import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { TOTP } from "otpauth";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkSecondFactor, newEnrollment, newRecoveryCodes } from "./totp";
import { grantRecovery, recoveryGranted, verifyLoginTotp } from "./totp-login";

const { findUnique, updateMany, master } = vi.hoisted(() => ({
  findUnique: vi.fn(), updateMany: vi.fn(), master: crypto.randomUUID(),
}));
vi.mock("./db", () => ({ db: { userTotp: { findUnique, updateMany } } }));
vi.mock("./api-auth", () => ({ getJwtSecret: () => master }));

afterEach(() => {
  vi.resetAllMocks();
  vi.useRealTimers();
});

function fixture() {
  const userId = randomUUID();
  const { secret, secretBox } = newEnrollment(master, userId, "local@example.test");
  const { codes, hashes } = newRecoveryCodes(userId);
  const now = Date.now();
  const otp = new TOTP({ secret });
  const row = {
    userId, secretBox, revision: randomUUID(), lastStep: null,
    enabledAt: new Date(now), createdAt: new Date(now), recoveryHashes: hashes,
  };
  return { row, codes, otp, now };
}

describe("Двухэтапный вход", () => {
  it("поддерживает часы телефона на один интервал впереди и блокирует повтор", () => {
    const { row, otp, now } = fixture();
    const token = otp.generate({ timestamp: now + 30_000 });
    const match = checkSecondFactor(row, token, master, now);
    expect(!!match && !match.recovery).toBe(true);
    expect(checkSecondFactor({ ...row, lastStep: match!.lastStep }, token, master, now + 30_000)).toBeNull();
    for (const invalid of [undefined, null, {}, [], "123", "******", "0".repeat(100)]) {
      expect(checkSecondFactor(row, invalid, master, now)).toBeNull();
    }
  });

  it("привязывает шифротекст к владельцу и не пропускает ошибку расшифровки", () => {
    const { row, otp, now } = fixture();
    const token = otp.generate({ timestamp: now });
    expect(checkSecondFactor({ ...row, userId: randomUUID() }, token, master, now)).toBeNull();
    expect(checkSecondFactor(row, token, randomUUID(), now)).toBeNull();
    expect(checkSecondFactor({ ...row, secretBox: "" }, token, master, now)).toBeNull();
  });

  it("позволяет восстановление при смене секрета без хранения открытых кодов", () => {
    const { row, codes } = fixture();
    expect(new Set(codes).size).toBe(8);
    expect(codes.some(code => row.recoveryHashes.includes(code))).toBe(false);
    const next = checkSecondFactor(row, codes[0].toLowerCase().replaceAll("-", " "), randomUUID());
    expect(next?.recovery).toBe(true);
    expect(next?.recoveryHashes.length).toBe(7);
    expect(checkSecondFactor({ ...row, ...next }, codes[0], master)).toBeNull();
    expect(checkSecondFactor({ ...row, enabledAt: null }, codes[1], master)).toBeNull();
  });

  it("пропускает старые аккаунты и неподтверждённую настройку, но не включённый фактор", async () => {
    const { row } = fixture();
    findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ ...row, enabledAt: null }).mockResolvedValueOnce(row);
    expect(await verifyLoginTotp(row.userId, undefined)).toMatchObject({ ok: true, revision: null });
    expect(await verifyLoginTotp(row.userId, undefined)).toMatchObject({ ok: true, revision: null });
    expect(await verifyLoginTotp(row.userId, undefined)).toEqual({ ok: false });
    expect(updateMany).not.toHaveBeenCalled();
  });

  it("параллельные входы по одному резервному коду выигрывает только одна ревизия", async () => {
    const { row, codes } = fixture();
    findUnique.mockResolvedValue(row);
    updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    const checks = await Promise.all([0, 1].map(() => verifyLoginTotp(row.userId, codes[0])));
    expect(checks.filter(c => c.ok).length).toBe(1);
    expect(updateMany.mock.calls[0][0].where.revision === row.revision).toBe(true);
    expect(updateMany.mock.calls[0][0].data.revision !== row.revision).toBe(true);
  });

  it("подтверждение восстановления ограничено одной сессией, ревизией и пятью минутами", () => {
    vi.useFakeTimers();
    const { row } = fixture();
    const response = NextResponse.json({});
    const session = randomUUID();
    response.cookies.set("next-auth.session-token", session);
    grantRecovery(response, row.userId, row.revision);
    const request = new NextRequest("http://localhost/api/auth/totp");
    for (const cookie of response.cookies.getAll()) request.cookies.set(cookie.name, cookie.value);
    expect(recoveryGranted(request, row.userId, row.revision)).toBe(true);
    expect(recoveryGranted(request, row.userId, randomUUID())).toBe(false);
    expect(recoveryGranted(request, randomUUID(), row.revision)).toBe(false);
    request.cookies.set("next-auth.session-token", randomUUID());
    expect(recoveryGranted(request, row.userId, row.revision)).toBe(false);
    request.cookies.set("next-auth.session-token", session);
    vi.advanceTimersByTime(301_000);
    expect(recoveryGranted(request, row.userId, row.revision)).toBe(false);
  });
});
