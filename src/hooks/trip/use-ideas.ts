"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { trackFirstUserPlaceAdded } from "@/lib/trip-analytics";
import { invalidateRouteData } from "@/lib/query-keys";

export interface Idea {
  id: string; text: string; url: string | null; comment: string | null; authorName: string;
  voted: boolean; votes: number; canDelete: boolean; dayId: string | null; placeId: string | null;
}

type Action =
  | { text: string; url?: string; comment?: string }
  | { id: string; voted: boolean }
  | { id: string; dayId: string; lat: number; lng: number; address?: string }
  | { id: string; remove: true };

export function useIdeas(tripId: string, open: boolean) {
  const client = useQueryClient();
  const key = ["ideas", tripId];
  const base = "/api/ideas?tripId=" + encodeURIComponent(tripId);
  const list = useQuery({
    queryKey: key, enabled: open && !!tripId,
    queryFn: async ({signal}): Promise<Idea[]> => {
      const response = await fetch(base, { signal, cache: "no-store" });
      if (!response.ok) throw new Error("Список идей недоступен");
      return response.json();
    },
  });
  const change = useMutation({
    mutationFn: async (action: Action) => {
      const response = "remove" in action
        ? await fetch(base + "&id=" + encodeURIComponent(action.id), {method:"DELETE"})
        : await fetch("/api/ideas", {
          method: "text" in action ? "POST" : "PATCH",
          headers: {"Content-Type":"application/json"},
          body: JSON.stringify({tripId, ...action}),
        });
      if (!response.ok) {
        const error = await response.json().catch(() => null);
        throw new Error(error?.error || "Не удалось сохранить. Проверьте связь.");
      }
      const result: {dayId?: string; firstUserPlaceAdded?: boolean; alreadyPlanned?: boolean} = await response.json();
      if (result.firstUserPlaceAdded) trackFirstUserPlaceAdded();
      return result;
    },
    onSettled: async (_, __, action) => {
      if ("dayId" in action) invalidateRouteData(client);
      await client.invalidateQueries({queryKey:key});
    },
  });
  return {list, change};
}
