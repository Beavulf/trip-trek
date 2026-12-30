"use client";

import { launchFetch } from "@/lib/launch-fetch";

import { queryOptions, useQuery } from "@tanstack/react-query";
import type { Day } from "@/lib/types";
import { queryKeys } from "@/lib/query-keys";
import { calculateCurrentDayNumber } from "@/lib/trip-days";
import { useCurrentTripId } from "./trip-id";

export interface RouteMeta {
  localWalking?: boolean;
  title: string;
  destination: string;
  currency: string;
  startDate: string;
  endDate: string;
  totalDays: number;
  currentDayNumber: number;
}

export interface RouteReadModel {
  days: Day[];
  meta: RouteMeta;
}

async function fetchRoute(tripId: string): Promise<RouteReadModel> {
  const r = await launchFetch(`/api/route?tripId=${encodeURIComponent(tripId)}`);
  if (!r.ok) throw Object.assign(new Error("fetch route"), { status: r.status });
  const model: RouteReadModel = await r.json();
  // Как в useTrip: день считает устройство, у сервера часы в UTC
  return { ...model, meta: { ...model.meta, currentDayNumber: calculateCurrentDayNumber(model.meta.startDate, model.meta.totalDays) } };
}

/**
 * Модель чтения маршрута: дни+места и мета поездки ОДНИМ запросом.
 * Единственный источник данных маршрута для карты/маршрута/диалогов —
 * вместо прежних параллельных useDays + useTrip.
 */
export function routeOptions(tripId: string) {
  return queryOptions<RouteReadModel>({
    queryKey: queryKeys.route(tripId),
    queryFn: () => (tripId ? fetchRoute(tripId) : Promise.reject(new Error("no trip selected"))),
    enabled: !!tripId,
    // Маршрут меняется только мутациями, а они (и WS-шина) инвалидируют ключ сразу.
    // Без staleTime каждый заход на вкладку давал фоновый refetch: новая identity
    // данных → перерисовка всех маркеров и нитей карты.
    staleTime: 60_000,
  });
}

export function useRoute() {
  return useQuery(routeOptions(useCurrentTripId()));
}

/**
 * Только дни — для потребителей, которым мета не нужна (селекты дня, кнопки удаления).
 * Тот же кэш ["route", tripId], select не дёргает лишних ререндеров на мете.
 */
export function useRouteDays() {
  const tripId = useCurrentTripId();
  return useQuery({ ...routeOptions(tripId), select: (r) => r.days });
}
