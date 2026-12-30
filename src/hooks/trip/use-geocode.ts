"use client";

// Обратный геокодинг: query с кэшем по координатам вместо мутации.
// Раньше вызывающий (add-place-sheet) вёл собственную дедупликацию geocodedFor —
// кэш React Query делает это сам. Фаза 5 углубления карты.
import { useQuery } from "@tanstack/react-query";
import type { AddressMatch, MapLocation } from "@/lib/map-location";

export interface GeocodeResult {
  address: string;
  short: string;
  fallback?: boolean;
}

/** Разовый императивный запрос (когда нужен результат «здесь и сейчас» — map-picker). */
export async function fetchGeocode(lat: number, lng: number, signal?: AbortSignal): Promise<GeocodeResult> {
  const r = await fetch(`/api/geocode?lat=${lat}&lng=${lng}`, { signal });
  if (!r.ok) throw new Error("geocode failed");
  return r.json();
}

export function useAddressSearch(text: string, near: MapLocation) {
  return useQuery<AddressMatch[]>({
    queryKey: ["map-search", text, near.lat, near.lng],
    enabled: !!text,
    staleTime: 60_000,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({ q: text, lat: String(near.lat), lng: String(near.lng) });
      const res = await fetch("/api/geocode?" + params, { signal });
      if (!res.ok) throw new Error(res.status === 429 ? "limit" : "search");
      const data = await res.json();
      if (!Array.isArray(data?.results)) throw new Error("search");
      return data.results;
    },
  });
}

/**
 * Адрес по координатам. Ответ кэшируется навсегда: координаты не меняются —
 * повторное открытие формы на той же точке не бьёт в сеть.
 */
export function useReverseGeocode(lat: number, lng: number, enabled = true) {
  return useQuery<GeocodeResult>({
    queryKey: ["geocode", lat, lng],
    queryFn: ({ signal }) => fetchGeocode(lat, lng, signal),
    enabled,
    staleTime: (query) => query.state.data?.fallback ? 0 : Infinity,
    retry: false,
  });
}
