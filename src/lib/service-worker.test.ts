import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const script = readFileSync("public/sw.js", "utf8");
const origin = "https://local.test";
const chunk = "/_next/static/chunks/main-app-dc5882c6c75f704a.js";

function worker(cached?: object) {
  const handlers: Record<string, (event: object) => void> = {};
  const wait: Promise<unknown>[] = [];
  const waitUntil = (pending: Promise<unknown>) => wait.push(pending);
  const event = async (type: string, args: object) => {
    handlers[type]({ ...args, waitUntil });
    await Promise.all(wait);
  };
  const put = vi.fn(async () => undefined);
  const fetch = vi.fn(async (_url: unknown) => ({
    status: 200, type: "basic", redirected: false,
    headers: new Headers({ "content-type": "text/html" }), clone: () => ({}),
  }));
  const remove = vi.fn(async (_key: string) => true);
  const cache = { match: vi.fn(async (_key: unknown) => cached), put };
  const clients = { matchAll: vi.fn(async (): Promise<{url: string; focus: () => void}[]> => []), openWindow: vi.fn() };
  runInNewContext(script, {
    clients, URL, Response, console: { log: vi.fn() }, fetch,
    caches: { open: async () => cache, keys: async () => ["triptrek-old", "other-app"], delete: remove },
    self: {
      location: { origin }, clients: { claim: vi.fn() },
      addEventListener: (key: string, fn: (event: object) => void) => { handlers[key] = fn; },
    },
  });
  const request = async (path: string, mode = "cors", method = "GET", headers = new Headers()) => {
    const respondWith = vi.fn(waitUntil);
    await event("fetch", { request: { url: new URL(path, origin).href, mode, headers, method }, respondWith });
    return respondWith.mock.calls.length;
  };
  return { event, request, put, fetch, remove, clients, match: cache.match };
}

describe("офлайн-оболочка TripTrek", () => {
  it.each(["/api/trip", "/socket.io/", "/uploads/a.jpg", "/p/x/image/a", "/p/x/photos.zip",
    "https://other.test" + chunk, "/_next/static/chunks/app/page.js"])("пропускает %s мимо кэша", async (path) => {
    expect(await worker().request(path)).toBe(0);
  });

  it.each(["/p/x", "/?code=x", "/join/x", "/reset-password", "/admin/settings"])("не сохраняет страницу %s", async (path) => {
    expect(await worker().request(path, "navigate")).toBe(0);
  });

  it("пропускает POST и RSC, а главную страницу обновляет по сети", async () => {
    const sw = worker({});
    expect(await sw.request(chunk, "cors", "POST")).toBe(0);
    expect(await sw.request("/", "navigate", "GET", new Headers({ rsc: "1" }))).toBe(0);
    expect(await sw.request("/", "navigate")).toBe(1);
    expect(sw.put).toHaveBeenCalledOnce();
  });

  it("не перезапрашивает файл с хешем, но проверяет обновления манифеста", async () => {
    const sw = worker({});
    expect(await sw.request(chunk)).toBe(1);
    expect(sw.fetch).not.toHaveBeenCalled();
    await sw.request("/manifest.webmanifest");
    expect(sw.fetch).toHaveBeenCalledOnce();
  });

  it("не пишет no-store и редирект на вход в кэш", async () => {
    const sw = worker();
    sw.fetch.mockResolvedValueOnce({ status: 200, type: "basic", redirected: false,
      headers: new Headers({ "cache-control": "no-store" }), clone: () => ({}) });
    await sw.request(chunk);
    sw.fetch.mockResolvedValueOnce({ status: 200, type: "basic", redirected: true,
      headers: new Headers({ "content-type": "text/html" }), clone: () => ({}) });
    await sw.request("/", "navigate");
    expect(sw.put).not.toHaveBeenCalled();
  });

  it("при первом запуске прогревает только оболочку и собственную статику", async () => {
    const sw = worker();
    await sw.event("message", { data: { type: "PREPARE_SHELL", assets: [
      chunk, "https://other.test" + chunk, "/api/user", "/p/x", "/uploads/a.jpg",
    ] } });
    expect(sw.fetch.mock.calls.map(([url]) => url)).toEqual(["/", origin + chunk]);
    expect(sw.put).toHaveBeenCalledTimes(2);
  });

  it.each(["/?day=2", "/?tab=info", "/?tab=itinerary", "/?tab=map"])("для %s берёт общую оболочку и не пишет URL", async path => {
    const sw = worker({});
    expect(await sw.request(path, "navigate")).toBe(1);
    expect(sw.match).toHaveBeenCalledWith("/");
    expect(sw.put).not.toHaveBeenCalled();
  });

  it.each(["/?day=1&code=x", "/?tab=info&token=x", "/?tab=map&lat=33", "/?day=0", "/?tab=admin"])("не обслуживает %s", async path => {
    expect(await worker().request(path, "navigate")).toBe(0);
  });

  it("по уведомлению открывает нужное окно и исключает переход на сторонний сайт", async () => {
    const sw = worker();
    const wrong = vi.fn(), home = vi.fn();
    sw.clients.matchAll.mockResolvedValue([{ url: origin + "/split/add", focus: wrong }, { url: origin + "/", focus: home }]);
    const click = (url: string) => sw.event("notificationclick", { notification: { close: vi.fn(), data: { url } } });
    await click("/");
    await click("https://other.test/");
    expect(home).toHaveBeenCalledTimes(2);
    expect(wrong).not.toHaveBeenCalled();
    await click("/split?all=1");
    expect(sw.clients.openWindow).toHaveBeenCalledWith(origin + "/split?all=1");
  });

  it("при обновлении оставляет предыдущую оболочку и использует её без сети", async () => {
    const sw = worker({});
    await sw.event("activate", {});
    expect(sw.remove).not.toHaveBeenCalled();
    sw.match.mockResolvedValueOnce(undefined);
    sw.fetch.mockRejectedValueOnce(new Error("offline"));
    expect(await sw.request("/?day=4", "navigate")).toBe(1);
    expect(sw.match.mock.calls.slice(-2)).toEqual([["/"], ["/"]]);
    sw.match.mockResolvedValueOnce(undefined);
    sw.fetch.mockRejectedValueOnce(new Error("offline"));
    expect(await sw.request(chunk)).toBe(1);
    expect(sw.match).toHaveBeenCalledTimes(5);
  });

  it("при активации сохраняет сторонние кэши", async () => {
    const sw = worker();
    await sw.event("activate", {});
    expect(sw.remove.mock.calls).toEqual([["triptrek-old"]]);
  });
});
