"use client";

import { useQuery } from "@tanstack/react-query";
import type { SiteStatus } from "@/lib/maintenance";

// Опрос запускает только общий слой сайта. Другие экраны подписываются
// на тот же ключ с той же функцией загрузки без собственных таймеров.
export function useSiteStatus(poll = false) {
  return useQuery<SiteStatus>({
    queryKey: ["app-status"],
    queryFn: async () => {
      const r = await fetch("/api/app-status", { cache: "no-store" });
      if (!r.ok) throw new Error("status");
      return r.json();
    },
    enabled: poll,
    refetchInterval: poll ? q => q.state.data?.maintenance ? 15_000 : 60_000 : false,
    refetchOnWindowFocus: true,
    staleTime: 0,
    retry: false,
  });
}
