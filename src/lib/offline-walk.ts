import { isWalkingRoute, MAX_WALK_POINTS, MAX_WALK_STEPS, type WalkingRoute } from "./walking-route";
import type { MapLocation } from "./map-location";
import { validLocation } from "./map-location";

export type DayWalk = { dayNumber: number; points: MapLocation[]; route: WalkingRoute };
type Day = { dayNumber: number; date: string; places: {lat: number | null; lng: number | null}[] };
type Step = { instruction: string; meters: number; legIndex: number };
export type OfflineWalk = {
  dayNumber: number;
  key: string;
  saved: string;
  meters: number;
  seconds: number;
  line: string;
  pins: [number, number][];
  steps: Step[];
  image?: string;
};

const MAX_IMAGE = 240_000;
const MAX_WALKS = 1_500_000;
const MAX_PATH = 160_000;

// Если сегодня нет схемы, первое открытие карты без сети всё равно
// показывает сохранённый путь. В справке приоритет остаётся за датой.
export function savedMapDay(
  days: Pick<Day, "dayNumber" | "date">[],
  walks: Pick<OfflineWalk, "dayNumber">[] | undefined,
  today: string,
  selected?: number | null,
) {
  if (!walks?.length || walks.some(w => w.dayNumber === selected)) return selected;
  const current = days.find(d => d.date.startsWith(today));
  return walks.find(w => w.dayNumber === current?.dayNumber)?.dayNumber ?? walks[0].dayNumber;
}

function key(day: Day) {
  return JSON.stringify([day.date, ...day.places.map(p => [p.lat, p.lng])]);
}

// В копию попадают только места плана в заданном порядке. Маршрут от GPS,
// найденного кафе или другого дня сюда добавлять нельзя.
export function matchWalk(days: Day[], walk: DayWalk) {
  const d = days.find(day => day.dayNumber === walk.dayNumber);
  return d && d.places.length >= 2 && d.places.length <= MAX_WALK_POINTS && d.places.length === walk.points.length &&
    d.places.every((p, i) => {
      const q = walk.points[i];
      return q && validLocation(q) && (q.lat !== 0 || q.lng !== 0) && p.lat === q.lat && p.lng === q.lng;
    }) ? d : null;
}

function imageData(raw: unknown) {
  return typeof raw === "string" && raw.length <= MAX_IMAGE &&
    /^data:image\/(?:webp|png);base64,[a-zA-Z0-9+/]+={0,2}$/.test(raw) ? raw : undefined;
}

function metric(raw: unknown) {
  return typeof raw === "number" && raw >= 0 && raw < 1_000_000;
}

// Схема остаётся доступной, даже если сеть пропадёт при загрузке улиц.
// Проецируем в локальные пиксели и не сохраняем координаты поворотов.
function diagram(points: MapLocation[], route: WalkingRoute) {
  const origin = points[0];
  const k = Math.cos(origin.lat * Math.PI / 180);
  function project(p: MapLocation): [number, number] {
    return [((p.lng - origin.lng + 540) % 360 - 180) * k, origin.lat - p.lat];
  }
  let east = -Infinity, west = Infinity, north = Infinity, south = -Infinity;
  for (const point of [...points, ...route.path]) {
    const [x,y] = project(point);
    west = Math.min(west, x); east = Math.max(east, x);
    north = Math.min(north, y); south = Math.max(south, y);
  }
  const scale = Math.min(832 / Math.max(1e-8, east - west), 512 / Math.max(1e-8, south - north));
  function pixel(p: MapLocation): [number, number] {
    const [x, y] = project(p);
    return [Math.round(480 + (x - (east + west) / 2) * scale), Math.round(320 + (y - (north + south) / 2) * scale)];
  }
  const line: string[] = [];
  for (const p of route.path) {
    const xy = pixel(p).join(",");
    if (xy !== line.at(-1)) line.push(xy);
  }
  return { line: line.join(" "), pins: points.map(pixel) };
}

function steps(items: unknown, stops: number): Step[] {
  if (!Array.isArray(items) || items.length > MAX_WALK_STEPS) return [];
  const result: Step[] = [];
  for (const s of items) {
    if (!s || !metric(s.meters) || !Number.isInteger(s.legIndex) || s.legIndex < 0 ||
        s.legIndex >= stops - 1 || typeof s.instruction !== "string" || s.instruction.length > 700) return [];
    result.push({ instruction: s.instruction, meters: Math.round(s.meters), legIndex: s.legIndex });
  }
  return result;
}

export function projectWalk(day: Day, walk: DayWalk, saved: string, image: string | null): OfflineWalk {
  const { points, route } = walk;
  if (!matchWalk([day], walk) || !isWalkingRoute(route) || route.legs.length !== points.length - 1) {
    throw new Error("Проверьте путь и постройте его заново.");
  }
  const { line, pins } = diagram(points, route);
  if (line.length > MAX_PATH) throw new Error("Путь слишком длинный для сохранения.");
  return {
    dayNumber: day.dayNumber, key: key(day), saved, meters: Math.round(route.meters), seconds: Math.round(route.seconds),
    line, pins, steps: steps(route.steps, points.length), image: imageData(image),
  };
}

// При повреждении отдельной схемы адреса, жильё и остальные дни должны
// остаться читаемыми. Поля заново отбираются по разрешённому списку.
export function readWalks(items: unknown, days: Day[]): OfflineWalk[] {
  if (!Array.isArray(items)) return [];
  const result: OfflineWalk[] = [];
  for (const w of items.slice(0, days.length)) {
    const d = days.find(day => day.dayNumber === w?.dayNumber);
    if (!d || w.key !== key(d) || !metric(w.meters) || !metric(w.seconds) ||
        typeof w.saved !== "string" || !Number.isFinite(Date.parse(w.saved)) ||
        typeof w.line !== "string" || w.line.length > MAX_PATH || !/^[0-9, ]+$/.test(w.line) ||
        !Array.isArray(w.pins) || w.pins.length !== d.places.length || w.pins.length > MAX_WALK_POINTS ||
        !w.pins.every((pin: unknown) => Array.isArray(pin) && pin.length === 2 &&
          pin.every((n: unknown) => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 960))) continue;
    result.push({
      key: w.key, dayNumber: d.dayNumber, saved: w.saved, line: w.line, pins: w.pins,
      meters: w.meters, seconds: w.seconds, steps: steps(w.steps, d.places.length), image: imageData(w.image),
    });
  }
  return result;
}

export function updateWalks(previous: OfflineWalk[], days: Day[], walk?: OfflineWalk): OfflineWalk[] {
  const result = readWalks(previous, days).filter(item => item.dayNumber !== walk?.dayNumber);
  if (walk) result.unshift(walk);
  if (JSON.stringify(result).length > MAX_WALKS) {
    throw new Error("Недостаточно места для всех схем. Предыдущая копия сохранена.");
  }
  return result;
}
