"use client";

import { useMemo, useState } from "react";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { mapFriendVotes } from "@/lib/map-discovery";
import { useIdeas } from "./use-ideas";
import { useIsOnline } from "@/hooks/use-is-online";
import { validLocation, type MapLocation } from "@/lib/map-location";
import type { NearbyCategory, NearbyPlace, NearbyResult } from "@/lib/nearby-places";

export type ExploreTarget = MapLocation & {
  name?: string;
  address?: string;
  category?: string;
  group?: NearbyPlace["group"];
  url?: string;
};

export const EXPLORE_RADII = [300, 800, 2000] as const;
type Radius = typeof EXPLORE_RADII[number];

type ExploreState = {
  key: string;
  searching: boolean;
  category: NearbyCategory;
  radius: Radius;
  selected: NearbyPlace | null;
};

const empty: NearbyPlace[] = [];
const initial = (key: string): ExploreState => ({ key, category: "all", radius: 800, searching: false, selected: null });
const pointKey = (point: MapLocation | null, tripId?: string | null) =>
  point ? JSON.stringify([tripId, point.lat, point.lng]) : "";

export function exploreOptions(point: MapLocation | null, tripId: string | null | undefined, category: NearbyCategory, radius: Radius) {
  const valid = point && validLocation(point);
  // Достаточно метровой точности. Приватные координаты не сохраняем на диске.
  const lat = valid ? point.lat.toFixed(5) : "";
  const lng = valid ? point.lng.toFixed(5) : "";
  return queryOptions({
    queryKey: ["map-explore", tripId, lat, lng, category, radius],
    enabled: !!valid,
    queryFn: async ({ signal }): Promise<NearbyResult> => {
      const params = new URLSearchParams({ scope: "map", lat, lng, category, radius: String(radius) });
      const response = await fetch(`/api/nearby?${params}`, { signal, cache: "no-store" });
      if (response.status === 429) throw new Error("Слишком много запросов. Попробуйте позже.");
      if (response.status === 401) throw new Error("Войдите в аккаунт, чтобы искать места.");
      if (!response.ok) throw new Error("Поиск мест временно недоступен.");
      const result = await response.json() as NearbyResult;
      if (!Array.isArray(result?.places)) throw new Error("Не удалось получить список мест.");
      return result;
    },
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: query => query.state.data?.stale || query.state.data?.partial ? 30_000 : 5 * 60_000,
    gcTime: 10 * 60_000,
  });
}

/** Касание карты само по себе не обращается к сервису. До «Что рядом» нет даже
 * наблюдателя предыдущего ключа, так что смена точки отменяет и незаконченный поиск. */
export function useExplore(point: MapLocation | null, tripId?: string | null, active = true) {
  const key = pointKey(point, tripId);
  const [stored, set] = useState(() => initial(key));
  const state = stored.key === key ? stored : initial(key);
  // Сразу скрываем метки и карточку прежней точки, без кадра со старыми данными.
  if (state !== stored) set(state);
  const online = useIsOnline();
  const result = useQuery(exploreOptions(active && state.searching ? point : null, tripId, state.category, state.radius));
  const points = state.searching ? result.data?.places ?? empty : empty;
  const { list } = useIdeas(tripId ?? "", active && state.searching);
  const friendVotes = useMemo(() => mapFriendVotes(points, list.data), [points, list.data]);
  const offline = !online || result.isPaused;
  return {
    ...state,
    points,
    friendVotes,
    offline,
    partial: !!result.data?.partial,
    openFreeMap: !!result.data?.source?.includes("OpenFreeMap") || points.some(place => place.id.startsWith("ofm/")),
    loading: result.isFetching,
    stale: !!result.data && (offline || result.isError || result.data.stale),
    error: !result.isError || result.data ? null : result.error instanceof TypeError ?
      "Нет ответа от сервиса. Проверьте соединение." : result.error.message,
    retry: () => { void result.refetch(); },
    search: () => set({ ...state, searching: true, selected: null }),
    searchAt: (next: MapLocation) => set({ ...state, key: pointKey(next, tripId), searching: true, selected: null }),
    setRadius: (radius: Radius) => set({ ...state, radius, selected: null }),
    setCategory: (category: NearbyCategory) => set({ ...state, category, selected: null }),
    select: (selected: NearbyPlace | null) => set({ ...state, selected }),
    back() {
      if (state.selected) set({ ...state, selected: null });
      else if (state.searching) set({ ...state, searching: false });
      else return false;
      return true;
    },
  };
}

export type ExploreStateView = ReturnType<typeof useExplore>;
