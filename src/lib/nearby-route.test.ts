import { NextRequest, NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { auth, limited } = vi.hoisted(() => ({ auth: vi.fn(), limited: vi.fn() }));
vi.mock("@/lib/api-auth", () => ({ requireUser: auth }));
vi.mock("@/lib/rate-limit", () => ({ userRateLimit: limited }));

const request = async (params: string) => {
  const { GET } = await import("@/app/api/nearby/route");
  return GET(new NextRequest("https://example.org/api/nearby?" + params, { headers: { Cookie: "session=private-cookie" } }));
};

beforeEach(() => {
  auth.mockResolvedValue({ user: { id: "local-user" }, response: null });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  vi.resetModules();
});

describe("GET /api/nearby", () => {
  it("останавливается до поиска для гостей, при исчерпанном лимите и некорректной точке", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    auth.mockResolvedValueOnce({ response: NextResponse.json({}, { status: 401 }) });
    expect((await request("lat=0&lng=0")).status).toBe(401);
    limited.mockReturnValueOnce(NextResponse.json({}, { status: 429 }));
    expect((await request("lat=0&lng=0&scope=map")).status).toBe(429);
    expect(limited).toHaveBeenCalledWith(expect.anything(), "local-user", "nearby", 60, 3600000);
    expect((await request("lng=0&scope=map")).status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("не передаёт поставщику cookie, поездку, пользователя или исходную точку", async () => {
    const fetch = vi.fn(() => Response.json({ elements: [] }));
    vi.stubGlobal("fetch", fetch);
    const result = await request("lat=51.50786&lng=-0.12752&scope=map&tripId=private-trip");
    expect(result.status).toBe(200);
    expect(result.headers.get("cache-control")).toBe("private, no-store");
    expect(await result.json()).toMatchObject({ places: [], stale: false });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(fetch.mock.calls)).not.toMatch(/private-cookie|private-trip|local-user|51\.50786|0\.12752/);
  });

  it("возвращает только заведения старому клиенту, все категории карте", async () => {
    const fetch = vi.fn(() => Response.json({ elements: [
      { type: "node", id: 1, lat: 0, lon: 0, tags: { amenity: "cafe" } },
      { type: "node", id: 2, lat: 0, lon: 0, tags: { shop: "supermarket" } },
    ] }));
    vi.stubGlobal("fetch", fetch);
    expect((await (await request("lat=0&lng=0&scope=map")).json()).places).toHaveLength(2);
    expect((await (await request("lat=0&lng=0&radius=300&category=all")).json()).places).toHaveLength(1);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("сообщает об ошибке источников без передачи содержимого ответа", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Response("private-detail", { status: 504 })));
    const result = await request("lat=0&lng=0&scope=map");
    expect(result.status).toBe(503);
    expect(await result.text()).not.toContain("private-detail");
  });
});
