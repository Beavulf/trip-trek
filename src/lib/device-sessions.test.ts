import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import type { IncomingMessage } from "node:http";
import type { Server, Socket } from "socket.io";
import { NextRequest, NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import jwt from "jsonwebtoken";
import { getUserFromIncomingMessage, requireUser } from "./api-auth";
import { deviceName, legacySessionId, SessionUnavailable } from "./device-sessions";
import { issueLogin } from "./session-cookie";
import { disconnectDeviceSockets, setIo } from "./ws-bus";
import { bindSessionLifetime, wsHandshakeAuth } from "../../server/ws-auth";
import { GET as readSession } from "@/app/api/auth/custom-session/route";
import { DELETE, GET } from "@/app/api/auth/sessions/route";
import { POST as signout } from "@/app/api/auth/custom-signout/route";

const db = vi.hoisted(() => ({
  $queryRaw: vi.fn(),
  $transaction: vi.fn(),
  user: { update: vi.fn() },
  userTotp: { findUnique: vi.fn() },
  deviceSession: {
    findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), upsert: vi.fn(),
    updateManyAndReturn: vi.fn(), deleteMany: vi.fn(), create: vi.fn(),
  },
}));
vi.mock("@/lib/db", () => ({ db }));

const secret = randomUUID();
const account = { id: "alice", name: "Алиса", email: "alice@example.test", emoji: "", color: "", plan: "free", passwordChangedAt: null };
const sign = (sid?: string, lifetime = 60) => jwt.sign({ id: account.id, sid }, secret, { expiresIn: lifetime });
const token = sign("one");
function req(value = token, body?: unknown) {
  return new NextRequest("https://test.invalid/api/auth/sessions", {
    method: body ? "DELETE" : "GET",
    headers: { cookie: "next-auth.session-token=" + value, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
}
const incoming = () => ({ headers: { cookie: "next-auth.session-token=" + token } }) as IncomingMessage;
const row = { userId: account.id, expiresAt: new Date(Date.now() + 60_000), lastSeenAt: new Date(), revokedAt: null };

beforeEach(() => {
  vi.stubEnv("NEXTAUTH_SECRET", secret);
  db.$transaction.mockImplementation(callback => callback(db));
  db.$queryRaw.mockResolvedValue([{ passwordChangedAt: null, legacySessionsBlocked: false }]);
  db.deviceSession.findUnique.mockResolvedValue(row);
  db.deviceSession.findFirst.mockResolvedValue({ id: "one" });
  db.deviceSession.deleteMany.mockResolvedValue({ count: 0 });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe("Устройства", () => {
  it("оставляет лишь платформу и приложение", () => {
    expect(deviceName("secret; Android 13 A100 TripTrekAndroid/101")).toBe("TripTrek · Android");
    expect(deviceName("iPhone; CPU iPhone OS 25; Safari/123")).toBe("Safari · iPhone");
    expect(deviceName("private 127.0.0.1")).toBe("Браузер");
  });

  it("различает два входа за одну секунду, не выдаёт cookie при изменении MFA", async () => {
    db.userTotp.findUnique.mockResolvedValue(null);
    const a = NextResponse.json({}), b = NextResponse.json({});
    await issueLogin(req(), a, account, null);
    await issueLogin(req(), b, account, null);
    expect(a.cookies.get("next-auth.session-token")?.value).not.toEqual(b.cookies.get("next-auth.session-token")?.value);
    db.userTotp.findUnique.mockResolvedValue({ enabledAt: new Date(), revision: "new" });
    await expect(issueLogin(req(), NextResponse.json({}), account, null)).rejects.toThrow(SessionUnavailable);
    expect(db.deviceSession.create).toHaveBeenCalledTimes(2);
  });

  it("не кэширует проверку между HTTP-запросами, делает одну проверку внутри запроса", async () => {
    const request = incoming();
    const first = await Promise.all([getUserFromIncomingMessage(request), getUserFromIncomingMessage(request)]);
    expect(first[0]?.sessionId).toBe("one");
    expect(db.deviceSession.findUnique).toHaveBeenCalledTimes(1);
    db.deviceSession.findUnique.mockResolvedValue(null);
    expect(await getUserFromIncomingMessage(incoming())).toBeNull();
    expect(db.deviceSession.upsert).not.toHaveBeenCalled();
  });

  it.each([{ ...row, userId: "bob" }, { ...row, revokedAt: new Date() }, { ...row, expiresAt: new Date(0) }])(
    "отказывает чужому, отозванному и истёкшему устройству в HTTP, custom-session и WS", async value => {
      db.deviceSession.findUnique.mockResolvedValue(value);
      expect((await requireUser(req())).response?.status).toBe(401);
      expect(await (await readSession(req())).json()).toEqual({ user: null });
      const callback = vi.fn();
      await wsHandshakeAuth({ request: incoming(), data: {} } as Socket, callback);
      expect(callback).toHaveBeenCalledWith(expect.any(Error));
    },
  );

  it("не вызывает БД с просроченным JWT", async () => {
    expect((await GET(req(sign("one", -1)))).status).toBe(401);
    expect(db.deviceSession.findUnique).not.toHaveBeenCalled();
  });

  it("отличает удаление владельца старого JWT от временного сбоя БД", async () => {
    db.deviceSession.findUnique.mockResolvedValue(null);
    db.$queryRaw.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error("offline"));
    expect((await GET(req(sign()))).status).toBe(401);
    expect((await GET(req(sign()))).status).toBe(503);
  });

  it("лениво регистрирует старый JWT, а после отзыва не воскрешает запись", async () => {
    const old = sign();
    db.deviceSession.findUnique.mockResolvedValue(null);
    db.deviceSession.upsert.mockResolvedValue(row);
    expect((await requireUser(req(old))).user?.sessionId).toBe(legacySessionId(old));
    db.deviceSession.findUnique.mockResolvedValue({ ...row, revokedAt: new Date() });
    expect((await requireUser(req(old))).response?.status).toBe(401);
    db.deviceSession.findUnique.mockResolvedValue(null);
    db.$queryRaw.mockResolvedValue([{ legacySessionsBlocked: true, passwordChangedAt: null }]);
    expect((await requireUser(req(old))).response?.status).toBe(401);
    expect(db.deviceSession.upsert).toHaveBeenCalledTimes(1);
  });

  it("показывает текущую сессию первой и не допускает отзыв после смены аккаунта", async () => {
    db.deviceSession.findMany.mockResolvedValue([{ id: "two" }, { id: "one" }]);
    expect(await (await GET(req())).json()).toEqual({ userId: "alice", sessions: [{ id: "one", current: true }, { id: "two", current: false }] });
    expect((await DELETE(req(token, { currentId: "two", others: true }))).status).toBe(409);
    expect((await DELETE(req(token, { currentId: "one", others: true, id: "two" }))).status).toBe(400);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("отзывает только нужную сессию у владельца, при выходе удаляет cookie", async () => {
    db.deviceSession.updateManyAndReturn.mockResolvedValueOnce([]).mockResolvedValue([{ id: "one" }]);
    expect((await DELETE(req(token, { currentId: "one", id: "two" }))).status).toBe(404);
    expect(db.deviceSession.updateManyAndReturn).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: "two", userId: "alice", revokedAt: null }),
    }));
    expect((await signout(req())).cookies.get("next-auth.session-token")?.maxAge).toBe(0);
    expect(db.deviceSession.updateManyAndReturn).toHaveBeenCalledTimes(2);
  });

  it("отклоняет только затронутый handshake, отключает активные сокеты по отзыву и истечению JWT", async () => {
    vi.useFakeTimers();
    const make = async () => {
      const socket = {
        request: incoming(), conn: Object.assign(new EventEmitter(), { readyState: "open" }),
        data: {}, disconnect: vi.fn(), once: vi.fn(),
      } as unknown as Socket;
      await wsHandshakeAuth(socket, vi.fn());
      return socket;
    };
    const a = await make();
    disconnectDeviceSockets(["two"]);
    expect(bindSessionLifetime(a)).toBe(true);
    setIo({ sockets: { sockets: new Map([["a",a]]) } } as unknown as Server);
    const b = await make();
    disconnectDeviceSockets(["one"]);
    expect(bindSessionLifetime(b)).toBe(false);
    expect(a.disconnect).toHaveBeenCalledWith(true);
    expect(b.disconnect).toHaveBeenCalledWith(true);
    const c = await make();
    c.data.sessionExpiresAt = Date.now() + 30 * 86400_000;
    expect(bindSessionLifetime(c)).toBe(true);
    vi.advanceTimersByTime(30 * 86400_000);
    expect(c.disconnect).toHaveBeenCalledWith(true);
  });
});
