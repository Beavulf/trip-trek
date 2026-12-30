"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useIsOnline } from "@/hooks/use-is-online";
import { dayRoadParts, roadSegments } from "@/lib/day-road";
import { cleanStops, planStops } from "@/lib/walking-plan";
import type { Day } from "@/lib/types";
import type { WalkingRoute } from "@/lib/walking-route";
import { fetchWalkingRoute, walkingCache, walkingQuery } from "./use-walking-route";

type Sections = {start: number; route: WalkingRoute}[];

// При долгих планах не занимаем сразу несколько слотов сервера.
// При отсутствии пешеходного пути на одном участке остаются остальные.
async function fetchSections(parts: ReturnType<typeof dayRoadParts>, signal: AbortSignal, internal: boolean) {
  const routes: Sections = [];
  let problem = "";
  for (const [i, part] of parts.entries()) {
    if (i > 0) await new Promise<void>((resolve, reject) => {
      signal.throwIfAborted();
      const id = setTimeout(() => {
        signal.removeEventListener("abort", cancel);
        resolve();
      }, 1100);
      function cancel() { clearTimeout(id); reject(signal.reason); }
      signal.addEventListener("abort", cancel, {once: true});
    });
    try {
      routes.push({start: part.start, route: await fetchWalkingRoute(part.points, signal, internal)});
    } catch (error) {
      if (!(error instanceof Error && "status" in error && error.status === 422)) throw error;
      problem = error.message;
    }
  }
  if (!routes.length) throw new Error(problem || "Нет пешеходного пути.");
  return routes;
}

export function useDayRoad(tripId: string | null | undefined, day: Day | undefined, active: boolean, local: boolean, walking: boolean) {
  const online = useIsOnline();
  const stops = useMemo(() => planStops(day), [day]);
  const points = useMemo(() => cleanStops(stops), [stops]);
  const parts = useMemo(() => dayRoadParts(points), [points]);
  const whole = parts.length === 1 && parts[0].points.length === points.length;
  // Простой просмотр карты получает данные из памяти или своего Valhalla.
  // Внешний расчёт запускает только выбранная пользователем прогулка.
  const allowed = !!tripId && active && (local || walking) && parts.length > 0;
  const key = allowed ? JSON.stringify([tripId, day?.id, points]) : null;
  const [ready, setReady] = useState<string | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setReady(key), 280);
    return () => clearTimeout(timer);
  }, [key]);
  const enabled = allowed && ready === key && online;
  // Общий ключ с подробным просмотром. По смене порядка не показываем старую линию.
  const single = useQuery({
    ...walkingQuery(tripId, whole ? points : [], false, !walking),
    enabled: enabled && whole,
  });
  const split = useQuery({
    ...walkingCache, queryKey: ["day-road", tripId, whole ? [] : points],
    queryFn: ({signal}) => fetchSections(parts, signal, !walking),
    enabled: enabled && !whole,
  });
  const results = useMemo(() => whole
    ? single.data ? [{start: 0, route: single.data}] : []
    : split.data ?? [], [whole, single.data, split.data]);
  const legs = useMemo(() => roadSegments(points, results), [points, results]);
  const count = legs.filter(Boolean).length;
  const complete = count > 0 && count === legs.length;
  const query = whole ? single : split;
  const warning = results.find(item => item.route.warning)?.route.warning;
  const message = stops.length < 2 || count ? "" :
    !parts.length ? "Проверьте расстояния и координаты мест." :
    !online || query.isPaused ? "Для расчёта нужна сеть." :
    !allowed ? "" :
    query.isError && !query.isFetching ? query.error.message :
    results.length ? "Проверьте координаты мест на карте." : "Ищем путь по улицам…";
  return {
    stops, legs, count, complete, whole, message, warning,
    meters: results.reduce((sum, item) => sum + item.route.meters, 0),
    seconds: results.reduce((sum, item) => sum + item.route.seconds, 0),
    retry: allowed && online && query.isError && !query.isFetching ? () => { void query.refetch(); } : null,
  };
}

export type DayRoad = ReturnType<typeof useDayRoad>;
