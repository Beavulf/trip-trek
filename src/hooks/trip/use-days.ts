"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { invalidateRouteData } from "@/lib/query-keys";
import { trackFirstDayAdded } from "@/lib/trip-analytics";

export function useAddDay() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: { tripId: string; city?: string; cityKey?: string; title?: string; accentColor?: string }) => {
      const r = await fetch("/api/days", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      if (!r.ok) throw new Error(r.status === 403 ? "Нет доступа к изменению маршрута" : "Не удалось добавить день");
      return r.json();
    },
    onSuccess: (data) => {
      // Срабатывает один раз на поездку (серверный claim) только для blank-created поездок
      if (data?.firstDayAdded) trackFirstDayAdded();
      invalidateRouteData(qc);
    },
  });
}

export function useDeleteDay() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const r = await fetch(`/api/days?id=${id}`, { method: "DELETE" });
      if (!r.ok) {
        const err = await r.json().catch(() => ({}));
        throw new Error(err.error || "delete day failed");
      }
      return r.json();
    },
    onSuccess: () => invalidateRouteData(qc),
  });
}

export function useUpdateDay() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...data }: { id: string; city?: string; cityKey?: string; title?: string; summary?: string; accentColor?: string }) => {
      const r = await fetch("/api/days", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, ...data }),
      });
      if (!r.ok) throw new Error(r.status === 403 ? "Нет доступа к изменению маршрута" : "Не удалось сохранить день");
      return r.json();
    },
    onSuccess: () => invalidateRouteData(qc),
  });
}
