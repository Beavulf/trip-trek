"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, CheckCircle2, Download, RefreshCw } from "lucide-react";
import { tripOptions } from "@/hooks/trip/use-trip";
import { MobileBottomSheet } from "@/components/trip/mobile-bottom-sheet";
import { OFFLINE_UPDATE } from "@/lib/offline-copy";
import { otherSavedTrips, parseTravelPack, saveTravelPack, travelPackSource, type TravelPack } from "@/lib/travel-pack";
import { timeLabel } from "@/lib/time-of-day";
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

function PackContents({ pack, today, active = false }: { pack: TravelPack; today: string; active?: boolean }) {
  const { days, stays, phrases } = pack;
  const [day, chooseDay] = useState(() => {
    const number = active && typeof window !== "undefined" && !navigator.onLine
      ? Number(/^\?day=([1-9]\d{0,4})$/.exec(window.location.search)?.[1]) : null;
    const requested = days.findIndex(d => d.dayNumber === number);
    return requested >= 0 ? requested : Math.max(0, days.findIndex(d => d.date.startsWith(today)));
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
          <select aria-label="День маршрута" value={day} onChange={e => chooseDay(Number(e.target.value))} className={field}>
            {days.map((d,i) => <option key={i} value={i}>День {d.dayNumber} · {formatTripDate(d.date)} · {d.city || d.title}</option>)}
          </select>
          {selected.title && <h4 className="font-medium">{selected.title}</h4>}
          {!selected.places.length && <p className={empty}>На этот день мест пока нет</p>}
          <ol className="divide-y">
            {selected.places.map((p,i) => (
              <li key={i} className="space-y-1 py-2">
                {timeLabel(p.timeOfDay) && <span className="text-xs text-muted-foreground">{timeLabel(p.timeOfDay)}</span>}
                <p className="font-medium">{p.name}</p>
                <p className="select-text text-muted-foreground">{p.address || (p.lat != null && p.lng != null && (p.lat || p.lng) ? `${p.lat}, ${p.lng}` : "Адрес не указан")}</p>
              </li>
            ))}
          </ol>
        </>
      ) : <p className={empty}>В маршруте пока нет дней</p>)}
      {section === 1 && (stays.length ? (
        <ul className="divide-y">
          {stays.map((s,i) => (
            <li key={i} className="space-y-1 py-3">
              <p className="font-semibold">{s.name}</p>
              {s.nameLocal && <p>{s.nameLocal}</p>}
              <p className="select-text">{[s.city, s.address].filter(Boolean).join(" · ") || "Адрес не указан"}</p>
              <p className="text-muted-foreground">Заезд {formatTripDate(s.checkIn)} {s.checkInTime} · Выезд {formatTripDate(s.checkOut)} {s.checkOutTime}</p>
            </li>
          ))}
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

export function TravelPackCard({ tripId, userId, online, today, canEdit }: Props) {
  const raw = useSyncExternalStore(subscribe, () => travelPackSource(tripId, userId), () => null);
  const pack = useMemo(() => parseTravelPack(raw, tripId, userId), [raw, tripId, userId]);
  const [open, toggle] = useState<boolean | null>(online ? null : true);
  const [error, fail] = useState("");
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  const expanded = open ?? !online;

  async function save() {
    if (active.current) return;
    const controller = active.current = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20_000);
    setBusy(true);
    fail("");
    try {
      await saveTravelPack(tripId, userId, controller.signal, canEdit);
    } catch (e) {
      fail(e instanceof Error && e.message.startsWith("Проверьте") ? e.message : "Не удалось сохранить данные. Проверьте связь и попробуйте ещё раз.");
    } finally {
      clearTimeout(timeout);
      active.current = null;
      setBusy(false);
    }
  }

  return (
    <section data-travel-pack aria-label="В дорогу" className="min-w-0 space-y-3 rounded-2xl border bg-card p-3 sm:p-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-44">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold">В дорогу {pack && <CheckCircle2 className="size-4 text-emerald-600" aria-hidden />}</h2>
          <p role="status" className="mt-1 text-xs leading-relaxed text-muted-foreground">
            {pack ? "Копия от " + copyTime(pack.saved)
              : online ? "План, адреса, жильё и фразы на этом устройстве до выхода из аккаунта." : "Подключитесь к сети, чтобы сохранить план, жильё и фразы."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {pack && <button type="button" aria-expanded={expanded} className="min-h-11 rounded-xl border px-3 text-sm font-medium hover:bg-muted" onClick={() => toggle(!expanded)}>
            {expanded ? "Свернуть" : "Открыть копию"}
          </button>}
          {online && <button type="button" onClick={save} disabled={busy} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-primary px-3 text-sm font-semibold text-primary-foreground disabled:opacity-70">
            {busy || pack ? <RefreshCw aria-hidden className={cn("size-4", busy && "motion-safe:animate-spin")} /> : <Download aria-hidden className="size-4" />}
            {busy ? "Сохраняем…" : pack ? "Обновить копию" : error ? "Повторить" : "Сохранить без сети"}
          </button>}
        </div>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error} {pack && "Предыдущая копия доступна."}</p>}
      <SavedTripPicker userId={userId} tripId={tripId} online={online} today={today} />
      {pack && expanded && (
        <div onFocusCapture={() => toggle(true)} onChangeCapture={() => toggle(true)} onClickCapture={() => toggle(true)}>
          <PackContents key={pack.saved} pack={pack} today={today} active />
        </div>
      )}
    </section>
  );
}
