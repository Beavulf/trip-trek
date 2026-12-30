import { z } from "zod";
import { validLocation, type MapLocation } from "./map-location";
import { haversineMeters } from "./poi";
import {
  isWalkingRoute, MAX_WALK_POINTS, MAX_WALK_SHAPE, MAX_WALK_STEPS,
  type WalkingRoute,
} from "./walking-route";

const round = (value: number) => Number(value.toFixed(5));
const point = z.strictObject({
  lat: z.number().min(-90).max(90).transform(round),
  lng: z.number().min(-180).max(180).transform(round),
});
const body = z.strictObject({ points: z.array(point).min(2).max(MAX_WALK_POINTS) });
const distance = (a: MapLocation, b: MapLocation) => haversineMeters(a.lat, a.lng, b.lat, b.lng);

export function walkingPoints(input: unknown): MapLocation[] | string {
  const result = body.safeParse(input);
  if (!result.success) return "Выберите от 2 до 15 точек с координатами.";
  const { points } = result.data;
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const meters = distance(points[i - 1], points[i]);
    if (meters === 0) return "Две соседние точки совпадают. Уберите повтор.";
    total += meters;
  }
  if (!Number.isFinite(total) || total > 100_000) return "Слишком далеко для прогулки. Разделите путь на участки до 100 км.";
  return points;
}

export function valhallaPayload(points: MapLocation[]) {
  // У каждой остановки свой участок, включая путь назад. Сервис получает
  // только округлённые координаты без названий, идентификаторов и времени.
  return {
    locations: points.map(({ lat, lng }) => ({
      lat, lon: lng, type: "break", radius: 45, search_filter: { exclude_ferry: true },
    })),
    costing: "pedestrian",
    costing_options: { pedestrian: { walking_speed: 4.8, use_ferry: 0 } },
    language: "ru-RU",
    units: "kilometers",
    shape_format: "polyline6",
  };
}

// Нативный Valhalla возвращает polyline с шестью знаками. Обрывы или
// неполная пара координат не должны превращаться в отрезок через весь город.
export function decodeWalkShape(shape: string): MapLocation[] | null {
  let index = 0, lat = 0, lng = 0;
  const path: MapLocation[] = [];
  function delta() {
    let n = 0;
    for (let shift = 0; shift < 30 && index < shape.length; shift += 5) {
      const chunk = shape.charCodeAt(index++) - 63;
      if (chunk < 0 || chunk > 63) return NaN;
      n |= (chunk & 31) << shift;
      if (chunk < 32) return n & 1 ? ~(n >>> 1) : n >>> 1;
    }
    return NaN;
  }
  while (index < shape.length) {
    lat += delta();
    lng += delta();
    const p = {lat: lat / 1e6, lng: lng / 1e6};
    if (!validLocation(p) || path.length >= MAX_WALK_SHAPE) return null;
    path.push(p);
  }
  return path.length >= 2 ? path : null;
}

const summary = z.object({
  length: z.number().min(0).max(200),
  time: z.number().min(0).max(7 * 86400),
  has_ferry: z.boolean().optional(),
  has_time_restrictions: z.boolean().optional(),
});
const instruction = z.object({
  begin_shape_index: z.number().int().min(0),
  length: z.number().min(0),
  time: z.number().min(0),
  instruction: z.string().trim().min(1).max(500),
  travel_mode: z.literal("pedestrian"),
  ferry: z.boolean().optional(),
  gate: z.boolean().optional(),
  has_time_restrictions: z.boolean().optional(),
});
const leg = z.object({
  summary,
  shape: z.string().min(4).max(12 * MAX_WALK_SHAPE),
  maneuvers: z.array(instruction).min(1).max(MAX_WALK_STEPS),
});
const response = z.object({
  trip: z.object({
    status: z.literal(0),
    units: z.literal("kilometers"),
    summary,
    legs: z.array(leg).min(1).max(MAX_WALK_POINTS - 1),
  }),
});

const unavailable = "Не удалось проверить путь. Попробуйте выбрать ближайший вход или другую точку.";
const ferry = "Этот путь требует переправы. Выберите другой пункт или откройте навигатор.";

export function readValhalla(data: unknown, points: MapLocation[]): WalkingRoute | string {
  const result = response.safeParse(data);
  if (!result.success || result.data.trip.legs.length !== points.length - 1) return unavailable;
  const { trip } = result.data;
  if (trip.summary.has_ferry) return ferry;
  const route: WalkingRoute = {
    path: [], steps: [], legs: [], meters: 0, seconds: 0, source: "Valhalla · © OpenStreetMap",
  };
  let restricted = !!trip.summary.has_time_restrictions;
  let maxOffset = 0;
  for (const [legIndex, part] of trip.legs.entries()) {
    if (part.summary.has_ferry) return ferry;
    const path = decodeWalkShape(part.shape);
    if (!path || route.path.length + path.length - (legIndex ? 1 : 0) > MAX_WALK_SHAPE) return unavailable;
    const startIndex = Math.max(0, route.path.length - 1);
    // radius в Valhalla задаёт поиск кандидатов, но не гарантирует жёсткую
    // границу. Проверяем каждую остановку и не дорисовываем лишние линии.
    maxOffset = Math.max(maxOffset, distance(path[0], points[legIndex]), distance(path[path.length - 1], points[legIndex + 1]));
    if (maxOffset > 50) return "Рядом с одной из точек нет пешеходной дороги. Укажите вход или точку ближе к улице.";
    if (legIndex && distance(route.path[startIndex], path[0]) > 1) return unavailable;
    const meters = Math.round(part.summary.length * 1000);
    const seconds = Math.round(part.summary.time);
    let measured = 0;
    for (let i = 1; i < path.length; i++) measured += distance(path[i - 1], path[i]);
    if (!measured || Math.abs(measured - meters) > Math.max(10, meters * 0.12) || seconds * 4 < meters) return unavailable;
    route.path.push(...(legIndex ? path.slice(1) : path));
    route.legs.push({ meters, seconds, startIndex, endIndex: route.path.length - 1 });
    route.meters += meters;
    route.seconds += seconds;
    if (part.summary.has_time_restrictions) restricted = true;
    for (const step of part.maneuvers) {
      if (step.ferry) return ferry;
      if (step.gate || step.has_time_restrictions) restricted = true;
      if (route.steps.length >= MAX_WALK_STEPS) return unavailable;
      route.steps.push({
        instruction: step.instruction,
        meters: Math.round(step.length * 1000),
        seconds: Math.round(step.time),
        legIndex,
        pathIndex: startIndex + step.begin_shape_index,
      });
    }
  }
  const warnings: string[] = [];
  if (maxOffset > 15) warnings.push(`От дороги до одной из точек около ${maxOffset} м. Проверьте вход.`);
  if (restricted) warnings.push("По пути могут быть ворота или ограничения по времени.");
  if (warnings.length) route.warning = warnings.join(" ");
  return isWalkingRoute(route) ? route : unavailable;
}
