"use client";

import { queryOptions, useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { Photo } from "@/lib/types";
import { queryKeys, invalidateRouteData } from "@/lib/query-keys";
import { useCurrentTripId } from "./trip-id";
import { isPhotoLike } from "@/lib/upload-queue/photo-merge";

/** Фото с геометками для карты (жило инлайном в trip-map.tsx до фазы 3 углубления). */
export function usePhotosGeo() {
  const tripId = useCurrentTripId();
  return useQuery<Photo[]>({
    queryKey: queryKeys.photosGeo(tripId),
    queryFn: async () => {
      if (!tripId) return [];
      const r = await fetch(`/api/photos/geo?tripId=${tripId}`);
      if (!r.ok) throw new Error("fetch photos-geo failed");
      const data = await r.json();
      return Array.isArray(data) ? data : [];
    },
    enabled: !!tripId,
    // Загрузка фото шлёт photo:added → WS-шина инвалидирует ключ; refetch на каждый
    // заход на вкладку карты только перерисовывал сотни маркеров зря.
    staleTime: 60_000,
  });
}

export function photosOptions(tripId: string, dayId?: string, placeId?: string) {
  const params = new URLSearchParams();
  if (tripId) params.set("tripId", tripId);
  if (dayId) params.set("dayId", dayId);
  if (placeId) params.set("placeId", placeId);
  return queryOptions<Photo[]>({
    queryKey: ["photos", tripId, dayId, placeId],
    queryFn: async () => {
      if (!tripId) return [];
      const r = await fetch(`/api/photos?${params}`);
      if (!r.ok) throw Object.assign(new Error("Не удалось загрузить фото"), { status: r.status });
      const data = await r.json();
      if (!Array.isArray(data) || !data.every(isPhotoLike)) throw new Error("Не удалось прочитать список фото");
      return data;
    },
    enabled: !!tripId,
  });
}

export function usePhotos(dayId?: string, placeId?: string) {
  const tripId = useCurrentTripId();
  return useQuery(photosOptions(tripId, dayId, placeId));
}

export function useUpdatePhoto() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, patch }: { id: string; patch: Record<string, unknown> }) => {
      const r = await fetch(`/api/photos/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (!r.ok) {
        const err = await r.json().catch(() => ({}));
        throw new Error(err.error || "update photo failed");
      }
      return r.json();
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["photos"] });
      qc.invalidateQueries({ queryKey: ["photos-geo"] });
      invalidateRouteData(qc);
    },
  });
}

export function useDeletePhoto() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const r = await fetch(`/api/photos?id=${id}`, { method: "DELETE" });
      if (!r.ok) {
        const err = await r.json().catch(() => ({}));
        throw new Error(err.error || "delete photo failed");
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["photos"] });
      qc.invalidateQueries({ queryKey: ["photos-geo"] });
      invalidateRouteData(qc);
    },
  });
}
