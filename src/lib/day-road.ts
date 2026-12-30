import { legMeters } from "./day-walk";
import { validLocation, type MapLocation } from "./map-location";
import { isWalkingRoute, MAX_WALK_POINTS, type WalkingRoute } from "./walking-route";

type RoadPart = { start: number; points: MapLocation[] };
export type DayRoadLeg = { path: MapLocation[]; meters: number; seconds: number };

const MAX_METERS = 100_000;
const coords = ({ lat, lng }: MapLocation): MapLocation => ({ lat, lng });

// legMeters округляет до целого метра. Для отсечения соседних мест ближе
// двух метров и суммы по исходным точкам нужна длина до округления.
function exactMeters(a: MapLocation, b: MapLocation) {
  const rad = Math.PI / 180;
  const h = Math.sin((b.lat - a.lat) * rad / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((b.lng - a.lng) * rad / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

// walkingPoints на сервере считает расстояния после округления. На границе
// 100 км проверяем обе суммы, но исходные координаты для ключа кэша сохраняем.
const rounded = ({ lat, lng }: MapLocation): MapLocation => ({
  lat: Number(lat.toFixed(5)), lng: Number(lng.toFixed(5)),
});

export function dayRoadParts(points: MapLocation[]): RoadPart[] {
  const result: RoadPart[] = [];
  let part: RoadPart | undefined;
  let meters = 0, serverMeters = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const distance = a && b && validLocation(a) && validLocation(b) ? exactMeters(a, b) : null;
    const sent = distance === null ? null : legMeters(rounded(a), rounded(b));
    if (distance === null || distance < 2 || distance > MAX_METERS ||
        sent === null || sent === 0 || sent > MAX_METERS) {
      part = undefined;
      continue;
    }
    // Берём самый длинный допустимый префикс. Укоротив его, нельзя
    // продлить следующую часть: все длины положительны, порядок фиксирован.
    if (!part || part.points.length === MAX_WALK_POINTS ||
        meters + distance > MAX_METERS || serverMeters + sent > MAX_METERS) {
      part = { start: i - 1, points: [coords(a)] };
      result.push(part);
      meters = serverMeters = 0;
    }
    part.points.push(coords(b));
    meters += distance;
    serverMeters += sent;
  }
  return result;
}

export function roadSegments(points: MapLocation[], parts: { start: number; route: WalkingRoute }[]): (DayRoadLeg | null)[] {
  const result = Array<DayRoadLeg | null>(Math.max(0, points.length - 1)).fill(null);
  for (const part of parts) {
    if (!part || !Number.isSafeInteger(part.start) || part.start < 0 || !isWalkingRoute(part.route)) continue;
    const { start, route } = part;
    const end = start + route.legs.length;
    if (end >= points.length) continue;
    const stops = points.slice(start, end + 1);
    // Не даём запоздалому ответу перекрыть разрыв или попасть на другой
    // день. Valhalla может привязать место к улице в пределах 50 м.
    if (dayRoadParts(stops)[0]?.points.length !== stops.length ||
        stops.some((stop, i) => {
          const index = i === 0 ? 0 : route.legs[i - 1].endIndex;
          return (legMeters(rounded(stop), route.path[index]) ?? Infinity) > 50;
        })) continue;
    if (route.legs.some((_, i) => result[start + i] !== null)) continue;
    route.legs.forEach(({ startIndex, endIndex, meters, seconds }, i) => {
      result[start + i] = { path: route.path.slice(startIndex, endIndex + 1), meters, seconds };
    });
  }
  return result;
}
