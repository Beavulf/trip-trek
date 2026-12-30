"use client";

import { useCallback, useState } from "react";
import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { cleanStops, planStops, type PathRequest, type RoadPlan } from "@/lib/walking-plan";
import { isWalkingRoute } from "@/lib/walking-route";
import type { MapLocation } from "@/lib/map-location";

export async function fetchWalkingRoute(points: MapLocation[], signal: AbortSignal, internal = false) {
  const response = await fetch("/api/walking-route", {
    method: "POST", cache: "no-store", headers: { "Content-Type": "application/json", ...(internal && {"X-TripTrek-Walk": "internal"}) },
    body: JSON.stringify({points: cleanStops(points)}), signal,
  });
  const result = await response.json().catch(() => null);
  if (!response.ok) throw Object.assign(new Error(typeof result?.error === "string" ? result.error : "Не удалось рассчитать путь."), {status: response.status});
  if (!isWalkingRoute(result) || result.legs.length !== points.length - 1) throw new Error("Сервис не вернул полный путь. Попробуйте другую точку.");
  return result;
}

export const walkingCache = {
  staleTime: 10 * 60_000, gcTime: 10 * 60_000,
  refetchOnWindowFocus: false, refetchOnReconnect: false, retry: false,
};

// Одна геометрия для карты, сводки в плане и подробных подсказок.
// Имена, адреса и статус посещения не влияют на порядок переходов.
export function walkingQuery(tripId: string | null | undefined, stops: MapLocation[], gps = false, internal = false) {
  const points = cleanStops(stops);
  return queryOptions({
    ...walkingCache, gcTime: gps ? 0 : walkingCache.gcTime,
    queryKey: ["walking-route", tripId, gps, points],
    queryFn: ({signal}) => fetchWalkingRoute(points, signal, internal),
  });
}

export function useWalkingRoute(tripId: string | null | undefined, active: boolean) {
  const client = useQueryClient();
  const [plan, setPlan] = useState<RoadPlan | null>(null);
  const [request, ask] = useState<PathRequest | null>(null);
  const [step, focus] = useState<number | null>(null);
  const query = useQuery({
    ...walkingQuery(tripId, request?.stops ?? [], request?.gps),
    enabled: active && !!request,
  });
  const build = useCallback((next: PathRequest | null) => { ask(next); focus(null); }, []);
  const show = useCallback((next: RoadPlan | null) => {
    setPlan(next);
    if (next?.allDay && next.day) {
      const stops = planStops(next.day);
      const key = walkingQuery(tripId, stops).queryKey;
      if (client.getQueryData(key) || client.isFetching({queryKey: key, exact: true})) {
        build({stops, gps:false, round:false, dayNumber:next.day.dayNumber});
        return;
      }
    }
    build(null);
  }, [build, client, tripId]);
  return { plan, show, request, build, step, focus, data: query.data, loading: query.isFetching,
    message: query.isPaused ? "Нет сети. Новый путь можно построить после подключения."
      : query.error instanceof TypeError ? "Сервис недоступен. Проверьте соединение." : query.error?.message,
    retry: () => { void query.refetch(); } };
}

export type WalkingView = ReturnType<typeof useWalkingRoute>;
