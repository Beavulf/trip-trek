import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { finishLaunch, launchFetch } from "@/lib/launch-fetch";
import { launchScript } from "./launch-script";

function visit({ online = true, path = "/", selected = "", tab = "dashboard",
  list = async () => Response.json([{ id: "one" }, { id: "two" }]),
} = {}) {
  const page = {};
  const listeners: Record<string, () => void> = {};
  const fetch = vi.fn(async (url: string, _options: RequestInit) =>
    url === "/api/trips" ? list() : Response.json({ url }));
  vi.stubGlobal("window", page);
  vi.stubGlobal("fetch", fetch);
  const context = {
    window: page,
    navigator: { onLine: online },
    location: { pathname: path },
    localStorage: { getItem: () => JSON.stringify({ state: { currentTripId: selected, activeTab: tab } }) },
    addEventListener: (key: string, fn: () => void) => { listeners[key] = fn; },
    setTimeout: (fn: () => void) => { listeners.timeout = fn; },
    fetch,
  };
  runInNewContext(launchScript, context);
  return { fetch, listeners, startAgain: () => runInNewContext(launchScript, context) };
}

afterEach(() => vi.unstubAllGlobals());

describe("первое открытие поездки", () => {
  it.each([{ online: false }, { path: "/login" }, { path: "/split" }])("пропускает %o", opts => {
    expect(visit(opts).fetch).not.toHaveBeenCalled();
  });

  it.each([["two", "two"], ["", "one"], ["old", "one"]])(
    "берёт доступную поездку при выборе «%s» и отдаёт каждый ответ один раз",
    async (selected, expected) => {
      const { fetch, startAgain } = visit({ selected });
      startAgain();
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(4));
      expect(fetch.mock.calls.map(([url]) => url)).toEqual([
        "/api/auth/custom-session", "/api/trips", "/api/trip?tripId=" + expected, "/api/route?tripId=" + expected,
      ]);
      for (const [url, options] of fetch.mock.calls.slice()) {
        expect(options.cache).toBe("no-store");
        expect((await launchFetch(url)).bodyUsed).toBe(false);
      }
      expect(fetch).toHaveBeenCalledTimes(4);
      await launchFetch("/api/trips");
      expect(fetch).toHaveBeenCalledTimes(5);
    }
  );

  it.each(["rest", "weather", "timeline", "lodging", "map"])("запрашивает маршрут сразу для %s", async tab => {
    const { fetch } = visit({ tab });
    await vi.waitFor(() => expect(fetch.mock.calls.filter(([url]) => url === "/api/route?tripId=one")).toHaveLength(1));
  });

  it("не запрашивает маршрут для сохранённой вкладки чата", async () => {
    const { fetch } = visit({ tab: "board" });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
    expect(fetch.mock.calls.at(-1)?.[0]).toBe("/api/trip?tripId=one");
  });

  it.each(["pagehide", "timeout", "finish"])("отбрасывает запоздалый результат после %s", async key => {
    let resolve!: (value: Response) => void;
    const pending = new Promise<Response>(accept => { resolve = accept; });
    const { listeners, fetch } = visit({ list: () => pending });
    if (key === "finish") finishLaunch();
    else listeners[key]();
    resolve(Response.json([{ id: "old" }]));
    await launchFetch("/api/trips");
    expect(window.__tripLaunch).toBeUndefined();
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(["/api/auth/custom-session", "/api/trips", "/api/trips"]);
  });

  it("не подменяет отказ доступа прежними данными и не разогревает поездку", async () => {
    const { fetch } = visit({ list: async () => new Response(null, { status: 403 }) });
    expect((await launchFetch("/api/trips")).status).toBe(403);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
