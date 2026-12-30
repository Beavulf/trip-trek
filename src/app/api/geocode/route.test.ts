import { NextRequest, NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { auth, limited, reserve, outbound } = vi.hoisted(() => ({
  auth: vi.fn(), limited: vi.fn(), reserve: vi.fn(), outbound: vi.fn(),
}));
vi.mock("@/lib/api-auth", () => ({ requireUser: auth }));
vi.mock("@/lib/rate-limit", () => ({ userRateLimit: limited }));
vi.mock("@/lib/geocode-place", () => ({ reserveGeocodeSlot: reserve }));
vi.mock("@/lib/outbound", () => ({ fetchJson: outbound }));

import { GET } from "./route";

const request = (params: string) => GET(new NextRequest("http://localhost/api/geocode?" + params));
beforeEach(() => {
  vi.resetAllMocks();
  auth.mockResolvedValue({ user: { id: "local-user" }, response: null });
  reserve.mockResolvedValue(true);
});

describe("Карта и геокодинг", () => {
  it("не отправляет адрес без авторизации или при исчерпанном лимите", async () => {
    auth.mockResolvedValueOnce({ response: NextResponse.json({}, { status: 401 }) });
    expect((await request("q=Париж")).status).toBe(401);
    limited.mockReturnValueOnce(NextResponse.json({}, { status: 429 }));
    expect((await request("q=Париж")).status).toBe(429);
    expect(limited).toHaveBeenCalledWith(expect.anything(), "local-user", "geocode", 60, 3600000);
    expect(outbound).not.toHaveBeenCalled();
  });

  it("возвращает 400 до внешнего запроса для ошибочного адреса или координат", async () => {
    for (const q of ["q=а", "q=" + "а".repeat(301), "q=Киев&lat=1", "lat=1x&lng=25", "lat=0&lng=181", "lat=91&lng=0"]) {
      expect((await request(q)).status).toBe(400);
    }
    expect(reserve).not.toHaveBeenCalled();
    expect(outbound).not.toHaveBeenCalled();
  });

  it("различает пустой ответ, недоступность сервиса и найденное место", async () => {
    reserve.mockResolvedValueOnce(false);
    expect((await request("q=Музей")).status).toBe(503);
    expect(outbound).not.toHaveBeenCalled();
    outbound.mockResolvedValueOnce([]).mockResolvedValueOnce(null).mockResolvedValueOnce([
      { lat: "41.90", lon: "12.5", display_name: "Музей, Рим" },
    ]);
    expect(await (await request("q=Музей")).json()).toEqual({ results: [] });
    expect((await request("q=Музей")).status).toBe(503);
    const result = await request("q=Музей&lat=41.9&lng=12.4");
    expect(await result.json()).toEqual({ results: [{ lat: 41.9, lng: 12.5, address: "Музей, Рим" }] });
    expect(outbound).toHaveBeenLastCalledWith(expect.stringContaining("viewbox="),
      { cacheSec: 86400, timeoutMs: 8000, retries: 0 });
  });

  it("при пустом ответе на обратный запрос явно помечает отсутствие адреса", async () => {
    outbound.mockResolvedValueOnce({}).mockResolvedValueOnce({ display_name: "Отель" });
    expect(await (await request("lat=0&lng=0")).json()).toMatchObject({ fallback: true });
    expect(await (await request("lat=55&lng=34")).json()).toMatchObject({ address: "Отель" });
  });
});
