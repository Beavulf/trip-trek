"use client";

import { ChevronLeft, ChevronRight, Navigation, X, Footprints, Check, BedDouble, Route } from "lucide-react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { useUpdatePlace } from "@/hooks/trip/use-places";
import { type Lodging } from "@/lib/lodging";
import type { DayRoad } from "@/hooks/trip/use-day-road";
import { durationLabel, type RoadPlan } from "@/lib/walking-plan";
import { walkDistance } from "@/lib/day-walk";
import type { Day, Place } from "@/lib/types";
import { timeLabel } from "@/lib/time-of-day";
import { directionsUrl } from "@/lib/place-links";
import { MAP_CREDIT } from "@/lib/map-layers";

interface Props {
  road: DayRoad;
  days: Day[];
  day: Day;
  places: Place[];
  index: number;
  fullscreen: boolean;
  onDay: (day: Day) => void;
  onPlace: (p: Place) => void;
  onDetails: (p: Place) => void;
  onExit: () => void;
  canEdit: boolean;
  onRoad: (plan: RoadPlan) => void;
  home?: Lodging;
  offline: ReactNode;
}

const arrow = "size-11 shrink-0 grid place-items-center rounded-xl hover:bg-muted active:bg-accent disabled:opacity-30 disabled:pointer-events-none";

export function WalkControls({ road, days, day, places, index, fullscreen, onDay, onPlace, onDetails, onExit, canEdit, home, onRoad, offline }: Props) {
  const update = useUpdatePlace();
  const pos = days.findIndex(d => d.id === day.id);
  const place = places[index];
  const previous = road.legs[index - 1];
  const roadText = road.complete ? walkDistance(road.meters) + " · " + durationLabel(Math.ceil(road.seconds / 60)) :
    road.count ? "Переходы по улицам " + road.count + " из " + road.legs.length :
    road.legs.length ? "Путь по улицам" : "";
  const slot = timeLabel(place.timeOfDay);
  const next = places[index + 1];
  const canVisit = canEdit && place.status !== "visited";
  function mark() {
    if (!canVisit || update.isPending) return;
    update.mutate({id: place.id, status: "visited"}, {
      onSuccess: () => toast.success("Отмечено в плане поездки"),
      onError: e => toast.error(e.message),
    });
  }
  return (
    <>
      <div className="absolute z-[600] inset-x-2 top-2 flex gap-2 justify-center">
        <div className="flex items-center rounded-2xl bg-card border shadow-md max-w-sm min-w-0 flex-1">
          <button type="button" className={arrow} aria-label="Предыдущий день с местами" disabled={!days[pos - 1]} onClick={() => onDay(days[pos - 1])}>
            <ChevronLeft className="size-5" aria-hidden />
          </button>
          <div className="flex-1 min-w-0 text-center text-sm font-semibold truncate" aria-live="polite">
            День {day.dayNumber} · {day.city}
            {roadText && <span className="block text-[11px] font-medium text-muted-foreground tabular-nums">{roadText}</span>}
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
      <section aria-label="Прогулка по местам" className="map-walk-controls absolute z-[620] bottom-2 inset-x-2 mx-auto max-h-[52%] max-w-md overflow-y-auto overscroll-contain rounded-2xl border bg-card px-2 py-1 shadow-lg">
        <div className="flex items-center gap-1">
          <button type="button" className={arrow} aria-label="Предыдущее место" disabled={!index} onClick={() => onPlace(places[index - 1])}>
            <ChevronLeft className="size-5" aria-hidden />
          </button>
          <button type="button" className="flex-1 min-w-0 py-1 min-h-11 text-center hover:bg-muted rounded-xl" onClick={() => onDetails(place)}>
            <span className="block text-xs text-muted-foreground" aria-live="polite">
              Место {index + 1} из {places.length}{slot && " · " + slot}
            </span>
            <span className="block text-base font-semibold truncate" title={place.name}>{place.name}</span>
            {place.address && <span className="block truncate text-xs text-muted-foreground" dir="auto">{place.address}</span>}
          </button>
          <button type="button" aria-label="Следующее место" disabled={!places[index + 1]} onClick={() => onPlace(places[index + 1])}
            className={arrow + " bg-primary/10 text-primary"}>
            <ChevronRight className="size-5" aria-hidden />
          </button>
        </div>
        <div className="flex items-center gap-1">
          <button type="button" className="flex min-h-11 flex-1 items-center justify-center gap-1 rounded-xl bg-primary px-2 text-sm font-semibold text-primary-foreground"
            onClick={() => onRoad({day, destination: place, origin: places[index-1]})}>
            <Footprints className="size-4" aria-hidden />Пешком
          </button>
          {canEdit && <button type="button" className="flex min-h-11 items-center gap-1 rounded-xl px-2 text-xs font-semibold hover:bg-muted disabled:opacity-65"
            onClick={mark} disabled={!canVisit || update.isPending} title="Отметить в плане поездки">
            <Check className="size-4" aria-hidden />{canVisit ? "На месте" : "Посещено"}
          </button>}
          {next && <button type="button" onClick={() => onPlace(next)} className="min-h-11 rounded-xl px-2 text-xs font-semibold hover:bg-muted">Пропустить</button>}
        </div>
        <div className="no-scrollbar flex items-center gap-1 overflow-x-auto text-xs font-medium [&>*]:shrink-0">
          {road.whole && <button type="button" className="flex min-h-11 items-center gap-1 rounded-lg px-2 font-semibold text-primary hover:bg-muted"
            onClick={() => onRoad({day, destination: places[places.length-1], allDay:true})}>
            <Route className="size-4" aria-hidden />Весь день
          </button>}
          {home && home.lat != null && home.lng != null &&
            <button type="button" className="inline-flex min-h-11 items-center gap-1 rounded-lg px-2 hover:bg-muted"
              onClick={() => onRoad({ day, origin: place, destination: { name: home.nameLocal || home.name,
                address: home.address, lat: home.lat!, lng: home.lng! } })}>
              <BedDouble className="size-4" aria-hidden />К жилью
            </button>}
          {offline}
          <a className="inline-flex min-h-11 items-center gap-1 rounded-lg px-2 hover:bg-muted"
            aria-label={`Как добраться до «${place.name}»`} href={directionsUrl(place)} target="_blank" rel="noopener noreferrer">
            <Navigation className="size-4" aria-hidden />Навигатор
          </a>
        </div>
        {road.legs.length > 0 && <div role="status" data-day-route className="px-2 pb-1 text-[11px] leading-4 text-muted-foreground">
          {previous && <div className="font-medium text-foreground">От предыдущего места · {walkDistance(previous.meters)} · {durationLabel(Math.ceil(previous.seconds / 60))}</div>}
          {road.message && <span>{road.message} </span>}
          {road.retry && <button type="button" className="inline-flex py-1 font-semibold text-primary" onClick={road.retry}>Повторить расчёт</button>}
          {road.count > 0 && !road.complete && <span>Часть пути без линии. Проверьте переходы в навигаторе. </span>}
          {road.warning && <span>{road.warning} </span>}
          {road.count > 0 && <span className="whitespace-nowrap">Valhalla · <a target="_blank" rel="noopener noreferrer" href="https://www.openstreetmap.org/copyright" className="underline">© OpenStreetMap</a></span>}
        </div>}
        {fullscreen && <div className="mt-1 text-[10px] text-right text-muted-foreground">{MAP_CREDIT}</div>}
      </section>
    </>
  );
}
