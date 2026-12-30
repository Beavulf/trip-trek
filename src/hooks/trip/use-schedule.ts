"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { invalidateRouteData } from "@/lib/query-keys";
import { daySections } from "@/lib/time-of-day";
import type { Day } from "@/lib/types";

export function dayTimings(day: Day) {
  return daySections(day.places).flatMap(group => group.places).map(p => ({
    id:p.id, order:p.order, status:p.status, timeOfDay:p.timeOfDay,
    startMinute:p.startMinute ?? null, durationMin:p.durationMin ?? null,
    travelMin:p.travelMin ?? null, fixed:p.fixed ?? false,
  }));
}
export type Timings = ReturnType<typeof dayTimings>;
export function differences(before: Timings, after: Timings) {
  return after.flatMap(({ id, startMinute, durationMin, travelMin, fixed }, i) => {
    const old = before[i];
    return old?.id === id && (old.startMinute !== startMinute || old.durationMin !== durationMin ||
      old.travelMin !== travelMin || old.fixed !== fixed) ? [{ id, startMinute, durationMin, travelMin, fixed }] : [];
  });
}
export function useSchedule(tripId: string, dayId: string) {
  const client = useQueryClient();
  return useMutation({
    networkMode:"always",
    mutationFn: async ({expected, next}:{expected:Timings; next:Timings}) => {
      const r = await fetch("/api/places/schedule", {
        method:"PATCH", headers:{"Content-Type":"application/json"},
        body: JSON.stringify({tripId, dayId, expected, changes:differences(expected,next)}),
      });
      if (!r.ok) {
        const response = await r.json().catch(() => null);
        throw new Error(response?.error ?? "Время не сохранено. Повторите при подключении.");
      }
    },
    onSettled: () => invalidateRouteData(client),
  });
}
