import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET as readSession } from "@/app/api/auth/custom-session/route";
import { requireUser, sessionIsCurrent } from "./api-auth";

vi.mock("@/lib/db", () => ({ db: { deviceSession: { findUnique: async () => { throw new Error("Offline"); } } } }));
vi.mock("jsonwebtoken", () => ({ default: { verify: () => ({ id: "local-user" }) } }));

it("сбой проверки сессии отличается от выхода для API и клиента", async () => {
  const guest = new NextRequest("http://localhost/");
  expect((await requireUser(guest)).response?.status).toBe(401);
  expect(await (await readSession(guest)).json()).toEqual({ user: null });

  vi.stubEnv("NEXTAUTH_SECRET", "test-only");
  const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
  try {
    const req = new NextRequest("http://localhost/", { headers: { cookie: "next-auth.session-token=example" } });
    expect((await requireUser(req)).response?.status).toBe(503);
    expect((await readSession(req)).status).toBe(503);
  } finally {
    spy.mockRestore();
    vi.unstubAllEnvs();
  }
});

describe("Проверка сессии в API и при подключении к сокету", () => {
  const changedAt = new Date("2026-01-02T03:04:05.731Z");
  const passwordVersion = changedAt.getTime();
  const iat = Math.floor(passwordVersion / 1000);
  it("различает старую и перевыпущенную сессию в одной секунде", () => {
    expect(sessionIsCurrent({ iat, passwordVersion: null }, null)).toBe(true);
    expect(sessionIsCurrent({ iat, passwordVersion: null }, changedAt)).toBe(false);
    expect(sessionIsCurrent({ iat, passwordVersion }, changedAt)).toBe(true);
    expect(sessionIsCurrent({ iat, passwordVersion }, new Date(passwordVersion + 1))).toBe(false);
  });
  it("старый формат без версии требует выпуска после смены пароля", () => {
    expect(sessionIsCurrent({ iat }, null)).toBe(true);
    expect(sessionIsCurrent({ iat }, changedAt)).toBe(false);
    expect(sessionIsCurrent({ iat: iat + 1 }, changedAt)).toBe(true);
    expect(sessionIsCurrent({}, changedAt)).toBe(false);
  });
});
