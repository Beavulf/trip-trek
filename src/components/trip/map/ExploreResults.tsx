"use client";

import { useRef } from "react";
import {
  ArrowRight, ChevronRight, CircleAlert, Coffee, Grid2X2, HeartPulse, Landmark, LoaderCircle,
  MapPin, SearchX, ShoppingBag, TrainFront, Trees, UsersRound, WalletCards, WifiOff, type LucideIcon,
} from "lucide-react";
import { cn, plural } from "@/lib/utils";
import { walkDistance } from "@/lib/day-walk";
import type { NearbyCategory } from "@/lib/nearby-places";
import { EXPLORE_RADII, type ExploreStateView } from "@/hooks/trip/use-explore";
import { ExploreBadge } from "./ExploreDetails";

const categories: [NearbyCategory, string, LucideIcon][] = [
  ["all", "Все", MapPin], ["food", "Поесть", Coffee], ["sight", "Посмотреть", Landmark],
  ["park", "Прогуляться", Trees], ["useful", "По делу", WalletCards],
  ["shopping", "Покупки", ShoppingBag], ["transport", "Транспорт", TrainFront], ["health", "Здоровье", HeartPulse],
];

const radiusText = (r: number) => r === 2000 ? "2 км" : `${r} м`;

export function FriendVotes({ count }: { count?: number }) {
  if (!count || count < 1) return null;
  return (
    <span className="flex items-center gap-1 text-[11px] font-semibold leading-4 text-primary">
      <UsersRound className="size-3.5 shrink-0" aria-hidden />
      Выбрали друзья · {count}
    </span>
  );
}

function Categories({ explore }: { explore: ExploreStateView }) {
  const railRef = useRef<HTMLDivElement>(null);
  const choose = (category: NearbyCategory) => {
    explore.setCategory(category);
    // Прокручиваем только ленту. scrollIntoView сдвигал бы всю вкладку карты.
    const rail = railRef.current;
    const chip = rail?.querySelector<HTMLButtonElement>(`[data-category="${category}"]`);
    if (rail && chip) rail.scrollLeft = chip.offsetLeft - (rail.clientWidth - chip.offsetWidth) / 2;
  };
  return (
    <div className="flex shrink-0 items-center gap-1 px-2">
      <div ref={railRef} className="no-scrollbar relative flex min-w-0 flex-1 items-center gap-1 overflow-x-auto overscroll-x-contain pr-6 motion-safe:scroll-smooth [mask-image:linear-gradient(to_right,black_calc(100%_-_24px),transparent)]"
        aria-label="Категории мест" role="group">
        {categories.map(([category, label, Icon]) => {
          const selected = category === explore.category;
          return (
            <button type="button" key={category} data-category={category} aria-pressed={selected}
              onClick={() => choose(category)} className="flex min-h-10 shrink-0 items-center">
              <span className={cn("inline-flex min-h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors",
                selected ? "bg-primary text-primary-foreground" : "bg-muted hover:bg-accent")}>
                <Icon className="size-3.5" aria-hidden />{label}
              </span>
            </button>
          );
        })}
      </div>
      {/* Полный список доступен даже на очень низком экране и без горизонтального жеста. */}
      <label title="Все категории" className="relative grid size-10 shrink-0 place-items-center rounded-xl hover:bg-muted focus-within:ring-2 focus-within:ring-ring">
        <Grid2X2 className="size-[18px]" aria-hidden />
        <select aria-label="Все категории" className="absolute inset-0 size-full cursor-pointer text-base opacity-0"
          value={explore.category} onChange={event => choose(event.currentTarget.value as NearbyCategory)}>
          {categories.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
    </div>
  );
}

function Status({ explore }: { explore: ExploreStateView }) {
  const { offline, loading, error, partial, radius, category, retry, setRadius, setCategory } = explore;
  const bigger = EXPLORE_RADII.find(r => r > radius);
  const Icon = offline ? WifiOff : loading ? LoaderCircle : error ? CircleAlert : SearchX;
  const title = offline ? "Нет подключения к интернету" : loading ? "Ищем места рядом…" :
    error || (partial ? "В загруженной части карты мест не нашлось" : "В этом радиусе мест не нашлось");
  return (
    <div className="grid min-h-full content-center justify-items-center gap-1 px-3 py-2 text-center" role="status">
      <Icon aria-hidden className={cn("size-5 text-muted-foreground", loading && !offline && "motion-safe:animate-spin")} />
      <p className="text-sm font-medium">{title}</p>
      {offline ? (
        <p className="text-xs text-muted-foreground">Поиск продолжится, когда появится связь.</p>
      ) : loading ? null : error || partial || bigger || category !== "all" ? (
        <button type="button" className="inline-flex min-h-10 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-primary hover:bg-muted"
          onClick={() => error || partial ? retry() : bigger ? setRadius(bigger) : setCategory("all")}>
          {error || partial ? "Повторить поиск" : bigger ? `Расширить до ${radiusText(bigger)}` : "Показать все категории"}
          <ArrowRight className="size-3.5" aria-hidden />
        </button>
      ) : (
        <p className="text-xs text-muted-foreground">Попробуйте выбрать другую точку на карте.</p>
      )}
    </div>
  );
}

export function ExploreResults({ explore, onKeyboardSelect }: {
  explore: ExploreStateView; onKeyboardSelect: (button: HTMLButtonElement) => void;
}) {
  const { points, radius, setRadius, loading, stale, select } = explore;
  return (
    <>
      <Categories explore={explore} />
      <div className="flex shrink-0 items-center justify-between gap-1 border-b px-2">
        <div className="flex items-center" aria-label="Радиус поиска" role="group">
          {EXPLORE_RADII.map(r => (
            <button key={r} type="button" aria-pressed={r === radius} onClick={() => setRadius(r)}
              className="flex min-h-10 items-center">
              <span className={cn("min-w-11 rounded-lg px-2 py-1.5 text-xs font-semibold tabular-nums",
                r === radius ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted")}>
                {radiusText(r)}
              </span>
            </button>
          ))}
        </div>
        {!!points.length && <span role="status" className="flex items-center gap-1 pr-1 text-[11px] text-muted-foreground">
          {loading && <LoaderCircle className="size-3 motion-safe:animate-spin" aria-label="Обновляем" />}
          {points.length} {plural(points.length, "место", "места", "мест")} · по прямой
        </span>}
      </div>
      <div key={explore.category + radius} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1 pb-1">
        {!points.length ? <Status explore={explore} /> : <>
          {(stale || explore.partial) && <div className="flex items-center gap-1 px-2 py-1 text-xs text-muted-foreground">
            <span className="flex-1" role="status">
              {stale && (explore.offline ? "Без сети · прошлый поиск" : "Показаны данные прошлого поиска")}
              {stale && explore.partial && " · "}
              {explore.partial && "Загружена только часть мест"}
            </span>
            {stale && !explore.offline && <button type="button" className="min-h-10 rounded-lg px-1 font-semibold text-primary hover:bg-muted"
              onClick={explore.retry} disabled={loading}>Обновить</button>}
          </div>}
          <ul aria-label="Места от ближайших к дальним">
            {points.map((place, i) => {
              const subtitle = [place.name !== place.label && place.label, place.address || place.localName].filter(Boolean).join(" · ");
              return (
                <li key={place.id}>
                  <button type="button" className="flex min-h-[3.5rem] w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-left hover:bg-muted active:bg-accent"
                    onClick={event => {
                      if (event.detail === 0) onKeyboardSelect(event.currentTarget);
                      select(place);
                    }}>
                    <ExploreBadge place={place} number={i + 1} />
                    <span className="min-w-0 flex-1">
                      <span dir="auto" className="block truncate text-sm font-semibold">{place.name}</span>
                      {subtitle && <span className="block truncate text-xs text-muted-foreground">{subtitle}</span>}
                      <FriendVotes count={explore.friendVotes?.get(place.id)} />
                    </span>
                    <span className="shrink-0 text-xs font-semibold tabular-nums">{walkDistance(Math.round(place.distance))}</span>
                    <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  </button>
                </li>
              );
            })}
          </ul>
        </>}
      </div>
    </>
  );
}
