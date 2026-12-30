"use client";

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, CheckCircle2, Clock3, Copy, Download, Navigation, RefreshCw } from "lucide-react";
import { tripOptions } from "@/hooks/trip/use-trip";
import { routeOptions } from "@/hooks/trip/use-route";
import { useSaveTravelPack } from "@/hooks/trip/use-save-travel-pack";
import { SavedWalk } from "./SavedWalk";
import { savedMapDay, type DayWalk } from "@/lib/offline-walk";
import { MobileBottomSheet } from "@/components/trip/mobile-bottom-sheet";
import { copyText } from "@/components/trip/lodging/stay-actions";
import { OFFLINE_UPDATE } from "@/lib/offline-copy";
import {
  otherSavedTrips, parseTravelPack, travelDestinations,
  travelPackReviewAt, travelPackSource, travelRouteChanged, type TravelDestination, type TravelPack,
} from "@/lib/travel-pack";
import { timeLabel } from "@/lib/time-of-day";
import { clockLabel } from "@/lib/day-schedule";
import { formatTripDate } from "@/lib/trip-days";
import { cn } from "@/lib/utils";

function subscribe(refresh: () => void) {
  window.addEventListener("storage", refresh);
  window.addEventListener(OFFLINE_UPDATE, refresh);
  return () => {
    window.removeEventListener("storage", refresh);
    window.removeEventListener(OFFLINE_UPDATE, refresh);
  };
}

function DestinationActions({ target }: { target: TravelDestination }) {
  if (!target.copy) return null;
  const action = "inline-flex min-h-11 items-center gap-1.5 rounded-xl px-2.5 text-xs font-medium text-primary hover:bg-muted active:bg-muted";
  const message = target.kind === "адрес" ? "Адрес скопирован"
    : target.kind === "координаты" ? "Координаты скопированы" : "Название скопировано";
  return (
    <div className="-mx-1 flex flex-wrap gap-x-1">
      <button type="button" className={action} onClick={() => copyText(target.copy, message)}>
        <Copy aria-hidden className="size-3.5" /> Копировать {target.kind}
      </button>
      <a className={action} href={target.url} target="_blank" rel="noopener noreferrer">
        <Navigation aria-hidden className="size-3.5" /> На карте
      </a>
    </div>
  );
}

function PackContents({ pack, today, active = false, initialDay }: {
  pack: TravelPack; today: string; active?: boolean; initialDay?: number | null;
}) {
  const { days, stays, phrases } = pack;
  const destination = useMemo(() => travelDestinations(days), [days]);
  const [day, chooseDay] = useState(() => {
    const number = active && typeof window !== "undefined" && !navigator.onLine
      ? Number(/^\?day=([1-9]\d{0,4})$/.exec(window.location.search)?.[1]) : null;
    const requested = days.findIndex(d => d.dayNumber === (number || initialDay));
    if (requested >= 0) return requested;
    const current = days.findIndex(d => d.date.startsWith(today));
    return current >= 0 ? current : Math.max(0, days.findIndex(d => d.dayNumber === pack.walks?.[0]?.dayNumber));
  });
  const [query, search] = useState("");
  const [limit, show] = useState(24);
  const groups = [["План", days.length], ["Жильё", stays.length], ["Фразы", phrases.length]] as const;
  const [section, select] = useState(() => Math.max(0, groups.findIndex(g => g[1] > 0)));
  const matches = useMemo(() => {
    const term = query.trim().toLowerCase();
    return term ? phrases.filter(p => [p.ru, p.cn, p.pinyin].some(v => v.toLowerCase().includes(term))) : phrases;
  }, [phrases, query]);
  const selected = days[day];
  const walk = pack.walks?.find(item => item.dayNumber === selected?.dayNumber);
  const field = "w-full min-w-0 rounded-xl border bg-background px-3 text-base min-h-11";
  const empty = "py-2 text-sm text-muted-foreground";

  return (
    <div className="space-y-3 border-t pt-3 text-sm [overflow-wrap:anywhere]">
      <h3 className="font-semibold">{pack.title}</h3>
      <div role="group" aria-label="Сохранённые разделы" className="grid grid-cols-3 gap-1">
        {groups.map(([name, count], i) => (
          <button key={name} type="button" aria-pressed={section === i} onClick={() => select(i)}
            className={cn("min-h-11 rounded-xl text-sm font-medium", i === section ? "bg-primary/10 text-primary" : "hover:bg-muted")}>
            {name}<span className="block text-xs tabular-nums">{count}</span>
          </button>
        ))}
      </div>
      {section === 0 && (selected ? (
        <>
          <select aria-label="День маршрута" value={day} onChange={e => chooseDay(Number(e.target.value))} className={cn(field, "truncate")}>
            {days.map((d,i) => <option key={i} value={i}>День {d.dayNumber} · {formatTripDate(d.date)}
              {pack.walks?.some(item => item.dayNumber === d.dayNumber) ? " · Пешком" : ""}
              {d.city ? " · " + d.city : ""}
            </option>)}
          </select>
          {selected.title && selected.title !== "День " + selected.dayNumber && selected.city !== selected.title &&
            <h4 className="font-medium">{selected.title}</h4>}
          {walk && <SavedWalk key={walk.key} walk={walk} places={selected.places} />}
          {!selected.places.length && <p className={empty}>На этот день мест пока нет</p>}
          <ol className="divide-y">
            {selected.places.map((p,i) => {
              const target = destination(p, selected.city);
              const time = p.startMinute != null ? clockLabel(p.startMinute) : timeLabel(p.timeOfDay);
              return (
                <li key={i} className="space-y-1 py-2">
                  {time && <span className={cn("text-xs tabular-nums", p.fixed ? "font-semibold text-primary" : "text-muted-foreground")}>
                    {time}{p.fixed && " · Закреплено"}
                  </span>}
                  <p className="font-medium">{walk && <span className="mr-1 inline-flex size-5 items-center justify-center rounded-full bg-foreground text-xs text-background">{i + 1}</span>}{p.name}</p>
                  <p className="select-text text-muted-foreground">{target.display || "Адрес не указан"}</p>
                  <DestinationActions target={target} />
                </li>
              );
            })}
          </ol>
        </>
      ) : <p className={empty}>В маршруте пока нет дней</p>)}
      {section === 1 && (stays.length ? (
        <ul className="divide-y">
          {stays.map((s,i) => {
            const target = destination(s, s.city);
            return (
              <li key={i} className="space-y-1 py-3">
                <p className="font-semibold">{s.name}</p>
                {s.nameLocal && <p>{s.nameLocal}</p>}
                <p className="select-text">{[s.city, target.display].filter(Boolean).join(" · ") || "Адрес не указан"}</p>
                <p className="text-muted-foreground">Заезд {formatTripDate(s.checkIn)} {s.checkInTime} · Выезд {formatTripDate(s.checkOut)} {s.checkOutTime}</p>
                <DestinationActions target={target} />
              </li>
            );
          })}
        </ul>
      ) : <p className={empty}>Проживания пока не добавлены</p>)}
      {section === 2 && (
        <>
          <input type="search" className={field} placeholder="Найти фразу" aria-label="Найти фразу без сети" value={query} onChange={e => {search(e.target.value); show(24);}} />
          <ul className="divide-y">
            {matches.slice(0,limit).map((p,i) => (
              <li key={i} className="py-2">
                <p>{p.ru}</p>
                <p className="select-text text-xl font-semibold" lang={p.language || undefined}>{p.cn}</p>
                {p.pinyin && <p className="text-muted-foreground">{p.pinyin}</p>}
              </li>
            ))}
          </ul>
          {!matches.length && <p className={empty}>{phrases.length ? "Попробуйте другие слова" : "В разговорнике пока нет фраз"}</p>}
          {limit < matches.length && <button type="button" className="min-h-11 w-full rounded-xl border" onClick={() => show(limit+24)}>Показать ещё</button>}
        </>
      )}
    </div>
  );
}

type Props = { tripId: string; userId: string; online: boolean; today: string; canEdit: boolean };

function copyTime(saved: string) {
  return new Date(saved).toLocaleString("ru-RU", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

function usePackWarning(pack: TravelPack | null, tripId: string) {
  // Тот же ключ, что у открытого маршрута. Наблюдатель не запускает запрос.
  const { data, dataUpdatedAt, isSuccess } = useQuery({ ...routeOptions(tripId), enabled: false });
  const changed = useMemo(() => !!pack && isSuccess && travelRouteChanged(pack, data, dataUpdatedAt),
    [pack, data, dataUpdatedAt, isSuccess]);
  const reviewAt = pack ? travelPackReviewAt(pack.saved) : Infinity;
  const watch = useCallback((refresh: () => void) => {
    const delay = reviewAt - Date.now();
    if (!Number.isFinite(delay) || delay <= 0) return () => {};
    const timer = window.setTimeout(refresh, Math.min(delay, 2_147_483_647));
    window.addEventListener("pageshow", refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pageshow", refresh);
    };
  }, [reviewAt]);
  const old = useSyncExternalStore(watch, () => Date.now() >= reviewAt, () => false);
  return changed ? "Копия отличается от открытого маршрута." : old ? "Копии уже больше суток." : "";
}

function SavedTripPicker({ userId, tripId, online, today }: Omit<Props, "canEdit">) {
  // Полный обход снимков нужен при изменениях в хранилище, но не при
  // каждом рендере поля поиска, изменении статуса сети или выборе дня.
  // TravelPackCard перемонтируется при смене пользователя или поездки.
  const [copies, setCopies] = useState(() => otherSavedTrips(userId, tripId));
  useEffect(() => subscribe(() => setCopies(otherSavedTrips(userId, tripId))), [userId, tripId]);
  const [preview, choose] = useState("");
  const raw = useSyncExternalStore(subscribe, () => preview ? travelPackSource(preview, userId) : null, () => null);
  const pack = useMemo(() => parseTravelPack(raw, preview, userId), [raw, preview, userId]);
  // При возвращении связи проверяем членство через штатный запрос.
  // Ответ 401/403/404 убирает снимок, временный сбой оставляет его на экране.
  useQuery({ ...tripOptions(preview), enabled: !!pack && online, retry: false, staleTime: 0 });

  // Глобальная поездка, расходы и несохранённый ввод остаются за модальным
  // окном. У другой копии нет кнопок изменения или отправки расходов.
  return <>
    {copies.length > 0 && (
      <select aria-label="Сохранённая поездка" value="" onChange={event => choose(event.target.value)}
        className="min-h-11 w-full min-w-0 max-w-full truncate rounded-xl border bg-background px-3 text-base">
        <option disabled value="">Другие поездки на устройстве · {copies.length}</option>
        {copies.map(copy => (
          <option key={copy.tripId} value={copy.tripId}>{copy.title} · {copyTime(copy.saved)}</option>
        ))}
      </select>
    )}
    <MobileBottomSheet open={!!preview} onOpenChange={open => { if (!open) choose(""); }}
      title="Сохранённая поездка" ariaLabel="Сохранённая поездка" contentClassName="space-y-3">
      {pack ? (
        <>
          <p className="text-sm text-muted-foreground">Только просмотр · Копия от {copyTime(pack.saved)}</p>
          <PackContents key={pack.saved} pack={pack} today={today} />
        </>
      ) : <p role="status">Копия больше недоступна на этом устройстве.</p>}
      <button type="button" className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border px-3 text-sm font-medium hover:bg-muted"
        onClick={() => choose("")}><ArrowLeft className="size-4" aria-hidden />К активной поездке</button>
    </MobileBottomSheet>
  </>;
}

export function TravelPackCard({ tripId, userId, online, today, canEdit, map, walk, initialDay }: Props & {
  map?: "sheet" | "tab"; walk?: DayWalk | null; initialDay?: number | null;
}) {
  const raw = useSyncExternalStore(subscribe, () => travelPackSource(tripId, userId), () => null);
  const pack = useMemo(() => parseTravelPack(raw, tripId, userId), [raw, tripId, userId]);
  const warning = usePackWarning(pack, tripId);
  const [open, toggle] = useState<boolean | null>(online && !map ? null : true);
  const { busy, error, success, save } = useSaveTravelPack(tripId, userId, canEdit);
  const expanded = open ?? !online;

  return (
    <section data-travel-pack aria-label="В дорогу" className="min-w-0 space-y-3 rounded-2xl border bg-card p-3 sm:p-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-44">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold">В дорогу {pack && (warning
            ? <Clock3 className="size-4 text-amber-600 dark:text-amber-400" aria-hidden />
            : <CheckCircle2 className="size-4 text-emerald-600" aria-hidden />)}</h2>
          <p role="status" className="mt-1 text-xs leading-relaxed text-muted-foreground">
            {pack ? (online ? "" : "Без сети · ") + "Копия от " + copyTime(pack.saved)
              : online ? "План, адреса, жильё и фразы на этом устройстве до выхода из аккаунта." : "Подключитесь к сети, чтобы сохранить план, жильё и фразы."}
            {walk && online && <span className="mt-1 block">В копию войдёт пеший путь за день {walk.dayNumber}. Для схемы загрузим улицы вдоль маршрута.</span>}
            {!walk && online && map && !pack?.walks?.length && <span className="mt-1 block">Для схемы улиц откройте «Прогулка» → «Весь день» и сохраните путь.</span>}
            {warning && <span className="mt-1 block font-medium text-amber-800 dark:text-amber-300">
              {warning} {online ? "Обновите её перед выходом." : "Обновите её, когда появится связь."}
            </span>}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {pack && !map && <button type="button" aria-expanded={expanded} className="min-h-11 rounded-xl border px-3 text-sm font-medium hover:bg-muted" onClick={() => toggle(!expanded)}>
            {expanded ? "Свернуть" : "Открыть копию"}
          </button>}
          {online && <button type="button" onClick={() => void save(walk)} disabled={busy} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-primary px-3 text-sm font-semibold text-primary-foreground disabled:opacity-70">
            {busy || pack ? <RefreshCw aria-hidden className={cn("size-4", busy && "motion-safe:animate-spin")} /> : <Download aria-hidden className="size-4" />}
            {busy ? "Сохраняем…" : walk ? "Сохранить путь без сети" : pack ? "Обновить копию" : error ? "Повторить" : "Сохранить без сети"}
          </button>}
        </div>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error} {pack && "Предыдущая копия доступна."}</p>}
      {success && pack && map && <p role="status" className="text-sm text-muted-foreground">{success}</p>}
      {map !== "sheet" && <SavedTripPicker userId={userId} tripId={tripId} online={online} today={today} />}
      {pack && expanded && (
        <div onFocusCapture={() => toggle(true)} onChangeCapture={() => toggle(true)} onClickCapture={() => toggle(true)}>
          <PackContents key={pack.saved} pack={pack} today={today} active
            initialDay={map === "tab" ? savedMapDay(pack.days, pack.walks, today, initialDay) : walk?.dayNumber ?? initialDay} />
        </div>
      )}
    </section>
  );
}
