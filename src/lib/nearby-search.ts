import { fetchJson } from "./outbound";
import { closestPlaces, nearbyOverpassQuery, nearbyTile, readNearbyBatch, type NearbyBatch, type NearbyQuery } from "./nearby-osm";
import type { NearbyResult } from "./nearby-places";
import { nearbyFromTiles } from "./nearby-tiles";

const FRESH_MS = 5 * 60_000;
const STALE_MS = 60 * 60_000;
const MAX_IN_FLIGHT = 6;
const MAX_ENTRIES = 100;
const MAX_PLACES = 16_000;

type Entry = { tile: NearbyQuery; batch: NearbyBatch; at: number };
type Flight = { controller: AbortController; listeners: number; work: Promise<NearbyBatch | null> };

// Публичные объекты одного района одинаковы для разных клиентов. В памяти только
// округлённый центр запроса и места OSM, расстояние вычисляется заново при выдаче.
const cache = new Map<string, Entry>();
const pending = new Map<string, Flight>();
let retryAfter = 0;

function findCached(tile: NearbyQuery): Entry | undefined {
  const now = Date.now();
  let hit: Entry | undefined;
  for (const [key, entry] of cache) {
    if (now - entry.at > STALE_MS) {
      cache.delete(key);
      continue;
    }
    const prev = entry.tile;
    if (prev.lat !== tile.lat || prev.lng !== tile.lng || prev.radius < tile.radius) continue;
    if (prev.category !== tile.category && prev.category !== "all") continue;
    // Ограниченную выдачу нельзя сужать. Нужная аптека могла не попасть
    // в первую порцию большой области или общего списка.
    if (entry.batch.limited && (prev.radius !== tile.radius || prev.category !== tile.category)) continue;
    if (!hit || hit.at < entry.at) hit = entry;
  }
  return hit;
}

function remember(key: string, entry: Entry) {
  cache.delete(key);
  cache.set(key, entry);
  let count = 0;
  for (const value of cache.values()) count += value.batch.places.length;
  for (const [id, value] of cache) {
    if (cache.size <= MAX_ENTRIES && count <= MAX_PLACES) break;
    count -= value.batch.places.length;
    cache.delete(id);
  }
}

async function download(tile: NearbyQuery, signal: AbortSignal) {
  // Private.coffee — действующий адрес прежнего зеркала Kumi.
  // При перегрузке не занимаем очередь повторными попытками.
  if (Date.now() < retryAfter) return null;
  const data = await fetchJson<unknown>("https://overpass.private.coffee/api/interpreter", {
    method: "POST",
    body: new URLSearchParams({ data: nearbyOverpassQuery(tile) }).toString(),
    headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
    redirect: "error", timeoutMs: 3200, retries: 0, maxBytes: 3 * 1024 * 1024, signal,
  });
  const result = readNearbyBatch(data, tile.category);
  if (!result && !signal.aborted) retryAfter = Date.now() + 15_000;
  return result;
}

function start(tile: NearbyQuery, key: string, useTiles: boolean): Flight {
  const controller = new AbortController();
  const work = download(tile, controller.signal).then(batch => {
    // Общий кэш с гастрогидом — только для Overpass. Резервный OpenFreeMap
    // используется картой с атрибуцией и хранит свой кэш отдельно.
    if (batch && !controller.signal.aborted) remember(key, { tile, batch, at: Date.now() });
    if (!batch && useTiles) return nearbyFromTiles(tile, controller.signal);
    return batch;
  }).finally(() => {
    if (pending.get(key)?.controller === controller) pending.delete(key);
  });
  const flight = { controller, work, listeners: 0 };
  pending.set(key, flight);
  return flight;
}

// Закрытие одной панели не должно отменять ответ, который ещё ждёт другой клиент.
async function join(flight: Flight, signal: AbortSignal) {
  flight.listeners++;
  let cancel!: () => void;
  const cancelled = new Promise<null>(resolve => { cancel = () => resolve(null); });
  signal.addEventListener("abort", cancel, { once: true });
  try {
    return await Promise.race([flight.work, cancelled]);
  } finally {
    signal.removeEventListener("abort", cancel);
    if (--flight.listeners === 0 && signal.aborted) flight.controller.abort();
  }
}

export async function searchNearby(query: NearbyQuery, signal: AbortSignal, map = false): Promise<NearbyResult | null> {
  if (signal.aborted) return null;
  const tile = nearbyTile(query);
  const cached = findCached(tile);
  let batch = cached && Date.now() - cached.at < FRESH_MS ? cached.batch : null;
  if (!batch) {
    const key = [tile.lat, tile.lng, tile.radius, tile.category, map].join("/");
    const flight = pending.get(key);
    if (flight && !flight.controller.signal.aborted) batch = await join(flight, signal);
    else if (pending.size < MAX_IN_FLIGHT) batch = await join(start(tile, key, map && !cached), signal);
  }
  const usable = batch ?? cached?.batch;
  if (!usable || signal.aborted) return null;
  const places = closestPlaces(usable.places, query);
  if (!places.length && usable.limited) return null;
  return {
    places,
    source: usable.vector ? "OpenFreeMap · © OpenMapTiles · OpenStreetMap" : "OpenStreetMap (Overpass)",
    stale: !batch, partial: usable.limited,
  };
}
