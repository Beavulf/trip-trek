import { validLocation, type MapLocation } from "./map-location";
import { haversineMeters } from "./poi";
import { timeSortRank } from "./time-of-day";
import type { Place } from "./types";

type Stop = Pick<Place, "lat" | "lng" | "name" | "timeOfDay" | "status">;

// Короткие отрезки оцениваем по прямой. Данных о тротуарах, мостах и расписании транспорта нет.
export function legMeters(from: MapLocation, to: MapLocation): number | null {
  if (!validLocation(from) || !validLocation(to)) return null;
  const meters = haversineMeters(from.lat, from.lng, to.lat, to.lng);
  return Number.isFinite(meters) ? meters : null;
}

export function walkDistance(meters: number) {
  return meters < 1000 ? `${meters} м` : `${(meters / 1000).toFixed(1).replace(".", ",")} км`;
}

// Скорость 4,5 км/ч. На длинных участках безопаснее подсказать про транспорт.
export function walkDuration(meters: number) {
  const minutes = Math.ceil(meters / 75);
  if (!minutes) return "Рядом";
  if (minutes < 60) return `≈ ${minutes} мин пешком`;
  return `≈ ${Math.floor(minutes / 60)} ч${minutes % 60 ? " " + (minutes % 60) + " мин" : ""} пешком`;
}

export function walkStart(stops: Stop[]) {
  const here = stops.findIndex(p => p.status === "current");
  return here >= 0 ? here : Math.max(0, stops.findIndex(p => p.status !== "visited"));
}

// Перестановка двух соседних мест затрагивает лишь вход и выход участка.
// Считаем за один проход, не затрагивая фиксированные посещения и разные слоты.
export function dayWalk(stops: Stop[]) {
  if (stops.length < 2) return null;
  const legs: number[] = [];
  let distance = 0;
  let longest = 0;
  for (let i = 1; i < stops.length; i++) {
    const meters = legMeters(stops[i - 1], stops[i]);
    if (meters == null) return null;
    distance += meters;
    longest = Math.max(longest, meters);
    legs.push(meters);
  }
  let suggestion: { first: string; second: string; saved: number } | null = null;
  for (let i = 0; i + 1 < stops.length; i++) {
    const a = stops[i], b = stops[i + 1];
    if (a.status !== "planned" || b.status !== "planned" || timeSortRank(a.timeOfDay) !== timeSortRank(b.timeOfDay)) continue;
    const enter = i ? legMeters(stops[i - 1], b) : 0;
    const exit = i + 2 < stops.length ? legMeters(a, stops[i + 2]) : 0;
    if (enter == null || exit == null) continue;
    const saved = (legs[i - 1] ?? 0) + (legs[i + 1] ?? 0) - enter - exit;
    if (saved >= 200 && saved > (suggestion?.saved ?? 0)) {
      suggestion = { first: a.name, second: b.name, saved };
    }
  }
  return { distance, longest, suggestion, transport: longest >= 4000, busy: distance >= 10000 || stops.length >= 8 };
}
