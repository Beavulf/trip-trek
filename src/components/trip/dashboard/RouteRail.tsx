"use client";

import { useEffect, useRef } from "react";
import { CalendarDays, ChevronRight } from "lucide-react";
import type { TripSummary } from "@/lib/types";
import { cn, plural } from "@/lib/utils";
import { formatTripDate } from "@/lib/trip-days";

interface RouteRailProps {
  trip: TripSummary;
  dayNumber: number;
  isAfter: boolean;
  onOpen: (day: number | null) => void;
}

export function RouteRail({ trip, dayNumber, isAfter, onOpen }: RouteRailProps) {
  const railRef = useRef<HTMLDivElement>(null);
  const focusDay = isAfter ? 0 : dayNumber;
  const hasCurrent = trip.days.some((day) => day.dayNumber === focusDay);

  useEffect(() => {
    const rail = railRef.current;
    const current = rail?.querySelector<HTMLElement>('[aria-current="step"]');
    if (!rail || !current) return;
    // Прокручиваем только ленту. scrollIntoView уводил бы страницу от ближайшей точки.
    rail.scrollLeft = current.offsetLeft - (rail.clientWidth - current.offsetWidth) / 2;
  }, [focusDay, hasCurrent]);

  if (!trip.days.length) return null;
  return (
    <section className="rounded-2xl border bg-card px-4 pb-4 sm:px-5">
      <div className="flex items-center justify-between gap-2 py-2">
        <h2 className="flex items-center gap-2 font-semibold">
          <CalendarDays className="hidden size-4 text-primary sm:block" aria-hidden /> Маршрут по дням
        </h2>
        <button type="button" onClick={() => onOpen(null)} className="flex min-h-11 shrink-0 items-center gap-1 text-sm font-medium text-primary hover:underline">
          Все дни <ChevronRight className="size-4" aria-hidden />
        </button>
      </div>
      <div ref={railRef} className="relative -mx-1 flex gap-2 overflow-x-auto px-1 py-1 no-scrollbar">
        {trip.days.map((d) => {
          const isCurrent = d.dayNumber === focusDay;
          const showVisits = isCurrent || d.dayNumber < dayNumber || isAfter;
          const meta = d.placesCount === 0 ? "Нет мест" : showVisits
            ? d.visitedCount + " из " + d.placesCount
            : d.placesCount + " " + plural(d.placesCount, "место", "места", "мест");
          const date = formatTripDate(d.date);
          return (
            <button key={d.id} type="button" onClick={() => onOpen(d.dayNumber)}
              className={cn("w-28 shrink-0 rounded-xl px-3 py-2.5 text-left text-xs transition-colors",
                isCurrent ? "bg-primary text-primary-foreground" : "bg-muted/70 hover:bg-accent")}
              aria-current={isCurrent ? "step" : undefined}
              aria-label={["День " + d.dayNumber, date, isCurrent && "сегодня", d.city, meta].filter(Boolean).join(", ")}
            >
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2 rounded-full" style={{ background: isCurrent ? "currentColor" : d.accentColor ?? "var(--primary)" }} />
                {isCurrent ? "Сегодня" : date}
              </span>
              <span className="my-1 block truncate text-sm font-semibold">{d.city && d.city !== "Не задан" ? d.city : "День " + d.dayNumber}</span>
              <span className={cn("tabular-nums", !isCurrent && "text-muted-foreground")}>{meta}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
