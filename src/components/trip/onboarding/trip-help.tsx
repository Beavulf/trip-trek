"use client";

import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useTourStore } from "@/lib/tour-store";

// Не разбираем все макеты обучения при запуске. Для автопоказа ждём данных
// поездки, для ручного открытия и ссылки из профиля начинаем сразу.
export function TripHelp({ auto }: { auto: boolean }) {
  const manual = useTourStore((s) => !!s.requested || s.centerOpen);
  const linked = useSearchParams().has("tour");
  const { data: Host, isError, refetch } = useQuery({
    queryKey: ["trip-help-code"],
    queryFn: () => import("./tour-host").then(m => m.TripTourHost),
    enabled: manual || linked || auto,
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
    networkMode: "always",
  });
  if (Host) return <Host />;
  if (!linked && !manual) return null;
  if (!isError) return <div className="tab-progress" role="status" aria-label="Загружаем подсказки" />;
  return (
    <aside role="alert" className="fixed inset-x-3 bottom-5 z-50 mx-auto flex max-w-md items-center gap-3 rounded-xl border bg-card p-3 text-sm shadow-lg">
      Не удалось открыть подсказки.
      <button type="button" className="min-h-11 font-medium text-primary" onClick={() => void refetch()}>Повторить</button>
      <button type="button" className="min-h-11" onClick={() => {
        if (linked) {
          const url = new URL(location.href);
          url.searchParams.delete("tour");
          history.replaceState(history.state, "", url);
        }
        useTourStore.setState({ requested: null, centerOpen: false });
      }}>Закрыть</button>
    </aside>
  );
}
