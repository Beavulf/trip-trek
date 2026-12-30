"use client";

import { ChevronLeft, ChevronRight, Navigation, X } from "lucide-react";
import { legMeters, walkDistance, walkDuration } from "@/lib/day-walk";
import type { Day, Place } from "@/lib/types";
import { timeLabel } from "@/lib/time-of-day";
import { directionsUrl } from "@/lib/place-links";
import { MAP_CREDIT } from "@/lib/map-layers";

interface Props {
  days: Day[];
  day: Day;
  places: Place[];
  index: number;
  fullscreen: boolean;
  onDay: (day: Day) => void;
  onPlace: (p: Place) => void;
  onDetails: (p: Place) => void;
  onExit: () => void;
}

const arrow = "size-11 shrink-0 grid place-items-center rounded-xl hover:bg-muted active:bg-accent disabled:opacity-30 disabled:pointer-events-none";

export function WalkControls({ days, day, places, index, fullscreen, onDay, onPlace, onDetails, onExit }: Props) {
  const pos = days.findIndex(d => d.id === day.id);
  const place = places[index];
  const distance = index > 0 ? legMeters(places[index - 1], place) : null;
  const slot = timeLabel(place.timeOfDay);
  return (
    <>
      <div className="absolute z-[600] inset-x-2 top-2 flex gap-2 justify-center">
        <div className="flex items-center rounded-2xl bg-card border shadow-md max-w-sm min-w-0 flex-1">
          <button type="button" className={arrow} aria-label="Предыдущий день с местами" disabled={!days[pos - 1]} onClick={() => onDay(days[pos - 1])}>
            <ChevronLeft className="size-5" aria-hidden />
          </button>
          <div className="flex-1 min-w-0 text-center text-sm font-semibold truncate" aria-live="polite">
            День {day.dayNumber} · {day.city}
          </div>
          <button type="button" className={arrow} aria-label="Следующий день с местами" disabled={!days[pos + 1]} onClick={() => onDay(days[pos + 1])}>
            <ChevronRight className="size-5" aria-hidden />
          </button>
        </div>
        <button type="button" aria-label="Завершить прогулку" title="Завершить прогулку" onClick={onExit}
          className="shrink-0 size-11 rounded-full border shadow-md bg-card hover:bg-accent grid place-items-center">
          <X className="size-5" aria-hidden />
        </button>
      </div>
      <section aria-label="Прогулка по местам" className="absolute z-[600] bottom-[max(0.5rem,env(safe-area-inset-bottom))] inset-x-2 mx-auto max-w-md rounded-2xl border bg-card p-2 shadow-lg">
        <div className="flex items-center gap-1">
          <button type="button" className={arrow} aria-label="Предыдущее место" disabled={!index} onClick={() => onPlace(places[index - 1])}>
            <ChevronLeft className="size-5" aria-hidden />
          </button>
          <button type="button" className="flex-1 min-w-0 py-1 min-h-11 text-center hover:bg-muted rounded-xl" onClick={() => onDetails(place)}>
            <span className="block text-xs text-muted-foreground" aria-live="polite">
              Место {index + 1} из {places.length}{slot && " · " + slot}
            </span>
            <span className="block text-sm font-semibold truncate" title={place.name}>{place.name}</span>
          </button>
          <button type="button" aria-label="Следующее место" disabled={!places[index + 1]} onClick={() => onPlace(places[index + 1])}
            className={arrow + " bg-primary/10 text-primary"}>
            <ChevronRight className="size-5" aria-hidden />
          </button>
        </div>
        <div className="mt-1 flex items-center justify-between gap-2 px-1">
          <span className="text-xs leading-snug text-muted-foreground min-w-0">
            {distance == null ? "Начало маршрута" : <>
              <span className="block">{walkDistance(distance)} по прямой от предыдущего места</span>
              {distance < 4000 ? walkDuration(distance) : "Проверьте транспорт"}
            </>}
          </span>
          <a className="shrink-0 inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-primary text-primary-foreground px-3 text-xs font-semibold"
            aria-label={`Как добраться до «${place.name}»`} href={directionsUrl(place)} target="_blank" rel="noopener noreferrer">
            <Navigation className="size-4" aria-hidden />Как добраться
          </a>
        </div>
        {fullscreen && <div className="mt-1 text-[10px] text-right text-muted-foreground">{MAP_CREDIT}</div>}
      </section>
    </>
  );
}
