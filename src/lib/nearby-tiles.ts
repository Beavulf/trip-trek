import { VectorTile } from "@mapbox/vector-tile";
import { PbfReader } from "pbf";
import { vectorPlace, type Candidate, type NearbyBatch, type NearbyQuery } from "./nearby-osm";
import { fetchBytes, fetchJson } from "./outbound";
import { haversineMeters } from "./poi";

// Резервный поиск при перегрузке Overpass. Только слой poi вокруг выбранной
// точки. Не отправляем OpenFreeMap ни координаты, ни данные пользователя.
const META = "https://tiles.openfreemap.org/planet";
const TEMPLATE = /^https:\/\/tiles\.openfreemap\.org\/planet\/[\w-]+\/\{z\}\/\{x\}\/\{y\}\.pbf$/;
const ZOOM = 14;
const N = 2 ** ZOOM;
const MAX_TILES = 6;
const MAX_PARALLEL = 4;
const MAX_BYTES = 1280 * 1024;
const TTL_MS = 60 * 60_000;

type Tile = { x: number; y: number };
let template: { url: string; at: number } | undefined;
const cache = new Map<string, { at: number; places: Candidate[] }>();
const loading = new Map<string, Promise<Candidate[] | null>>();

const degrees = Math.PI / 180;
const latitude = (y: number) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / N))) / degrees;
const longitude = (x: number) => x / N * 360 - 180;
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

export function coveringTiles(q: NearbyQuery) {
  const tiles: (Tile & { distance: number })[] = [];
  if (Math.abs(q.lat) > 85) return tiles;
  const cx = Math.floor((q.lng + 180) * N / 360);
  const cy = Math.floor((1 - Math.asinh(Math.tan(q.lat * degrees)) / Math.PI) * N / 2);
  // За этим квадратом в любом случае останутся только более дальние
  // кандидаты. В высоких широтах не перебираем сотни мелких тайлов.
  for (let x = cx - 3; x <= cx + 3; x++) {
    for (let y = Math.max(0, cy - 3); y <= Math.min(N - 1, cy + 3); y++) {
      const lat = clamp(q.lat, latitude(y + 1), latitude(y));
      const lng = clamp(q.lng, longitude(x), longitude(x + 1));
      const distance = haversineMeters(q.lat, q.lng, lat, lng);
      if (distance <= q.radius + 80) tiles.push({ x: (x + N) % N, y, distance });
    }
  }
  return tiles.sort((a, b) => a.distance - b.distance || a.x - b.x || a.y - b.y);
}

async function currentTemplate(signal: AbortSignal) {
  if (template && Date.now() - template.at < TTL_MS) return template.url;
  const data = await fetchJson<{ tiles?: unknown[] }>(META, {
    signal, retries: 0, timeoutMs: 1200, redirect: "error", maxBytes: 96 * 1024,
  });
  const url = data?.tiles?.[0];
  if (typeof url !== "string" || !TEMPLATE.test(url)) return null;
  template = { url, at: Date.now() };
  return url;
}

function remember(url: string, places: Candidate[]) {
  cache.delete(url);
  cache.set(url, { at: Date.now(), places });
  let count = 0;
  for (const entry of cache.values()) count += entry.places.length;
  for (const [key, entry] of cache) {
    if (count <= 16_000 && cache.size <= 64) break;
    count -= entry.places.length;
    cache.delete(key);
  }
}

async function download(url: string, tile: Tile, signal: AbortSignal) {
  const bytes = await fetchBytes(url, signal, MAX_BYTES);
  if (!bytes?.length || signal.aborted) return null;
  try {
    const layer = new VectorTile(new PbfReader(bytes)).layers.poi;
    const places: Candidate[] = [];
    if (layer && layer.length > 16_000) return null;
    for (let i = 0; layer && i < layer.length; i++) {
      const feature = layer.feature(i);
      if (feature.type !== 1) continue;
      const { geometry } = feature.toGeoJSON(tile.x, tile.y, ZOOM);
      if (geometry.type !== "Point") continue;
      const [lng, lat] = geometry.coordinates;
      const place = vectorPlace(feature.properties, feature.id, lat, lng);
      if (place) places.push(place);
    }
    remember(url, places);
    return places;
  } catch {
    return null;
  }
}

async function readTile(base: string, tile: Tile, signal: AbortSignal): Promise<Candidate[] | null> {
  const url = base.replace("{z}", String(ZOOM)).replace("{x}", String(tile.x)).replace("{y}", String(tile.y));
  while (!signal.aborted) {
    const hit = cache.get(url);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.places;
    const task = loading.get(url);
    if (task || loading.size >= MAX_PARALLEL) {
      // Для пересекающихся областей повторно используем готовый кэш. Если
      // первый клиент ушёл до ответа, другой запрос может получить тайл сам.
      if (task) {
        const result = await task;
        if (result) return result;
      } else {
        await Promise.race(loading.values());
      }
      continue;
    }
    const work = download(url, tile, signal).finally(() => loading.delete(url));
    loading.set(url, work);
    return work;
  }
  return null;
}

export async function nearbyFromTiles(q: NearbyQuery, parent: AbortSignal): Promise<NearbyBatch | null> {
  const tiles = coveringTiles(q);
  if (!tiles.length || parent.aborted) return null;
  const signal = AbortSignal.any([parent, AbortSignal.timeout(2400)]);
  const base = await currentTemplate(signal);
  if (!base) return null;
  const results = await Promise.all(tiles.slice(0, MAX_TILES).map(tile => readTile(base, tile, signal)));
  if (parent.aborted || results.every(result => !result)) return null;
  return {
    places: results.flatMap(result => result ?? []),
    limited: results.some(result => !result) || tiles.length > MAX_TILES,
    vector: true,
  };
}
