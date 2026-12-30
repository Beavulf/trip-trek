"use client";

import { useLayoutEffect, useRef, useState } from "react";
import {
  ArrowLeft, ChevronDown, ChevronUp, ListPlus, MapPin, Navigation, Search, Star, X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { MAP_CREDIT } from "@/lib/map-layers";
import { directionsUrl } from "@/lib/place-links";
import { inMainlandChina } from "@/lib/mainland-china";
import type { MapLocation } from "@/lib/map-location";
import type { ExploreStateView, ExploreTarget } from "@/hooks/trip/use-explore";
import { ExploreResults, FriendVotes } from "./ExploreResults";
import { ExploreCopy, ExploreDetails, exploreTarget, locationText } from "./ExploreDetails";

interface Props {
  explore: ExploreStateView;
  point: MapLocation;
  canEdit: boolean;
  onClose: () => void;
  onAddIdea: (target: ExploreTarget) => void;
  onAddPlace: (target: ExploreTarget) => void;
  fullscreen?: boolean;
  onWalk?: (target: ExploreTarget) => void;
}

const iconButton = "inline-grid size-10 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground active:bg-accent";
const action = "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl text-xs font-semibold transition-colors";
const secondary = action + " bg-muted text-foreground hover:bg-accent active:bg-accent";
const primary = action + " bg-primary text-primary-foreground hover:bg-primary/90 active:bg-primary/80";

function Actions({ target, canEdit, onAddIdea, onAddPlace, onWalk, search }: Pick<Props, "canEdit" | "onAddIdea" | "onAddPlace" | "onWalk"> & {
  target: ExploreTarget; search?: () => void;
}) {
  const mainland = inMainlandChina(target.lat, target.lng);
  const map = mainland ? "Amap" : "Google Карты";
  const directions = directionsUrl({ lat: target.lat, lng: target.lng, name: target.name || "Метка" });
  return (
    <div className={cn("grid shrink-0 gap-1.5", search ? "grid-cols-2" : canEdit && "grid-cols-[1fr_0.85fr_1.15fr]")}>
      {search && (
        <button type="button" className={primary} onClick={search}>
          <Search className="size-4" aria-hidden />Что рядом
        </button>
      )}
      {onWalk ? <button type="button" className={search ? secondary : primary} onClick={() => onWalk(target)}>
        <Navigation className="size-4" aria-hidden />Пешком
      </button> : <a className={search ? secondary : primary} href={directions} target="_blank" rel="noopener noreferrer"
        title={`Как добраться · ${map}`} aria-label={`Как добраться · ${map}`}>
        <Navigation className="size-4" aria-hidden />
        {mainland ? "В Amap" : search || !canEdit ? "Как добраться" : "В путь"}
      </a>}
      {canEdit && <>
        <button type="button" className={secondary} onClick={() => onAddIdea(target)}>
          <Star className="size-4" aria-hidden />В идеи
        </button>
        <button type="button" className={secondary} onClick={() => onAddPlace(target)}>
          <ListPlus className="size-4" aria-hidden />В маршрут
        </button>
      </>}
    </div>
  );
}

function SearchPanel(props: Props & { expanded: boolean; toggle: () => void }) {
  const { explore, onClose } = props;
  const { selected } = explore;
  const start = useRef<number | null>(null);
  const back = useRef<HTMLButtonElement>(null);
  const previous = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    // Возвращаем фокус клавиатуры на ту же строку, не сдвигая страницу.
    if (!previous.current) return;
    if (selected) back.current?.focus({ preventScroll: true });
    else {
      previous.current.focus({ preventScroll: true });
      previous.current = null;
    }
  }, [selected]);
  return (
    <>
      <div className="relative flex shrink-0 items-center gap-0.5 px-1 py-0.5">
        <button type="button" ref={back} className={iconButton} aria-label={selected ? "К списку мест" : "К выбранной точке"} onClick={explore.back}>
          <ArrowLeft className="size-[18px]" aria-hidden />
        </button>
        <h3 className="flex h-10 flex-1 touch-none select-none flex-col items-start justify-center px-1 text-sm font-bold md:touch-auto"
          onPointerDown={event => {
            if (!event.isPrimary || matchMedia("(min-width: 768px)").matches) return;
            start.current = event.clientY;
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerUp={event => {
            if (!event.isPrimary || start.current === null) return;
            const shift = event.clientY - start.current;
            start.current = null;
            if (props.expanded ? shift > 24 : shift < -24) props.toggle();
          }}
          onPointerCancel={() => { start.current = null; }}>
          <span className="absolute left-1/2 top-1 h-1 w-8 -translate-x-1/2 rounded-full bg-muted-foreground/30 md:hidden" aria-hidden />
          {selected ? "О месте" : "Что рядом"}
          {selected && <FriendVotes count={explore.friendVotes?.get(selected.id)} />}
        </h3>
        <button type="button" className={cn(iconButton, "md:hidden")}
          aria-expanded={props.expanded} aria-label={props.expanded ? "Уменьшить панель" : "Развернуть панель"}
          onClick={props.toggle}>
          {props.expanded ? <ChevronDown className="size-5" aria-hidden /> : <ChevronUp className="size-5" aria-hidden />}
        </button>
        <button type="button" className={iconButton} aria-label="Закрыть поиск рядом" onClick={onClose}>
          <X className="size-[18px]" aria-hidden />
        </button>
      </div>
      {/* Список остаётся на месте под карточкой. При возврате не сбрасываются ни
          прокрутка результатов, ни положение ленты категорий. */}
      <div className="relative min-h-0 flex-1">
        <div className={cn("absolute inset-0 flex flex-col", selected && "invisible pointer-events-none")} inert={!!selected}>
          <ExploreResults explore={explore} onKeyboardSelect={button => { previous.current = button; }} />
        </div>
        {selected && (
          <div className="absolute inset-0 flex flex-col motion-safe:animate-in motion-safe:fade-in-80 motion-safe:duration-100" key={selected.id}>
            <ExploreDetails place={selected} stale={explore.stale} number={explore.points.findIndex(p => p.id === selected.id) + 1} />
            <div className="shrink-0 border-t p-2">
              <Actions {...props} target={exploreTarget(selected)} />
            </div>
          </div>
        )}
      </div>
    </>
  );
}

export function ExplorePanel(props: Props) {
  return <Panel key={props.explore.key} {...props} />;
}

function Panel(props: Props) {
  const { point, explore, onClose, fullscreen } = props;
  const [expanded, setExpanded] = useState(false);
  const vector = explore.searching && (explore.openFreeMap || explore.selected?.id.startsWith("ofm/"));
  return (
    <section aria-label="Выбранная точка на карте" data-map-overlay="" data-explore-panel=""
      className={cn(
        "absolute inset-x-1.5 bottom-1.5 z-[650] flex flex-col overflow-hidden rounded-[1.25rem] border bg-card text-card-foreground shadow-xl motion-safe:animate-in motion-safe:fade-in-80",
        "md:inset-x-auto md:bottom-auto md:left-3 md:top-3 md:w-[352px]",
        explore.searching ? [
          expanded ? "h-[75%]" : explore.selected ? "h-[min(60%,27rem)]" : "h-[56%]",
          "min-h-[min(300px,70%)] md:h-[min(33rem,calc(100%_-_1.5rem))] motion-safe:transition-[height] motion-safe:duration-200",
        ] : "max-h-[80%]",
      )}>
      {explore.searching ? <SearchPanel {...props} expanded={expanded} toggle={() => setExpanded(!expanded)} /> : (
        <div className="overflow-y-auto overscroll-contain p-2.5 pt-1.5">
          <div className="mb-1.5 flex items-center gap-2">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
              <MapPin className="size-5" aria-hidden />
            </span>
            <ExploreCopy label="Скопировать координаты" value={locationText(point)} className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-left">
              <span className="min-w-0">
                <span className="block truncate text-sm font-bold">Выбранная точка</span>
                <span className="block text-xs tabular-nums text-muted-foreground">{locationText(point)}</span>
              </span>
            </ExploreCopy>
            <button type="button" className={iconButton} aria-label="Убрать выбранную точку" onClick={onClose}>
              <X className="size-[18px]" aria-hidden />
            </button>
          </div>
          <Actions {...props} target={{ lat: point.lat, lng: point.lng }} search={explore.search} />
        </div>
      )}
      {vector ? (
        <div className="shrink-0 px-2 py-1 text-center text-[10px] text-muted-foreground [&_a]:underline [&_a]:underline-offset-2">
          <a target="_blank" rel="noopener noreferrer" href="https://openfreemap.org/">OpenFreeMap</a>
          {" · "}<a target="_blank" rel="noopener noreferrer" href="https://www.openmaptiles.org/">© OpenMapTiles</a>
          {" · "}<a target="_blank" rel="noopener noreferrer" href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a>
          {fullscreen && <span className="md:hidden">{MAP_CREDIT.replace("OpenStreetMap", "")}</span>}
        </div>
      ) : fullscreen && <div className="shrink-0 px-3 pb-1 text-right text-[10px] text-muted-foreground md:hidden">{MAP_CREDIT}</div>}
    </section>
  );
}
