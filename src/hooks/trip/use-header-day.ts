"use client";

import { useTripStore } from "@/lib/trip-store";
import type { useTrip } from "@/hooks/use-trip";

// Одинаковый день в логотипе на компьютере и в переключателе на телефоне.
// На других вкладках возвращаемся к сегодняшнему дню поездки.
export function useHeaderDay(trip: ReturnType<typeof useTrip>["data"]) {
  const selected = useTripStore(s => s.activeTab === "itinerary" ? s.selectedDay : null);
  return trip && selected && selected > 0 && selected <= trip.settings.totalDays
    ? selected : trip?.currentDayNumber ?? 0;
}
