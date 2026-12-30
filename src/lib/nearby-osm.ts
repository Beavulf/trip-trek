import { checkPublicHostname } from "./net-guard";
import { haversineMeters, normalizePoiName } from "./poi";
import type { NearbyCategory, NearbyPlace } from "./nearby-places";

type Group = Exclude<NearbyCategory, "all">;
type Category = NearbyCategory | "cafe" | "restaurant" | "bar";
export interface NearbyQuery { lat: number; lng: number; radius: number; category: Category }

// Единственный словарь для фильтров Overpass и подписей карточек.
// Сырые значения из URL в запрос к базе OSM не попадают.
type Entry = readonly [key: string, value: string, label: string, emoji: string];
const groups: Record<Group, Entry[]> = {
  food: [
    ["amenity", "cafe", "Кафе", "☕"],
    ["amenity", "restaurant", "Ресторан", "🍽️"],
    ["amenity", "fast_food", "Быстрая еда", "🍔"],
    ["amenity", "bar", "Бар", "🍸"],
    ["amenity", "pub", "Паб", "🍺"],
  ],
  sight: [
    ["tourism", "museum", "Музей", "🏛️"],
    ["tourism", "gallery", "Галерея", "🖼️"],
    ["tourism", "viewpoint", "Смотровая площадка", "🔭"],
    ["tourism", "attraction", "Достопримечательность", "📸"],
    ["historic", "monument", "Памятник", "🗿"],
    ["historic", "memorial", "Мемориал", "🗿"],
    ["historic", "castle", "Замок", "🏰"],
    ["historic", "archaeological_site", "Археологический памятник", "🏺"],
  ],
  park: [
    ["leisure", "park", "Парк", "🌳"],
    ["leisure", "garden", "Сад", "🌷"],
    ["leisure", "nature_reserve", "Заповедник", "🌲"],
    ["leisure", "playground", "Детская площадка", "🛝"],
    ["natural", "beach", "Пляж", "🏖️"],
  ],
  shopping: [
    ["shop", "mall", "Торговый центр", "🛍️"],
    ["shop", "department_store", "Универмаг", "🛍️"],
    ["shop", "supermarket", "Супермаркет", "🛒"],
    ["shop", "convenience", "Магазин", "🏪"],
    ["shop", "gift", "Сувениры", "🎁"],
    ["shop", "bakery", "Пекарня", "🥐"],
    ["amenity", "marketplace", "Рынок", "🧺"],
  ],
  transport: [
    ["railway", "subway_entrance", "Вход в метро", "🚇"],
    ["railway", "station", "Станция", "🚉"],
    ["railway", "halt", "Железнодорожная остановка", "🚆"],
    ["railway", "tram_stop", "Остановка трамвая", "🚋"],
    ["highway", "bus_stop", "Остановка автобуса", "🚏"],
    ["amenity", "bus_station", "Автостанция", "🚌"],
    ["amenity", "taxi", "Такси", "🚕"],
    ["amenity", "ferry_terminal", "Паромная переправа", "⛴️"],
    ["public_transport", "station", "Станция", "🚉"],
  ],
  useful: [
    ["amenity", "toilets", "Туалет", "🚻"],
    ["amenity", "drinking_water", "Питьевая вода", "🚰"],
    ["amenity", "atm", "Банкомат", "🏧"],
    ["amenity", "bureau_de_change", "Обмен валюты", "💱"],
    ["tourism", "information", "Туристическая информация", "ℹ️"],
  ],
  health: [
    ["amenity", "pharmacy", "Аптека", "💊"],
    ["amenity", "hospital", "Больница", "🏥"],
    ["amenity", "clinic", "Клиника", "🏥"],
    ["healthcare", "pharmacy", "Аптека", "💊"],
    ["healthcare", "hospital", "Больница", "🏥"],
    ["healthcare", "clinic", "Клиника", "🏥"],
  ],
};

const labels = (Object.keys(groups) as Group[]).flatMap(group =>
  groups[group].map(([key, value, label, emoji]) => ({ key, value, label, emoji, group })));

function requested(category: Category, group: Group, value: string) {
  if (category === "all" || group === category) return true;
  if (category === "restaurant") return value === "restaurant" || value === "fast_food";
  if (category === "bar") return value === "bar" || value === "pub";
  return category === "cafe" && value === "cafe";
}

export function nearbyParams(params: URLSearchParams): NearbyQuery | null {
  const scope = params.get("scope");
  if (scope !== null && scope !== "map") return null;
  const map = scope === "map";
  const raw = params.get("category") || "all";
  // В гастрогиде «Все» по-прежнему означает все заведения.
  if (map ? raw !== "all" && !Object.hasOwn(groups, raw) : !["cafe", "bar", "restaurant", "all"].includes(raw)) return null;
  const lat = params.get("lat")?.trim();
  const lng = params.get("lng")?.trim();
  const radius = params.get("radius") ?? (map ? "800" : "1500");
  if (!lat || !lng || !Number.isFinite(+lat) || !Number.isFinite(+lng) ||
    Math.abs(+lat) > 90 || Math.abs(+lng) > 180 || !/^\d{1,5}$/.test(radius)) return null;
  return {
    lat: +lat, lng: +lng,
    radius: Math.min(map ? 2000 : 5000, Math.max(100, +radius)),
    category: !map && raw === "all" ? "food" : raw as Category,
  };
}

export function nearbyTile(q: NearbyQuery): NearbyQuery {
  // У внешнего источника нет ни точных GPS-координат, ни id пользователя или поездки.
  return { ...q, lat: Number(q.lat.toFixed(3)), lng: Number(q.lng.toFixed(3)) };
}

// У узлов, зданий и составных объектов отдельные квоты. Иначе в центре
// города узлы целиком забивают выдачу и в ней нет ни одного здания.
const caps = { node: 1200, way: 800, relation: 160, entrances: 320 };

export function nearbyOverpassQuery(tile: NearbyQuery) {
  const tags = new Map<string, Set<string>>();
  for (const { key, value, group } of labels) {
    if (!requested(tile.category, group, value)) continue;
    if (!tags.has(key)) tags.set(key, new Set());
    tags.get(key)!.add(value);
  }
  // Максимум 79 м от округления точки. В обычных широтах выбираем по
  // прямоугольнику, точный круг отсекаем после ответа уже на нашем сервере.
  const pad = tile.radius + 80;
  const dy = pad / 110_000;
  const dx = dy / Math.cos((Math.abs(tile.lat) + dy) * Math.PI / 180);
  const box = Math.abs(tile.lat) + dy < 85 && Math.abs(tile.lng) + dx < 180;
  // Ограничиваем только поиск мест. Глобальный bbox скрыл бы второй главный
  // вход на дальней стороне здания, если граница поиска пересекает контур.
  const region = box
    ? `(${[tile.lat - dy, tile.lng - dx, tile.lat + dy, tile.lng + dx].map(v => v.toFixed(6)).join(",")})`
    : `(around:${pad},${tile.lat},${tile.lng})`;
  const filters = [...tags].map(([key, values]) =>
    `nwr["${key}"~"^(${[...values].join("|")})$"]${region};`
  ).join("");
  // Только узлы входов и id узлов связанных с ними контуров, без геометрии
  // всего района. Счётчик отделяет их от обычных мест и выявляет обрезку.
  const entrances = tile.radius > 2000 ? "" :
    'node(w.places)["entrance"="main"]->.doors;.doors out count;' +
    `.doors out body qt ${caps.entrances};way.places(bn.doors);out skel qt ${caps.entrances};`;
  return `[out:json][timeout:5];(${filters})->.places;` +
    `node.places;out body qt ${caps.node};` +
    `way.places;out tags center qt ${caps.way};` +
    `rel.places;out tags center qt ${caps.relation};` + entrances;
}

function clean(value: unknown, limit = 160) {
  return typeof value === "string" ? value.replace(/[\u202a-\u202e\u2066-\u2069]/g, "").trim().replace(/\s+/g, " ").slice(0, limit) : "";
}

function website(raw: unknown) {
  if (typeof raw !== "string" || raw.length > 512 || !/^https:\/\//i.test(raw)) return null;
  try {
    const url = new URL(raw);
    if (url.username || url.password || url.port || !checkPublicHostname(url.hostname).ok) return null;
    return url.href;
  } catch {
    return null;
  }
}

export type Candidate = Omit<NearbyPlace, "distance">;
export type NearbyBatch = { places: Candidate[]; limited: boolean; vector?: boolean };

function names(tags: Record<string, unknown>, fallback: string) {
  const local = clean(tags.name) || clean(tags.loc_name);
  const name = clean(tags["name:ru"]) || local || clean(tags["name:en"]) || clean(tags.brand) || fallback;
  return { name, localName: local && local !== name ? local : null };
}

const byValue = new Map(labels.map(def => [def.value, def]));

// Слой poi использует OpenMapTiles subclass. Его id нельзя принять за id узла OSM.
export function vectorPlace(tags: Record<string, unknown>, featureId: number | undefined, lat: number, lng: number): Candidate | null {
  const value = tags.subclass === "subway" ? "station" : tags.subclass;
  const def = typeof value === "string" && byValue.get(value);
  if (!def || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  const coords = lat.toFixed(6) + "/" + lng.toFixed(6);
  const id = "ofm/" + def.value + "/" + (Number.isSafeInteger(featureId) ? featureId : coords);
  return {
    id, group: def.group, category: def.value, label: def.label, emoji: def.emoji,
    ...names(tags, def.label), lat, lng, address: null, cuisine: null, openingHours: null, website: null,
    sourceUrl: "https://www.openstreetmap.org/?mlat=" + lat + "&mlon=" + lng + "#map=19/" + coords,
  };
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && !!value && !Array.isArray(value);
}

function coordinates(point: unknown) {
  if (!object(point)) return null;
  const { lat, lon: lng } = point;
  if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng) ||
      Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

function mainEntrances(rows: unknown[]) {
  const result = new Map<number, NonNullable<NearbyPlace["entrance"]>>();
  const count = rows[0];
  if (!object(count) || !object(count.tags)) return result;
  const expected = Number(count.tags.nodes);
  if (!Number.isSafeInteger(expected) || expected < 1 || expected > caps.entrances ||
      rows.length > expected + caps.entrances) return result;
  const doors = new Map<number, ReturnType<typeof coordinates>>();
  const outlines = new Map<number, number[]>();
  const uses = new Map<number, number>();
  for (const row of rows.slice(1)) {
    if (!object(row) || typeof row.id !== "number" || !Number.isSafeInteger(row.id) || row.id < 1) return result;
    if (row.type === "node" && object(row.tags) && row.tags.entrance === "main") {
      const tags = row.tags;
      const allowed = (!tags.access || ["yes", "permissive", "customers", "designated"].includes(String(tags.access))) &&
        tags.foot !== "no" && tags.locked !== "yes" && tags.disused !== "yes";
      // Учитываем в числе входов и закрытые: два разных main уже неоднозначны.
      if (doors.has(row.id)) return result;
      doors.set(row.id, allowed ? coordinates(row) : null);
    } else if (row.type === "way" && Array.isArray(row.nodes)) {
      if (outlines.has(row.id) || !row.nodes.every(n => Number.isSafeInteger(n) && n > 0)) return result;
      outlines.set(row.id, row.nodes);
    } else return result;
  }
  if (doors.size !== expected) return result;
  const matches = new Map<number, number>();
  for (const [way, nodes] of outlines) {
    const distinct = new Set(nodes);
    const ids = [...distinct].filter(id => doors.has(id));
    for (const id of ids) uses.set(id, (uses.get(id) ?? 0) + 1);
    if (distinct.size >= 3 && nodes[0] === nodes.at(-1) && ids.length === 1) matches.set(way, ids[0]);
  }
  for (const [way, id] of matches) {
    const door = doors.get(id);
    if (door && uses.get(id) === 1) result.set(way, door);
  }
  return result;
}

export function readNearbyBatch(data: unknown, category: Category): NearbyBatch | null {
  if (!object(data) || !Array.isArray(data.elements) || data.remark) return null;
  const split = data.elements.findIndex(row => object(row) && row.type === "count");
  const entrances = mainEntrances(split < 0 ? [] : data.elements.slice(split));
  const counts = { node: 0, way: 0, relation: 0 };
  const places: Candidate[] = [];
  const seen = new Set<string>();
  for (const item of split < 0 ? data.elements : data.elements.slice(0, split)) {
    if (!object(item) || !object(item.tags)) continue;
    const type = item.type;
    if (type !== "node" && type !== "way" && type !== "relation") continue;
    if (++counts[type] > caps[type]) continue;
    if (typeof item.id !== "number" || !Number.isSafeInteger(item.id) || item.id < 1) continue;
    const id = `${type}/${item.id}`;
    if (seen.has(id)) continue;
    const point = coordinates(type === "node" ? item : item.center);
    if (!point) continue;
    const t = item.tags;
    if (t.access === "private" || t.access === "no" || t.disused === "yes" || t.abandoned === "yes") continue;
    const def = labels.find(d => t[d.key] === d.value && requested(category, d.group, d.value));
    if (!def) continue;
    if (def.value === "information" && t.information && t.information !== "office") continue;
    const street = clean(t["addr:street"]) || clean(t["addr:place"]);
    const number = clean(t["addr:housenumber"], 24);
    const address = clean(t["addr:full"], 280) || [
      [street, number].filter(Boolean).join(" "), clean(t["addr:suburb"]), clean(t["addr:city"]),
    ].filter(Boolean).join(", ").slice(0, 280);
    const entrance = type === "way" && t.area !== "no" ? entrances.get(item.id) : undefined;
    seen.add(id);
    places.push({
      id, group: def.group, category: def.value, label: def.label, emoji: def.emoji,
      ...names(t, def.label),
      ...point, ...(entrance ? { entrance } : {}), address: address || null,
      cuisine: clean(t.cuisine, 100) || null,
      openingHours: clean(t.opening_hours, 320) || null,
      website: website(t.website) ?? website(t["contact:website"]),
      sourceUrl: "https://www.openstreetmap.org/" + id,
    });
  }
  return {
    places,
    limited: counts.node >= caps.node || counts.way >= caps.way || counts.relation >= caps.relation,
  };
}

export function closestPlaces(candidates: Candidate[], query: NearbyQuery): NearbyPlace[] {
  const ranked: NearbyPlace[] = [];
  for (const place of candidates) {
    if (!requested(query.category, place.group, place.category)) continue;
    const distance = haversineMeters(query.lat, query.lng, place.lat, place.lng);
    if (distance <= query.radius) ranked.push({ ...place, distance });
  }
  ranked.sort((a, b) => a.distance - b.distance ||
    Number(!!b.localName) - Number(!!a.localName) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const result: NearbyPlace[] = [];
  const ids = new Set<string>();
  const monuments = new Set<string>();
  const byName = new Map<string, NearbyPlace[]>();
  for (const place of ranked) {
    if (ids.has(place.id)) continue;
    ids.add(place.id);
    // У одного памятника встречаются две точки с разными именами (статуя и
    // колонна). В одном пикселе оставляем вариант с переводом и местным именем.
    if (place.category === "monument" || place.category === "memorial") {
      const location = place.category + "/" + place.lat.toFixed(6) + "/" + place.lng.toFixed(6);
      if (monuments.has(location)) continue;
      monuments.add(location);
    }
    // Безымянные остановки и банкоматы на разных сторонах улицы не объединяем.
    const key = place.group + ":" + normalizePoiName(place.name);
    const sameName = byName.get(key) ?? [];
    const threshold = place.name === place.label || place.group === "transport" ? 3 : 25;
    if (sameName.some(p => haversineMeters(p.lat, p.lng, place.lat, place.lng) <= threshold)) continue;
    sameName.push(place);
    byName.set(key, sameName);
    result.push(place);
    if (result.length === 30) break;
  }
  return result;
}
