"use client";

import { launchFetch } from "@/lib/launch-fetch";

import { queryOptions, useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { TripSummary } from "@/lib/types";
import { calculateCurrentDayNumber } from "@/lib/trip-days";
import { forgetOfflineTrip } from "@/lib/offline-copy";
import { useCurrentTripId } from "./trip-id";

/**
 * Номер дня считаем на устройстве: на сервере часы в UTC, и в Китае до 08:00 приходил вчерашний день.
 * Запрос повторяется при возврате в приложение, поэтому к утру номер обновится сам.
 */
function withDeviceDay(trip: TripSummary): TripSummary {
  const currentDayNumber = calculateCurrentDayNumber(trip.settings.startDate, trip.settings.totalDays);
  const dayProgress = trip.settings.totalDays > 0 ? Math.min(100, Math.round((currentDayNumber / trip.settings.totalDays) * 100)) : 0;
  return { ...trip, currentDayNumber, dayProgress };
}

// Сводка поездки
export function tripOptions(tripId: string) {
  return queryOptions<TripSummary>({
    queryKey: ["trip", tripId],
    queryFn: async () => {
      if (!tripId) throw new Error("no trip selected");
      const r = await launchFetch(`/api/trip?tripId=${encodeURIComponent(tripId)}`);
      if ([401, 403, 404].includes(r.status)) forgetOfflineTrip(tripId);
      if (!r.ok) throw Object.assign(new Error("fetch trip"), { status: r.status });
      return withDeviceDay(await r.json());
    },
    enabled: !!tripId,
    retry: 1,
  });
}

export function useTrip() {
  return useQuery(tripOptions(useCurrentTripId()));
}

export function useSetCurrentUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (currentUserId: string) => {
      const r = await fetch("/api/participants", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentUserId }),
      });
      return r.json();
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["trip"] }),
  });
}

export function useUpdateTripDates() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ tripId, startDate, endDate }: { tripId: string; startDate?: string; endDate?: string }) => {
      const r = await fetch("/api/trip/dates", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tripId, startDate, endDate }),
      }).catch(() => null);
      const data = await r?.json().catch(() => null);
      if (!r?.ok || !data?.id) {
        if (r?.status === 401) throw new Error("Войдите в аккаунт и попробуйте ещё раз.");
        if (r?.status === 403) throw new Error("Только владелец поездки может менять даты.");
        if (r && [400, 404, 409].includes(r.status) && typeof data?.error === "string") {
          throw new Error(data.error);
        }
        throw new Error("Не удалось подтвердить смену дат. Проверьте подключение и повторите попытку.");
      }
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["trip"] });
      qc.invalidateQueries({ queryKey: ["trips"] });
      qc.invalidateQueries({ queryKey: ["route"] });
    },
  });
}

// Статус поездки (planning/active/completed). Меняет только владелец —
// гард в PATCH /api/trip; completed ставится из баннера-финала поездки
export function useSetTripStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ tripId, status }: { tripId: string; status: "planning" | "active" | "completed" }) => {
      const r = await fetch(`/api/trip?tripId=${encodeURIComponent(tripId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      if (!r.ok) {
        const err = (await r.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || "Не удалось обновить статус поездки");
      }
      return r.json();
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["trip"] });
    },
  });
}

export function useUpdateTripBudget() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ tripId, totalBudget }: { tripId: string; totalBudget: number }) => {
      const r = await fetch("/api/trip/budget", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tripId, totalBudget }),
      });
      if (!r.ok) throw new Error("update budget failed");
      return r.json();
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["trip"] }),
  });
}

export function useUpdateMember() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ memberId, tripId, ...data }: { memberId: string; tripId: string; budget?: number | null; displayName?: string; emoji?: string; color?: string }) => {
      const r = await fetch(`/api/trips/${tripId}/members/${memberId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      if (!r.ok) throw new Error("update member failed");
      return r.json();
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["trip"] });
      qc.invalidateQueries({ queryKey: ["budget-plan"] });
    },
  });
}
