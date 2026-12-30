import { afterEach, describe, expect, it, vi } from "vitest";
import { PbfWriter } from "pbf";
import { fetchBytes, fetchJson } from "./outbound";
import { coveringTiles } from "./nearby-tiles";
import type { NearbyQuery } from "./nearby-osm";

const center: NearbyQuery = { lat: 0, lng: 0, radius: 800, category: "all" };
const signal = () => new AbortController().signal;
const ok = () => Response.json({
  elements: [
    { type: "node", id: 1, lat: 0, lon: 0, tags: { amenity: "cafe" } },
    { type: "node", id: 2, lat: 0, lon: 0.003, tags: { amenity: "pharmacy" } },
  ],
});
const busy = () => new Response(null, { status: 504 });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});

describe("Общий кэш ответов OSM", () => {
  it("сужает область, пересчитывает расстояния, использует старый ответ при сбое", async () => {
    const { searchNearby } = await import("./nearby-search");
    const now = vi.spyOn(Date, "now").mockReturnValue(100);
    const fetch = vi.fn(busy).mockImplementationOnce(ok);
    vi.stubGlobal("fetch", fetch);
    const result = await searchNearby(center, signal(), true);
    expect(result?.places.map(p => p.distance)).toEqual([0, 334]);
    const shifted = await searchNearby({ ...center, category: "health", lng: 0.0004 }, signal(), true);
    expect(shifted?.places.map(p => p.distance)).toEqual([289]);
    const narrowed = await searchNearby({ ...center, radius: 300 }, signal(), true);
    expect(narrowed?.places).toHaveLength(1);
    expect(fetch).toHaveBeenCalledTimes(1);
    now.mockReturnValue(6 * 60_000);
    const stale = await searchNearby(center, signal(), true);
    expect(stale).toEqual({ ...result, stale: true });
    expect(fetch).toHaveBeenCalledTimes(2);
    now.mockReturnValue(61 * 60_000);
    expect(await searchNearby(center, signal())).toBeNull();
  });

  it("не сужает усечённый список до категории и не выдаёт сбой за пустой ответ", async () => {
    const { searchNearby } = await import("./nearby-search");
    const row = { type: "node", id: 1, lat: 0, lon: 0, tags: { amenity: "cafe" } };
    const fetch = vi.fn(busy).mockImplementationOnce(() => Response.json({ elements: Array(1200).fill(row) }));
    vi.stubGlobal("fetch", fetch);
    expect((await searchNearby(center, signal()))?.partial).toBe(true);
    expect(await searchNearby({ ...center, category: "health" }, signal())).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("делит запрос между клиентами, отменяет загрузку только после ухода последнего", async () => {
    const { searchNearby } = await import("./nearby-search");
    let upstream!: AbortSignal;
    let finish!: (response: Response) => void;
    const fetch = vi.fn((_url, options: RequestInit) => new Promise<Response>((resolve, reject) => {
      upstream = options.signal!;
      upstream.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
      finish = resolve;
    }));
    vi.stubGlobal("fetch", fetch);
    const a = new AbortController();
    const first = searchNearby(center, a.signal);
    const second = searchNearby(center, signal());
    a.abort();
    expect(await first).toBeNull();
    expect(upstream.aborted).toBe(false);
    finish(ok());
    expect((await second)?.places).toHaveLength(2);
    expect(fetch).toHaveBeenCalledTimes(1);
    const b = new AbortController();
    const third = searchNearby({ ...center, lat: 3 }, b.signal);
    b.abort();
    expect(await third).toBeNull();
    expect(upstream.aborted).toBe(true);
    expect(await searchNearby({ ...center, lat: 4 }, b.signal)).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

// Миниатюрный векторный тайл, точка в левом верхнем углу.
function singlePoi() {
  const tile = new PbfWriter();
  tile.writeMessage(3, (_, layer) => {
    layer.writeVarintField(15, 2);
    layer.writeStringField(1, "poi");
    layer.writeVarintField(5, 4096);
    layer.writeMessage(2, (_, point) => {
      point.writeVarintField(1, 200);
      point.writePackedVarint(2, [0, 0, 1, 1]);
      point.writeVarintField(3, 1);
      point.writePackedVarint(4, [9, 0, 0]);
    }, null);
    layer.writeStringField(3, "name");
    layer.writeStringField(3, "subclass");
    for (const tag of ["Кофейня", "cafe"]) layer.writeMessage(4, (s, v) => v.writeStringField(1, s), tag);
  }, null);
  return new Response(new Uint8Array(tile.finish()));
}

describe("Резервный поиск на карте", () => {
  it("охватывает стык соседних тайлов и переход через 180°", () => {
    expect(coveringTiles(center)).toHaveLength(4);
    expect(coveringTiles({ ...center, lat: 89 })).toEqual([]);
    const across = coveringTiles({ ...center, lng: 180 });
    expect(new Set(across.map(t => t.x))).toEqual(new Set([0, 16383]));
  });

  it("отдаёт упрощённые места с атрибуцией, без придуманных часов и без повторной загрузки", async () => {
    const { searchNearby } = await import("./nearby-search");
    const fetch = vi.fn(async (url: string) => {
      if (url.startsWith("https://overpass.")) return busy();
      if (url.endsWith("/planet")) return Response.json({ tiles: ["https://tiles.openfreemap.org/planet/2026_pt/{z}/{x}/{y}.pbf"] });
      if (url.endsWith("/8191/8191.pbf")) return busy();
      return singlePoi();
    });
    vi.stubGlobal("fetch", fetch);
    const result = await searchNearby(center, signal(), true);
    expect(result?.source).toContain("OpenFreeMap");
    expect(result).toMatchObject({ partial: true, stale: false });
    expect(result?.places).toHaveLength(1);
    expect(result?.places[0]).toMatchObject({ name: "Кофейня", openingHours: null, id: "ofm/cafe/200", distance: 0 });
    expect(fetch).toHaveBeenCalledTimes(6);
    const repeat = await searchNearby({ ...center, category: "food" }, signal(), true);
    expect(repeat).toEqual(result);
    expect(fetch).toHaveBeenCalledTimes(7); // Повторяется только неудавшийся тайл.
    expect(await searchNearby({ ...center, category: "food" }, signal())).toBeNull();
  });

  it("не отдаёт старому клиенту полный кэш OpenFreeMap для той же точки, категории и радиуса", async () => {
    const { searchNearby } = await import("./nearby-search");
    const fetch = vi.fn(async (url: string) => {
      if (url.startsWith("https://overpass.")) return busy();
      if (url.endsWith("/planet")) return Response.json({ tiles: ["https://tiles.openfreemap.org/planet/2026_pt/{z}/{x}/{y}.pbf"] });
      return singlePoi();
    });
    vi.stubGlobal("fetch", fetch);
    const query: NearbyQuery = { ...center, category: "food" };
    const map = await searchNearby(query, signal(), true);
    expect(map?.source).toContain("OpenFreeMap");
    expect(map?.partial).toBe(false);
    expect(map?.places).toHaveLength(1);
    expect(await searchNearby(query, signal(), false)).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(6);
  });

  it("отклоняет чужой хост даже при подмене шаблона в ответе поставщика", async () => {
    const { searchNearby } = await import("./nearby-search");
    const fetch = vi.fn(() => Response.json({ tiles: ["https://example.org/{z}/{x}/{y}.pbf"] })).mockImplementationOnce(busy);
    vi.stubGlobal("fetch", fetch);
    expect(await searchNearby(center, signal(), true)).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("ограничивает радиус выгрузки и параллельность даже в высоких широтах", async () => {
    const { nearbyFromTiles } = await import("./nearby-tiles");
    let active = 0, peak = 0;
    const fetch = vi.fn(async (url: string) => {
      if (url.endsWith("/planet")) return Response.json({ tiles: ["https://tiles.openfreemap.org/planet/2026_pt/{z}/{x}/{y}.pbf"] });
      peak = Math.max(peak, ++active);
      await Promise.resolve();
      active--;
      return singlePoi();
    });
    vi.stubGlobal("fetch", fetch);
    const batch = await nearbyFromTiles({ ...center, lat: 83, radius: 2000 }, signal());
    expect(batch?.limited).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(7);
    expect(peak).toBe(4);
  });

  it("считает распакованные байты, даже если длина ответа не указана", async () => {
    const fetch = vi.fn(() => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"x":'));
        controller.enqueue(new TextEncoder().encode("123}"));
        controller.close();
      },
    })));
    vi.stubGlobal("fetch", fetch);
    expect(await fetchJson("https://example.org", { maxBytes: 8 })).toBeNull();
    expect(await fetchBytes("https://example.org", signal(), 8)).toBeNull();
    expect(await fetchJson("https://example.org", { maxBytes: 9 })).toEqual({ x: 123 });
  });

  it("останавливает зависшее соединение по таймауту, даже если панель ещё открыта", async () => {
    const parent = signal();
    const fetch = vi.fn((_url, options: RequestInit) => new Promise<Response>((_, reject) => {
      options.signal!.addEventListener("abort", () => reject(new Error("timeout")), { once: true });
    }));
    vi.stubGlobal("fetch", fetch);
    expect(await fetchJson("https://example.org", { signal: parent, retries: 0, timeoutMs: 15 })).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(parent.aborted).toBe(false);
  });
});
