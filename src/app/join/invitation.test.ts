import { afterEach, describe, expect, it, vi } from "vitest";
import { safeCallback } from "@/lib/safe-callback";
import { invitationFor, lookupTrip, validCodeLength, type TripPreview } from "./invitation";

const trip: TripPreview = {
  title: "К морю", destination: "Пляж", coverEmoji: "⛵", coverColor: "#ffffff",
  startDate: "2026-07-04T00:00:00Z", totalDays: 2, members: [],
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("приглашение в поездку", () => {
  it("предпросмотр, POST и оба варианта входа используют один код", async () => {
    const fetchPreview = vi.fn().mockResolvedValue(Response.json(trip));
    vi.stubGlobal("fetch", fetchPreview);
    const signal = new AbortController().signal;
    const code = "A&B+0123";
    const invitation = await lookupTrip(code, signal);
    expect(fetchPreview).toHaveBeenCalledWith(invitation.joinUrl, { signal });
    expect(invitation.joinUrl).toBe("/api/trips/join?code=A%26B%2B0123");
    for (const [mode, url] of [["login", invitation.loginUrl], ["register", invitation.registerUrl]]) {
      const login = new URL(url, "https://example.test");
      expect(login.searchParams.get("mode")).toBe(mode);
      expect(login.searchParams.has("code")).toBe(false);
      expect(safeCallback(login.searchParams.get("callbackUrl"))).toBe("/join?code=A%26B%2B0123&join=1");
    }
  });

  it("запоздавший ответ не получает код из изменённого поля", async () => {
    let currentCode = "OLD1";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(trip)));
    const pending = lookupTrip(currentCode, new AbortController().signal);
    currentCode = "NEW2";
    const old = await pending;
    expect(old.code).toBe("OLD1");
    expect(old.joinUrl).not.toBe(invitationFor(currentCode, trip).joinUrl);
  });

  it("не даёт отправлять заведомо неподходящие по длине коды", () => {
    expect(validCodeLength("AB")).toBe(false);
    expect(validCodeLength("ABC")).toBe(true);
    expect(validCodeLength("A".repeat(64))).toBe(true);
    expect(validCodeLength("A".repeat(65))).toBe(false);
  });

  it("показывает понятные ошибки вместо технических сообщений", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json({ error: "Invalid invite code" }, { status: 404 }))
      .mockResolvedValueOnce(new Response("Too many requests", { status: 429 }))
      .mockResolvedValueOnce(new Response("Bad gateway", { status: 502 }))
      .mockRejectedValueOnce(new TypeError("Failed to fetch")));
    const signal = new AbortController().signal;
    await expect(lookupTrip("DEMO", signal)).rejects.toThrow(/Поездка не найдена/);
    await expect(lookupTrip("DEMO", signal)).rejects.toThrow(/через минуту/);
    await expect(lookupTrip("DEMO", signal)).rejects.toThrow(/сервером/);
    await expect(lookupTrip("DEMO", signal)).rejects.toThrow(/сервером/);
  });
});
