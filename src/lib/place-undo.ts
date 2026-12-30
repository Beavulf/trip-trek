// При восстановлении возвращаем и расписание, и позицию. Обычный PATCH места
// их не принимает: там нельзя проверить порядок и остальные места дня.
import { PLACE_PATCHABLE, type PlacePatch } from "./place-fields";
import type { Place } from "./types";

type PlaceLike = Record<string, unknown>;
const restoreFields = ["startMinute", "durationMin", "travelMin", "fixed", "order"] as const;
type RestorePayload = PlacePatch & Partial<Pick<Place, (typeof restoreFields)[number]>>;

export function placeRestorePayload(place: PlaceLike): RestorePayload {
  const out: Record<string, unknown> = {};
  for (const k of [...PLACE_PATCHABLE, ...restoreFields]) {
    if (k in place) out[k] = place[k];
  }
  return out as RestorePayload;
}
