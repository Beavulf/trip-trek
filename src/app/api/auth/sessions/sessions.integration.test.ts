// Только изолированная БД с миграциями, как в trip-calendar.integration.test.ts.
import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import { NextRequest, NextResponse } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/notify", () => ({ notifyUser: vi.fn() }));
vi.mock("@/lib/mail/mailer", () => ({ sendMail: vi.fn(), mailLink: (path: string) => "https://sessions.test" + path }));

const database = process.env.SPLIT_TEST_DATABASE_URL;
describe.skipIf(!database)("Устройства и отзыв (Postgres)", () => {
  const secret = randomUUID();
  const alice = randomUUID(), bob = randomUUID();
  let db: typeof import("@/lib/db").db;
  let sessions: typeof import("./route");
  let login: typeof import("@/lib/session-cookie").issueLogin;
  let change: typeof import("@/lib/password").changePassword;
  beforeAll(async () => {
    vi.stubEnv("DATABASE_URL", database!);
    vi.stubEnv("NEXTAUTH_SECRET", secret);
    ({ db } = await import("@/lib/db"));
    sessions = await import("./route");
    ({ issueLogin: login } = await import("@/lib/session-cookie"));
    ({ changePassword: change } = await import("@/lib/password"));
    await db.user.createMany({ data: [alice, bob].map(id => ({
      id, email: id + "@sessions.test", password: "fixture", name: "Тест",
    })) });
  });
  afterAll(async () => {
    if (db) {
      await db.user.deleteMany({ where: { id: { in: [alice, bob] } } });
      await db.$disconnect();
    }
    vi.unstubAllEnvs();
  });
  const request = (cookie: string, body?: unknown) => new NextRequest("http://localhost/api/auth/sessions", {
    method: body ? "DELETE" : "GET",
    headers: { cookie, "content-type": "application/json", "user-agent": "SecretAndroid/99 Chrome/1234" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const read = (cookie: string) => sessions.GET(request(cookie));
  const cookie = (r: NextResponse) => "next-auth.session-token=" + r.cookies.get("next-auth.session-token")!.value;
  const start = async (id: string) => {
    const r = NextResponse.json({});
    await login(request(""), r, await db.user.findUniqueOrThrow({ where: { id } }), null);
    return cookie(r);
  };
  const legacy = () => "next-auth.session-token=" + jwt.sign({ id: alice, name: randomUUID() }, secret, { expiresIn: "1h" });

  it("импортирует прежний JWT один раз, различает устройства, закрывает чужое только своему владельцу", async () => {
    const old = legacy(), dormant = legacy();
    const [a,b] = await Promise.all([read(old), read(old)]);
    expect(await a.json()).toEqual(await b.json());
    const [current, other, foreign] = await Promise.all([start(alice), start(alice), start(bob)]);
    const data = await (await read(current)).json();
    expect(data.sessions).toHaveLength(3);
    expect(JSON.stringify(data)).not.toContain("SecretAndroid");
    const currentId = data.sessions[0].id;
    const remove = (params: object) => sessions.DELETE(request(current, { currentId, ...params }));
    expect((await remove({ id: (await (await read(foreign)).json()).sessions[0].id })).status).toBe(404);
    expect((await remove({ id: (await (await read(old)).json()).sessions[0].id })).status).toBe(200);
    expect((await read(old)).status).toBe(401);
    expect((await read(other)).status).toBe(200);
    expect(await (await remove({ others: true })).json()).toEqual({ ok: true, loggedOut: false, revoked: 1 });
    expect((await read(other)).status).toBe(401);
    expect((await read(dormant)).status).toBe(401);
    expect((await read(foreign)).status).toBe(200);
    expect((await remove({ id: currentId })).cookies.get("next-auth.session-token")?.maxAge).toBe(0);
    expect((await read(current)).status).toBe(401);
  });

  it("смена в профиле заменяет текущую cookie, сброс отзывает все и сжигает ссылку", async () => {
    const [first, second] = await Promise.all([start(bob), start(bob)]);
    const response = NextResponse.json({});
    const sessionId = (await (await read(first)).json()).sessions[0].id;
    await change(bob, randomUUID(), { sessionId, req: request(first), response, verifiedHash: "fixture" });
    expect((await read(first)).status).toBe(401);
    expect((await read(second)).status).toBe(401);
    const fresh = cookie(response);
    expect((await read(fresh)).status).toBe(200);
    const resetHash = randomUUID();
    await db.passwordResetToken.create({ data: { userId: bob, tokenHash: resetHash, expiresAt: new Date(Date.now() + 60_000) } });
    await change(bob, randomUUID(), { resetHash });
    expect((await read(fresh)).status).toBe(401);
    await expect(change(bob, randomUUID(), { resetHash })).rejects.toThrow();
  });
});
