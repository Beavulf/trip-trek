import type { Day, Place } from "./types";
import { validLocation, type MapLocation } from "./map-location";
import { flatRoutePlaces } from "./route-threads";
import { legMeters } from "./day-walk";
import { MAX_WALK_POINTS } from "./walking-route";

export interface WalkStop extends MapLocation { name: string; address?: string | null }
export type RoadPlan = {
  destination: WalkStop;
  origin?: WalkStop;
  day?: Day;
  allDay?: boolean;
  nearby?: boolean;
};
export type PathRequest = { stops: WalkStop[]; gps: boolean; round: boolean; dayNumber?: number };
export const TIME_LIMITS = [15, 30, 45, 60] as const;

export function timeBalance(legs: {seconds: number}[], budget: number, visit: number, buffer: number) {
  // Считаем оба направления независимо и округляем общий итог только один раз.
  if (!legs.length || legs.some(l => !Number.isFinite(l.seconds) || l.seconds < 0)) return null;
  const minutes = legs.map(l => Math.ceil(l.seconds / 60));
  const walking = Math.ceil(legs.reduce((sum, leg) => sum + leg.seconds, 0) / 60);
  return { walking, minutes, spare: budget - walking - visit - buffer };
}

export function durationLabel(minutes: number) {
  if (minutes < 60) return minutes + " мин";
  return Math.floor(minutes / 60) + " ч" + (minutes % 60 ? " " + minutes % 60 + " мин" : "");
}

export function cleanStops(stops: MapLocation[]): MapLocation[] {
  return stops.map(({lat, lng}) => ({lat, lng}));
}

export function pathIssue(stops: WalkStop[]) {
  if (stops.length < 2) return "Нужны хотя бы две точки.";
  if (stops.length > MAX_WALK_POINTS) return "В этот день больше 15 мест. Выберите отдельный переход в прогулке.";
  if (stops.some(p => !validLocation(p))) return "Проверьте координаты мест.";
  if (stops.some((p,i) => i > 0 && (legMeters(stops[i - 1],p) ?? 0) < 2)) {
    return "Две соседние точки совпадают. Выберите другое начало или место.";
  }
  return null;
}

export function dayMatches(request: PathRequest, day?: Day) {
  if (request.gps || request.dayNumber === undefined || day?.dayNumber !== request.dayNumber) return false;
  const current = flatRoutePlaces([day]);
  return current.length === request.stops.length && current.every((p,i) =>
    p.lat === request.stops[i].lat && p.lng === request.stops[i].lng && p.name === request.stops[i].name);
}

/** Контрольную точку выбирает сам человек. Время её брони не пересчитывается
 * по часовому поясу телефона и изменения в расписание никогда не записываются. */
export function planStops(day?: Day): Place[] {
  return day ? flatRoutePlaces([day]) : [];
}
