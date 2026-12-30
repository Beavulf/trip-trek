"use client";

import { clockLabel } from "@/lib/day-schedule";

import {
  CheckCircle2,
  Circle,
  Clock,
  MapPin,
  Navigation,
  Star,
} from "lucide-react";
import { useUpdatePlace } from "@/hooks/use-trip";
import { useTripStore, type TripTab } from "@/lib/trip-store";
import { focusOnMap } from "@/lib/map-bus";
import { CATEGORY_META, type Place } from "@/lib/types";
import { timeLabel } from "@/lib/time-of-day";
import { directionsUrl } from "@/lib/place-links";
import { moneyWhole } from "@/lib/budget/format";
import { toast } from "sonner";
import { cn, haptic } from "@/lib/utils";

interface PlaceRowProps {
  place: Place;
  accentColor: string;
  /** Символ валюты поездки для отображения бюджета места */
  currency?: string;
  /** Слот времени уже назван в заголовке секции дня */
  hideTime?: boolean;
  /** Зритель видит статус, но не меняет его */
  canEdit?: boolean;
  onOpen: () => void;
}

export function PlaceRow({ place, accentColor, currency, hideTime = false, canEdit = true, onOpen }: PlaceRowProps) {
  const update = useUpdatePlace();
  const setActiveTab = useTripStore((s) => s.setActiveTab);
  const meta = CATEGORY_META[place.category];
  const visited = place.status === "visited";
  const isCurrent = place.status === "current";

  const toggle = async () => {
    try {
      await update.mutateAsync({ id: place.id, status: visited ? "planned" : "visited" });
      haptic();
      toast(visited ? "Отмечено как запланировано" : "Посещено! 🎉", {
        description: place.name,
      });
    } catch {
      toast.error("Не удалось обновить статус");
    }
  };

  const showOnMap = () => {
    focusOnMap({ lat: place.lat, lng: place.lng, placeId: place.id });
    setActiveTab("map" as TripTab);
  };

  // У кнопки названия расширенная область на всю строку. Кнопки статуса
  // и навигации выше неё, Enter и Пробел срабатывают только на цели фокуса.
  return (
    <div
      className={cn(
        "flex items-center gap-1 sm:gap-2.5 px-1 sm:px-2.5 py-2 rounded-xl transition-colors group relative",
        visited ? "bg-green-500/5" : isCurrent ? "bg-orange-500/10" : "hover:bg-accent"
      )}
    >
      {/* Левая цветная полоска категории */}
      <div
        className="absolute left-0 inset-y-3 w-0.5 rounded-full"
        style={{ background: visited ? "#22c55e" : isCurrent ? "#f97316" : meta?.color ?? accentColor }}
      />
      {canEdit ? (
        <button
          type="button"
          onClick={toggle}
          disabled={update.isPending}
          className="relative z-10 shrink-0 size-11 disabled:opacity-60 grid place-items-center rounded-xl transition-transform active:scale-90"
          aria-label={visited ? "Отметить как запланированное" : "Отметить посещённым"}
        >
          {visited ? (
            <CheckCircle2 className="size-6 text-green-500" />
          ) : (
            <Circle className={cn("size-6 transition-colors", isCurrent ? "text-orange-500" : "text-muted-foreground group-hover:text-primary")} />
          )}
        </button>
      ) : (
        <span className="shrink-0 ml-1 size-8 grid place-items-center" aria-label={visited ? "Посещено" : "Запланировано"}>
          {visited ? <CheckCircle2 className="size-5 text-green-500" /> : <Circle className="size-5 text-muted-foreground" />}
        </span>
      )}
      <div
        aria-hidden="true"
        className="size-9 rounded-lg hidden sm:grid place-items-center text-lg shrink-0 transition-transform group-hover:scale-110"
        style={{ background: `${meta?.color}22` }}
      >
        {meta?.emoji}
      </div>
      <div className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-2">
        <div className="min-w-0 flex-1">
          {/* Без зачёркивания: в завершённой поездке зачёркнут почти весь маршрут, а его хочется читать.
              Посещённое и так видно по зелёной отметке */}
          <button
            type="button"
            className="block w-full text-left text-sm font-semibold leading-snug break-words after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-primary"
            onClick={onOpen}
          >
            <span className="mr-1 sm:hidden" aria-hidden="true">{meta?.emoji}</span>
            {place.startMinute != null && <span className="mr-1.5 font-semibold tabular-nums text-primary">{clockLabel(place.startMinute)}</span>}
            <span>{place.name}</span>
          </button>
          {/* Адрес */}
          {place.address && (
            <div className="flex items-start gap-1 text-xs text-muted-foreground mt-1">
              <MapPin className="size-3 mt-px shrink-0" aria-hidden="true" />
              <span className="truncate">{place.address}</span>
            </div>
          )}
          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground mt-0.5 flex-wrap">
            {isCurrent && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide text-orange-600 bg-orange-500/15">
                <span className="relative flex size-1.5" aria-hidden="true">
                  <span className="absolute inline-flex size-full rounded-full bg-orange-500 opacity-75 animate-ping" />
                  <span className="relative inline-flex size-1.5 rounded-full bg-orange-500" />
                </span>
                Сейчас
              </span>
            )}
            {place.timeOfDay && !hideTime && (
              <span className="flex items-center gap-0.5"><Clock className="size-3" aria-hidden="true" /> {timeLabel(place.timeOfDay)}</span>
            )}
            {place.budget ? (
              <span className="tabular-nums">{moneyWhole(currency ?? "$", place.budget)}</span>
            ) : null}
            {place.rating ? <span className="flex items-center gap-0.5 text-amber-500"><Star className="size-2.5 fill-current" /> {place.rating}</span> : null}
          </div>
        </div>
        <div className="flex items-center gap-1 -ml-2.5 -mb-1.5 sm:m-0">
          <a
            href={directionsUrl(place)}
            target="_blank"
            rel="noopener noreferrer"
            title="Как добраться"
            aria-label="Как добраться"
            className="relative z-10 h-11 min-w-11 rounded-lg flex items-center justify-center gap-1.5 px-2 text-xs text-primary hover:bg-accent transition-colors"
          >
            <Navigation className="size-4" /> <span className="hidden min-[360px]:inline sm:hidden">Как добраться</span>
          </a>
          <button
            type="button"
            onClick={showOnMap}
            title="Показать на карте поездки"
            aria-label="Показать на карте поездки"
            className="relative z-10 h-11 min-w-11 rounded-lg flex items-center justify-center gap-1.5 px-2 text-xs text-muted-foreground hover:text-primary hover:bg-accent transition-[color,background-color,transform] active:scale-90"
          >
            <MapPin className="size-4" /> <span className="hidden min-[360px]:inline sm:hidden">На карте</span>
          </button>
        </div>
      </div>
    </div>
  );
}
