import { z } from "zod";

const id = z.string().min(1).max(128).refine((value) => value === value.trim() && !value.includes("\0"));
const timing = {
  startMinute: z.int().min(0).max(1439).nullable(),
  durationMin: z.int().min(1).max(1440).nullable(),
  travelMin: z.int().min(0).max(1440).nullable(),
  fixed: z.boolean(),
};
const hasStart = (row: { fixed: boolean; startMinute: number | null }) => !row.fixed || row.startMinute !== null;

// При восстановлении места и чтении старого снимка пропуски означают отсутствие расписания.
const legacy = {
  startMinute: timing.startMinute.default(null),
  durationMin: timing.durationMin.default(null),
  travelMin: timing.travelMin.default(null),
  fixed: timing.fixed.default(false),
};
export const restoredTiming = z.object(legacy).refine(hasStart);
const expectedRow = z.strictObject({
  id, order: z.int32(), timeOfDay: z.string().nullable(), status: z.string(), ...legacy,
}).refine(hasStart);
const change = z.strictObject({ id, ...timing }).refine(hasStart);

export type ScheduleRow = z.infer<typeof expectedRow>;
export const scheduleInput = z.strictObject({
  tripId: id, dayId: id,
  expected: z.array(expectedRow).min(1),
  changes: z.array(change).min(1),
}).refine(({ expected, changes }) => {
  const all = new Set(expected.map((p) => p.id));
  return all.size === expected.length && changes.every((p) => all.delete(p.id));
});
