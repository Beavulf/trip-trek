import { daysBetween } from "@/lib/lodging";
import { daySections } from "@/lib/time-of-day";
import { tripRangeKeys } from "@/lib/trip-days";
import type { Day, Place } from "@/lib/types";

export function overviewPeriod(settings: Parameters<typeof tripRangeKeys>[0], today: string, status?: string) {
  const { startKey, lastKey } = tripRangeKeys(settings);
  const phase = status === "completed" || today > lastKey ? "after" : today < startKey ? "before" : "during";
  return {
    phase,
    startKey,
    lastKey,
    countdown: phase === "before" ? daysBetween(today, startKey) : 0,
    // До старта распределяем остаток на дни самой поездки, без дней ожидания.
    paceDays: phase === "after" ? 0 : daysBetween(phase === "before" ? startKey : today, lastKey) + 1,
  } as const;
}

export type OverviewPeriod = ReturnType<typeof overviewPeriod>;

export function overviewActions(phase: OverviewPeriod["phase"], canEdit: boolean, canInvite: boolean) {
  if (phase === "before") return ["checklist", "lodging", canInvite ? "invite" : "budget"] as const;
  if (phase === "after") return ["gallery", "journal", "budget"] as const;
  // При ошибке проверки прав остаёмся на действиях чтения, как для зрителя.
  return canEdit ? ["lodging", "expense", "photo"] as const : ["lodging", "phrases", "gallery"] as const;
}

export type NextStep =
  | { kind: "no-days" }
  | { kind: "empty" | "missed"; dayNumber: number }
  | { kind: "complete" }
  | { kind: "next"; dayNumber: number; city: string; place: Place };

export function pickNextStep(days: Day[], currentDay: number): NextStep {
  if (!days.length) return { kind: "no-days" };
  let missedDay: number | undefined;
  let hasPlaces = false;
  // API возвращает дни по возрастанию. Внутри дня держим тот же порядок, что у DayCard.
  for (const day of days) {
    if (!day.places.length) continue;
    hasPlaces = true;
    const pending = day.places.filter((place) => place.status !== "visited");
    if (!pending.length) continue;
    if (day.dayNumber < currentDay) {
      missedDay ??= day.dayNumber;
      continue;
    }
    const place = daySections(pending)[0]?.places[0] ?? pending[0];
    return { kind: "next", dayNumber: day.dayNumber, city: day.city, place };
  }
  if (missedDay !== undefined) return { kind: "missed", dayNumber: missedDay };
  if (hasPlaces) return { kind: "complete" };
  return { kind: "empty", dayNumber: days.find((d) => d.dayNumber >= currentDay)?.dayNumber ?? days[0].dayNumber };
}

// При сетевом сбое можно читать последнюю сводку. Отзыв доступа и удаление поездки — исключения.
export function requiresFreshAccess(error: unknown): boolean {
  if (!error || typeof error !== "object" || !("status" in error)) return false;
  return error.status === 401 || error.status === 403 || error.status === 404;
}
