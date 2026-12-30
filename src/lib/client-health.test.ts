import { NextRequest, NextResponse } from "next/server";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { HealthWindow, healthSnapshot, type HealthEvent } from "./client-health";
import type { TripTab } from "./trip-store";
import { POST } from "@/app/api/client-health/route";

const { auth, limit } = vi.hoisted(() => ({ auth: vi.fn(), limit: vi.fn() }));
vi.mock("@/lib/api-auth", () => ({ requireUser: auth }));
vi.mock("@/lib/rate-limit", () => ({ userRateLimit: limit }));
afterEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

const ready = { section: "map", mobile: true, event: "ready", ms: 14.7 } as const;
const error = { section: "budget", mobile: false, event: "error" } as const;

describe("Обезличенные показатели клиента", () => {
  it("список разделов совпадает с TripTab, ноль измерений не подменяется мгновенным открытием", () => {
    expectTypeOf<HealthEvent["section"]>().toEqualTypeOf<TripTab>();
    const snapshot = new HealthWindow().snapshot();
    expect(snapshot.total.ready).toEqual({ count: 0, median: null, p95: null });
    expect(snapshot).toMatchObject({ devices: [], sections: [], versions: [], truncated: false });
  });

  it("считает медиану и ближайший ранг p95 отдельно для запуска и переходов", () => {
    const stats = new HealthWindow();
    for (let ms = 20; ms > 0; ms--) stats.record({ ...ready, ms }, "browser");
    stats.record({ ...ready, event: "tab", ms: 0 }, 19);
    stats.record({ ...ready, event: "tab" }, 19);
    stats.record({ ...ready, event: "tab", ms: 120000 }, 18);
    stats.record(error, "browser");
    stats.record({ ...error, event: "reject" }, 19);
    const result = stats.snapshot();
    expect(result.total).toEqual({
      ready: { count: 20, median: 10.5, p95: 19 }, tab: { count: 3, median: 15, p95: 120000 }, error: 1, reject: 1,
    });
    expect(result.devices).toMatchObject([
      { device: "android", tab: { count: 3 }, reject: 1 },
      { device: "mobile", ready: { count: 20 } },
      { device: "desktop", error: 1 },
    ]);
    expect(result.sections).toMatchObject([
      { section: "map", ready: { count: 20 }, tab: { count: 3 } },
      { section: "budget", error: 1, reject: 1 },
    ]);
    expect(result.versions).toMatchObject([{ version: 19, tab: { count: 2, median: 7.5 } }, { version: 18 }]);
  });

  it("не принимает произвольные поля, тексты ошибок, длительности вне диапазона и версии из тела", () => {
    const stats = new HealthWindow();
    for (const body of [
      null, [ready], {}, { ...ready, userId: "private" }, { ...ready, version: 19 },
      { ...ready, section: "/map?token=private" }, { ...ready, event: "unknown" }, { ...ready, mobile: "yes" },
      { ...error, ms: 1 }, { ...error, message: "private" }, { ...error, event: "ready" },
      ...[-1, 120001, null, "22", NaN, Infinity].map(ms => ({ ...ready, ms })),
    ]) expect(stats.record(body, "browser")).toBe(false);
    expect(stats.snapshot().sections).toEqual([]);
  });

  it("ограничивает число версий, сохраняя общий счётчик всех клиентов", () => {
    const stats = new HealthWindow();
    for (let version = 1; version <= 20; version++) stats.record(ready, version);
    stats.record(ready, 1);
    stats.record(ready, 9999);
    stats.record(ready, 10000);
    stats.record(ready, 0);
    const snapshot = stats.snapshot();
    expect(snapshot.versions).toHaveLength(12);
    expect(snapshot.versions.slice(0, 2).map(row => row.version)).toEqual([1, 9999]);
    expect(snapshot.devices).toMatchObject([{ device: "android", ready: { count: 22 } }, { device: "mobile", ready: { count: 2 } }]);
    expect(snapshot.total.ready.count).toBe(24);
  });

  it("вытесняет старые записи и снимает предупреждение ровно через сутки", () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(100);
    const stats = new HealthWindow(2);
    stats.record(error, 19);
    clock.mockReturnValue(200);
    stats.record(ready, 19);
    clock.mockReturnValue(300);
    stats.record({ ...ready, ms: 7 }, "browser");
    expect(stats.snapshot()).toMatchObject({ since: 200, truncated: true, total: { error: 0, ready: { count: 2, median: 11 } } });
    clock.mockReturnValue(86_400_100);
    expect(stats.snapshot()).toMatchObject({ since: 100, truncated: false, total: { ready: { count: 2 } } });
    clock.mockReturnValue(86_400_200);
    expect(stats.snapshot()).toMatchObject({ versions: [], total: { ready: { count: 1, median: 7 } } });
    clock.mockReturnValue(86_400_300);
    expect(stats.snapshot().sections).toEqual([]);
  });
});

function request(body: string) {
  return new NextRequest("http://localhost/api/client-health", {
    method: "POST", body, headers: { "user-agent": "private-device TripTrekAndroid/91", "content-type": "application/json" },
  });
}

describe("POST /api/client-health", () => {
  it("проверяет авторизацию и лимит перед обработкой", async () => {
    auth.mockResolvedValueOnce({ response: NextResponse.json({}, { status: 401 }) });
    expect((await POST(request("{}"))).status).toBe(401);
    expect(limit).not.toHaveBeenCalled();
    auth.mockResolvedValueOnce({ user: { id: "private-user" } });
    limit.mockReturnValueOnce(NextResponse.json({}, { status: 429 }));
    expect((await POST(request("{}"))).status).toBe(429);
    expect(limit).toHaveBeenCalledWith(expect.anything(), "private-user", "client-health", 60, 60_000);
  });

  it("не сохраняет заголовки и id, ограничивает тело даже без Content-Length", async () => {
    auth.mockResolvedValue({ user: { id: "private-user" } });
    const before = healthSnapshot().total.ready.count;
    for (const bad of ["{", " ".repeat(512) + JSON.stringify(ready), JSON.stringify({ ...ready, url: "private" })]) {
      expect((await POST(request(bad))).status).toBe(400);
    }
    expect((await POST(request(JSON.stringify(ready)))).status).toBe(204);
    const result = healthSnapshot();
    expect(result.total.ready.count).toBe(before + 1);
    expect(result.versions.some(v => v.version === 91 && v.ready.count > 0)).toBe(true);
    expect(JSON.stringify(result)).not.toContain("private");
  });
});
