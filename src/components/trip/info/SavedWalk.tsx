"use client";

import { useRef, useState } from "react";
import { ChevronDown, Footprints, ZoomIn, ZoomOut } from "lucide-react";
import { walkDistance } from "@/lib/day-walk";
import type { OfflineWalk } from "@/lib/offline-walk";

export function SavedWalk({ walk, places }: { walk: OfflineWalk; places: { name: string }[] }) {
  const [failed, fail] = useState(false);
  const [large, expand] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const image = !failed && walk.image;
  const minutes = Math.ceil(walk.seconds / 60);
  const time = minutes < 60 ? minutes + " мин" : Math.floor(minutes / 60) + " ч" + (minutes % 60 ? " " + minutes % 60 + " мин" : "");
  const date = new Date(walk.saved).toLocaleString("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

  return (
    <section aria-label="Сохранённый пеший путь" className="space-y-2 rounded-2xl bg-muted/50 p-2.5">
      <div className="flex items-center justify-between gap-1">
        <div>
          <h4 className="flex items-center gap-1 text-sm font-semibold tabular-nums">
            <Footprints className="size-4 text-primary" aria-hidden />
            {walkDistance(walk.meters)} · {time}
          </h4>
          <p className="mt-0.5 text-xs text-muted-foreground">Путь от {date}</p>
        </div>
        <button type="button" className="inline-flex min-h-11 items-center gap-1 rounded-xl border bg-card px-2.5 text-xs font-medium hover:bg-accent"
          onClick={() => {
            expand(!large);
            requestAnimationFrame(() => {
              const view = container.current;
              if (view) view.scrollTo((view.scrollWidth - view.clientWidth) / 2, (view.scrollHeight - view.clientHeight) / 2);
            });
          }} aria-pressed={large}>
          {large ? <ZoomOut className="size-4" aria-hidden /> : <ZoomIn className="size-4" aria-hidden />}
          {large ? "Уменьшить" : "Увеличить"}
        </button>
      </div>
      <div ref={container} tabIndex={large ? 0 : undefined} aria-label={large ? "Прокрутите для просмотра схемы" : undefined}
        className={large
          ? "max-h-[55dvh] w-full overflow-auto overscroll-contain rounded-xl border bg-background"
          : "mx-auto w-full overflow-hidden rounded-xl border bg-background " + (image ? "max-w-[45dvh]" : "max-w-[82dvh]")}>
        <div className={large ? "w-[225%]" : "w-full"}>
          {image ? (
            <img className="block h-auto w-full" width={1200} height={1460} src={image} alt="Улицы и пеший путь между местами плана" onError={() => fail(true)} />
          ) : (
            <svg viewBox="0 0 960 640" className="block w-full" role="img" aria-label="Схема пешего пути без улиц">
              <polyline stroke="currentColor" fill="none" strokeWidth="12" strokeLinecap="round" strokeLinejoin="round" className="text-primary" points={walk.line} />
              {walk.pins.map(([x, y], i) => <g key={i} transform={"translate(" + x + " " + y + ")"}>
                <circle r="35" className="fill-foreground stroke-background" strokeWidth="6" />
                <text y="14" className="fill-background" textAnchor="middle" fontSize="40" fontWeight="bold">{i + 1}</text>
              </g>)}
            </svg>
          )}
        </div>
      </div>
      <div className="text-xs text-muted-foreground [&_a]:underline [&_a]:underline-offset-2">
        {!image && "Схема без улиц · "}
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap</a>
        {image && <>
          {" · "}<a href="https://openfreemap.org/" target="_blank" rel="noopener noreferrer">OpenFreeMap</a>
          {" · "}<a href="https://www.openmaptiles.org/" target="_blank" rel="noopener noreferrer">© OpenMapTiles</a>
        </>}
        {" · Valhalla"}
      </div>
      {!!walk.steps.length && <details className="group rounded-xl border bg-background">
        <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 px-3 text-sm font-medium">
          Как идти по маршруту
          <ChevronDown className="size-4 group-open:rotate-180" aria-hidden />
        </summary>
        <ol className="divide-y border-t px-3">
          {walk.steps.map((step, i) => <li key={i} className="py-2">
            {walk.steps[i - 1]?.legIndex !== step.legIndex &&
              <p className="mb-1 text-xs font-semibold text-primary">К месту {step.legIndex + 2} · {places[step.legIndex + 1]?.name}</p>}
            {step.instruction}
            {step.meters > 0 && <span className="ml-1 inline-block text-xs text-muted-foreground">{walkDistance(step.meters)}</span>}
          </li>)}
        </ol>
      </details>}
    </section>
  );
}
