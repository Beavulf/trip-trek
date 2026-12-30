import type { NearbyPlace } from "./nearby-places";
import type { AddressMatch, MapLocation } from "./map-location";
import { typedLocation } from "./map-location";

export function mapPlaceCategory(category?: string, group?: string) {
  if (category && ["temple", "viewpoint", "beach", "market", "restaurant", "cafe", "bar", "hotel", "transport", "park"].includes(category)) return category;
  if (group === "food") return category === "pub" ? "bar" : "restaurant";
  if (group === "shopping") return "market";
  if (group === "transport" || group === "park") return group;
  return "sight";
}

// Существующий формат идеи — текст и https-ссылка. Координаты сохраняем прямо
// в ссылке на OSM, чтобы при переносе в день не выбирать точку второй раз.
export function ideaMapLink(point: MapLocation & { url?: string }) {
  const url = new URL("https://www.openstreetmap.org/");
  if (point.url) {
    try {
      const path = new URL(point.url).pathname;
      if (/^\/(?:node|way|relation)\/\d+$/.test(path)) url.pathname = path;
    } catch { /* Для произвольной точки достаточно координат. */ }
  }
  url.searchParams.set("mlat", point.lat.toFixed(6));
  url.searchParams.set("mlon", point.lng.toFixed(6));
  return url.href;
}

export function readIdeaMapLink(raw: string | null, address?: string | null): AddressMatch | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.origin !== "https://www.openstreetmap.org") return null;
    const point = typedLocation([url.searchParams.get("mlat"), url.searchParams.get("mlon")].join(","));
    return point ? { ...point, address: address || "" } : null;
  } catch { return null; }
}

// Нужен голос другого участника за эту же ссылку. Просто сохранённая идея
// и собственный голос не должны превращаться в рекомендацию от друзей.
export function mapFriendVotes(
  places: Pick<NearbyPlace, "id" | "lat" | "lng" | "entrance" | "sourceUrl">[],
  ideas: {url: string | null; votes: number; voted: boolean}[] = []
): ReadonlyMap<string, number> {
  const links = new Map(ideas.map(i => [i.url, i.votes - Number(i.voted)]));
  const result = new Map<string, number>();
  if (links.size) for (const p of places) {
    const url = ideaMapLink({ ...(p.entrance ?? p), url: p.sourceUrl });
    const friends = links.get(url);
    if (friends && friends > 0) result.set(p.id, friends);
  }
  return result;
}

// Номера соответствуют полному списку. Первыми оставляем выбранную метку
// и ближайшие места. При приближении открываются остальные точки.
export function spacedPins(points: { x: number; y: number }[], selected = -1) {
  const keep: number[] = [];
  if (points[selected]) keep.push(selected);
  for (let i = 0; i < points.length; i++) {
    if (i === selected) continue;
    const p = points[i];
    if (keep.every(j => (points[j].x - p.x) ** 2 + (points[j].y - p.y) ** 2 >= (j === selected ? 38 : 34) ** 2)) {
      keep.push(i);
    }
  }
  return keep;
}

export function visibleMapFrame(width: number, height: number, panelWidth: number, panelHeight: number) {
  const side = panelWidth > 0 ? panelWidth < width * 0.8 : width >= 768;
  const left = side ? Math.min(width - 180, panelWidth + 32) : 14;
  const right = Math.max(left + 100, width - (side ? 76 : 16));
  const top = side ? 54 : 62;
  const bottom = Math.max(top + 50, height - (side ? 32 : panelHeight + 14));
  return { x: (left + right) / 2, y: (top + bottom) / 2, w: right - left, h: bottom - top };
}
