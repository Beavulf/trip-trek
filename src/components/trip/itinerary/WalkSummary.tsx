"use client";

import { useQuery } from "@tanstack/react-query";
import { useCurrentTripId } from "@/hooks/trip/trip-id";
import { walkingQuery } from "@/hooks/trip/use-walking-route";
import { durationLabel } from "@/lib/walking-plan";
import { ChevronDown, Footprints } from "lucide-react";
import { dayWalk, walkDistance, walkDuration } from "@/lib/day-walk";
import type { Place } from "@/lib/types";

export function WalkSummary({ places, number, onStart }: { places: Place[]; number: number; onStart: () => void }) {
  // Карточки не запускают маршрутизатор для каждого дня. Подхватываем
  // уже построенный путь, только если порядок и координаты ещё совпадают.
  const tripId = useCurrentTripId();
  const { data: path } = useQuery({ ...walkingQuery(tripId, places), enabled: false });
  const overview = dayWalk(places);
  const hint = overview?.suggestion;
  const tip = overview?.busy ? "Плотный план" : hint ? `Можно сократить на ${walkDistance(hint.saved)}` : "";
  return (
    <div className="flex items-start gap-1.5" data-walk-summary>
      {overview && (
        <details className="group min-w-0 flex-1 text-xs">
          <summary className="list-none [&::-webkit-details-marker]:hidden flex items-center justify-between gap-1 cursor-pointer min-h-11 rounded-xl hover:bg-muted py-1 px-1.5">
            <span>
              <span className="block font-semibold tabular-nums">{path ? walkDistance(path.meters) + " по улицам" : walkDistance(overview.distance) + " по прямой"}</span>
              <span className="block text-muted-foreground mt-0.5">
                {path ? durationLabel(Math.ceil(path.seconds / 60)) + " пешком" : overview.transport ? "Проверьте транспорт" : walkDuration(overview.distance)}
              </span>
              {!path && tip && <span className="block mt-0.5 font-semibold text-primary">{tip}</span>}
            </span>
            <ChevronDown className="shrink-0 size-4 text-muted-foreground group-open:rotate-180" aria-hidden />
          </summary>
          <div className="px-1.5 py-1 space-y-1.5 text-muted-foreground leading-relaxed [overflow-wrap:anywhere]">
            {path ? <p>Время в пути без остановок по данным Valhalla и OpenStreetMap. {path.warning}</p> :
              <p>Сумма отрезков между местами. Оценка для скорости 4,5 км/ч без остановок. По улицам путь может быть длиннее.</p>}
            {!path && overview.transport && <p>Самый длинный отрезок — {walkDistance(overview.longest)}.</p>}
            {overview.busy && <p>Заложите время на отдых или перенесите часть мест на другой день.</p>}
            {!path && hint && <p>Если поменять местами «{hint.first}» и «{hint.second}», путь по прямой станет короче на {walkDistance(hint.saved)}. Учитывайте время работы и билеты.</p>}
          </div>
        </details>
      )}
      <button
        type="button"
        onClick={onStart}
        aria-label={`Прогулка по местам дня ${number}`}
        className="shrink-0 min-h-11 rounded-xl inline-flex items-center gap-1.5 px-3 text-xs font-semibold bg-primary/10 text-primary hover:bg-primary/15 transition-colors"
      >
        <Footprints className="size-4" aria-hidden />
        <span>Прогулка{overview && !path && <span className="block text-[10px] font-medium">По улицам · Valhalla</span>}</span>
      </button>
    </div>
  );
}
