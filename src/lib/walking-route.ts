import { validLocation, type MapLocation } from "./map-location";

interface WalkingSegment {
  meters: number;
  seconds: number;
}

export interface WalkingLeg extends WalkingSegment {
  /** Оба индекса входят в участок. Соседние участки имеют общую точку. */
  startIndex: number;
  endIndex: number;
}

export interface WalkingStep extends WalkingSegment {
  instruction: string;
  pathIndex: number;
  legIndex: number;
}

export interface WalkingRoute extends WalkingSegment {
  path: MapLocation[];
  legs: WalkingLeg[];
  steps: WalkingStep[];
  source: string;
  warning?: string;
}

export const MAX_WALK_POINTS = 15;
export const MAX_WALK_SHAPE = 20_000;
export const MAX_WALK_STEPS = 1_000;

function segment(s: WalkingSegment) {
  return !!s && Number.isSafeInteger(s.meters) && s.meters >= 0 && s.meters <= 200_000 &&
    Number.isSafeInteger(s.seconds) && s.seconds >= 0 && s.seconds <= 7 * 86400;
}

// Один контракт у ответа сервера и личной копии. Проверяем также границы
// участков, иначе обрезанный JSON оставит подсказки у чужих поворотов.
export function isWalkingRoute(value: unknown): value is WalkingRoute {
  const r = value as WalkingRoute;
  if (!segment(r) || !r.meters || !r.seconds || typeof r.source !== "string" ||
    r.source.length > 120 || !r.source.trim() ||
    (r.warning !== undefined && (typeof r.warning !== "string" || r.warning.length > 300)) ||
    !Array.isArray(r.path) || r.path.length < 2 || r.path.length > MAX_WALK_SHAPE ||
    !Array.isArray(r.legs) || !r.legs.length || r.legs.length >= MAX_WALK_POINTS ||
    !Array.isArray(r.steps) || r.steps.length > MAX_WALK_STEPS) return false;

  for (const point of r.path) if (!point || !validLocation(point)) return false;
  let end = 0, meters = 0, seconds = 0;
  for (const leg of r.legs) {
    if (!segment(leg) || !leg.meters || !leg.seconds || leg.startIndex !== end ||
      !Number.isInteger(leg.endIndex) || leg.endIndex <= end) return false;
    end = leg.endIndex;
    meters += leg.meters;
    seconds += leg.seconds;
  }
  if (end !== r.path.length - 1 || meters !== r.meters || seconds !== r.seconds) return false;

  let last = 0, legIndex = 0;
  for (const step of r.steps) {
    if (!segment(step) || !Number.isInteger(step.legIndex) || step.legIndex < legIndex ||
      step.legIndex >= r.legs.length || !Number.isInteger(step.pathIndex) ||
      step.pathIndex < last || typeof step.instruction !== "string" || !step.instruction.trim() ||
      step.instruction.length > 500) return false;
    const leg = r.legs[step.legIndex];
    if (step.pathIndex < leg.startIndex || step.pathIndex > leg.endIndex) return false;
    last = step.pathIndex;
    legIndex = step.legIndex;
  }
  return true;
}
