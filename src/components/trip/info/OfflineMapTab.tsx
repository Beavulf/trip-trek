"use client";

import { WifiOff } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { useCurrentTripId } from "@/hooks/trip/trip-id";
import { useTodayKey } from "@/hooks/use-today-key";
import { useTripStore } from "@/lib/trip-store";
import { TravelPackCard } from "./TravelPackCard";

// Этот экран входит в основную оболочку вместе со справкой. При первом запуске
// без сети браузеру не придётся искать Leaflet или собирать тайлы из кэша.
export function OfflineMapTab() {
  const tripId = useCurrentTripId();
  const { data: session } = useAuth();
  const userId = session?.user?.id;
  const day = useTripStore(s => s.selectedDay);
  const today = useTodayKey();
  return <section data-section="map" className="mx-auto max-w-2xl space-y-3 pb-20">
    <h1 className="flex items-center gap-2 text-base font-semibold">
      <WifiOff className="size-4 text-muted-foreground" aria-hidden />Карта без сети
    </h1>
    {tripId && userId
      ? <TravelPackCard key={tripId + ":" + userId} map="tab" initialDay={day} tripId={tripId} userId={userId}
          canEdit={false} online={false} today={today} />
      : <p className="text-sm text-muted-foreground">Откройте поездку с интернетом и сохраните её на устройстве.</p>}
    <button type="button" onClick={() => useTripStore.getState().setActiveTab("info")}
      className="min-h-11 rounded-xl border px-3 text-sm font-medium hover:bg-muted">
      Справка и чек-лист
    </button>
  </section>;
}
