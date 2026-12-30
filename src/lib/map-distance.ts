import { legMeters } from "./day-walk";
import { validLocation, type MapLocation } from "./map-location";
import { flatRoutePlaces } from "./route-threads";
import type { Day } from "./types";

export type DistanceDay = Pick<Day, "id" | "dayNumber" | "places">;

/** Берём тот же порядок, что у линий на карте. Ночёвка не создаёт участок между днями. */
export function plannedDistance(days: DistanceDay[]) {
  const perDay = new Map<string, number>();
  let total = 0;
  let incomplete = false;
  for (const day of days) {
    if (day.places.length < 2) continue;
    const stops = flatRoutePlaces([day]);
    let meters = 0;
    for (let i = 1; i < stops.length; i++) {
      const leg = legMeters(stops[i - 1], stops[i]);
      if (leg === null) {
        incomplete = true;
        meters = NaN;
        break;
      }
      meters += leg;
    }
    if (Number.isFinite(meters)) {
      perDay.set(day.id, meters);
      total += meters;
    }
  }
  return { perDay, total: incomplete || !perDay.size ? null : total };
}

export interface WalkFix extends MapLocation {
  accuracy: number;
  time: number;
  speed: number | null;
}

type Step = { anchor: WalkFix | null; meters: number; status: "walking" | "weak" | "fast" };
const step = (anchor: WalkFix | null, status: Step["status"], meters = 0): Step => ({ anchor, status, meters });

/** Координаты нужны на время записи, до следующей принятой точки. В историю попадают только метры. */
export function walkStep(previous: WalkFix | null, fix: WalkFix, now: number): Step {
  if (!validLocation(fix) || !Number.isFinite(fix.accuracy) || fix.accuracy <= 0 || fix.accuracy > 30 ||
      !Number.isFinite(fix.time) || fix.time > now + 5000 || now - fix.time > 30000) return step(previous, "weak");
  if (previous && fix.time <= previous.time) return step(previous, "walking");
  // Не проводим линию через паузу в сигнале, поездку в транспорте или разрыв связи с GPS.
  if (fix.speed !== null && fix.speed > 3.5) return step(null, "fast");
  if (!previous || fix.time - previous.time > 60000) return step(fix, "walking");
  const meters = legMeters(previous, fix);
  if (meters === null) return step(previous, "weak");
  // Не двигать опору при каждом шумном отсчёте. Даже по 1–2 м/с человек в итоге выйдет за порог.
  if (meters < Math.max(8, 0.7 * (previous.accuracy + fix.accuracy))) return step(previous, "walking");
  const seconds = (fix.time - previous.time) / 1000;
  if (meters / seconds > 3.5) return step(previous, "fast");
  return step(fix, "walking", meters);
}

/** Не переносим лишние поля из хранилища при следующей записи. */
export function walkTotals(raw: string | null, days: readonly { id: string }[]) {
  const byDay = new Map<string, number>();
  try {
    const data: unknown = raw && JSON.parse(raw);
    if (data && typeof data === "object" && !Array.isArray(data)) {
      for (const { id } of days) {
        const value = (data as Record<string, unknown>)[id];
        if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) byDay.set(id, value);
      }
    }
  } catch { /* Повреждённая локальная копия не мешает открыть карту. */ }
  return { byDay, total: [...byDay.values()].reduce((sum, meters) => sum + meters, 0) };
}
