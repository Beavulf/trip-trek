"use client";

import { CheckCircle2, ChevronRight, Circle, Navigation } from "lucide-react";
import { useUpdatePlace } from "@/hooks/use-trip";
import { type Day, type Place } from "@/lib/types";
import { toast } from "sonner";
import { cn, haptic } from "@/lib/utils";
import { clockLabel } from "@/lib/day-schedule";
import { daySections, timeLabel } from "@/lib/time-of-day";
import { directionsUrl } from "@/lib/place-links";
import { moneyWhole } from "@/lib/budget/format";

import { PlaceActions } from "./RoadActions";

interface TodayListProps {
  currentDay: Day;
  nextPlaceId?: string;
  sym: string;
  canEdit: boolean;
  onOpen: () => void;
}

export function TodayList({ currentDay, nextPlaceId, sym, canEdit, onOpen }: TodayListProps) {
  const places = daySections(currentDay.places).flatMap((s) => s.places);
  const visited = places.filter((p) => p.status === "visited");
  // Не дублируем ближайший адрес во второй карточке. Посещённые места остаются доступны для исправления.
  const ordered = [...places.filter((p) => p.status !== "visited"), ...visited];

  return (
    <section className="rounded-2xl border bg-card px-3 pb-2 sm:px-4">
      <div className="flex items-center justify-between gap-2 px-1 py-2">
        <h2 className="text-base font-semibold">Сегодня в плане</h2>
        <button type="button" onClick={onOpen} aria-label="Открыть сегодняшний день в маршруте"
          className="inline-flex min-h-11 shrink-0 items-center gap-1 text-sm font-medium text-muted-foreground hover:text-primary">
          {visited.length} из {places.length} <ChevronRight className="size-4" aria-hidden />
        </button>
      </div>
      <ul className="divide-y divide-border/70">
        {ordered.map((p) => (
          <TodayRow key={p.id} place={p} next={p.id === nextPlaceId} sym={sym} canEdit={canEdit} onOpen={onOpen} />
        ))}
      </ul>
    </section>
  );
}

interface RowProps extends Pick<TodayListProps, "sym" | "canEdit" | "onOpen"> {
  place: Place;
  next: boolean;
}

function TodayRow({ place, next, sym, canEdit, onOpen }: RowProps) {
  const update = useUpdatePlace();
  const visited = place.status === "visited";
  const detail = [
    next ? "Следующее место" : "",
    place.startMinute != null ? clockLabel(place.startMinute) : timeLabel(place.timeOfDay),
    place.budget ? moneyWhole(sym, place.budget) : "",
  ].filter(Boolean).join(" · ");

  const toggle = async () => {
    try {
      await update.mutateAsync({ id: place.id, status: visited ? "planned" : "visited" });
      haptic();
      toast(visited ? "Возвращено в план" : "Отмечено как посещённое", { description: place.name });
    } catch {
      toast.error("Не удалось обновить статус", { description: "Проверьте подключение и повторите попытку." });
    }
  };

  const Status = visited ? CheckCircle2 : Circle;
  return (
    <li className={cn(next && "rounded-xl border-none bg-primary/[0.065] py-1")}>
      <div className="flex items-center gap-1 sm:gap-2">
      {canEdit ? (
        <button
          type="button"
          onClick={toggle}
          disabled={update.isPending}
          className="grid size-11 shrink-0 place-items-center rounded-xl transition-colors hover:bg-primary/10 disabled:opacity-60"
          aria-label={(visited ? "Вернуть в план — " : "Отметить посещённым — ") + place.name}
        >
          <Status className={cn("size-[22px]", visited ? "text-emerald-600 dark:text-emerald-400" : next ? "text-primary" : "text-muted-foreground")} />
        </button>
      ) : (
        <span className="grid w-9 shrink-0 place-items-center">
          <Status className={cn("size-4", visited ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground")} aria-hidden />
          <span className="sr-only">{visited ? "Посещено" : "В плане"}</span>
        </span>
      )}
      <button
        type="button"
        onClick={onOpen}
        className="min-h-12 min-w-0 flex-1 rounded-lg py-3 text-left [overflow-wrap:anywhere] hover:text-primary"
      >
        {detail && <span className={cn("mb-0.5 block text-xs", next ? "font-semibold text-primary" : "text-muted-foreground")}>{detail}</span>}
        <span className={cn("block text-sm font-medium leading-snug", next && "text-base font-semibold", visited && "text-muted-foreground line-through")}>
          {place.name}
        </span>
        {next && place.address && <span className="mt-1 block text-xs text-muted-foreground">{place.address}</span>}
      </button>
      {!next && (place.lat !== 0 || place.lng !== 0) && (
        <a
          href={directionsUrl(place)}
          target="_blank"
          rel="noopener noreferrer"
          className={cn("mr-1 grid size-11 shrink-0 place-items-center rounded-xl transition-colors",
            next ? "bg-primary text-primary-foreground hover:bg-primary/90" : "text-muted-foreground hover:bg-accent hover:text-primary")}
          title="Как добраться"
          aria-label={"Как добраться — " + place.name}
        >
          <Navigation className="size-[18px]" aria-hidden />
        </a>
      )}
      </div>
      {next && <PlaceActions place={place} />}
    </li>
  );
}
