"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ChevronDown, ChevronUp, Footprints, Loader2, LocateFixed, Navigation, X } from "lucide-react";
import { cn, plural } from "@/lib/utils";
import { walkDistance } from "@/lib/day-walk";
import { directionsUrl } from "@/lib/place-links";
import type { Day } from "@/lib/types";
import { OfflineMapButton } from "../info/OfflineMapButton";
import { cleanStops, dayMatches, durationLabel, pathIssue, planStops, TIME_LIMITS, timeBalance,
  type WalkStop } from "@/lib/walking-plan";
import type { WalkingView } from "@/hooks/trip/use-walking-route";

type Props = {
  road: WalkingView;
  active: boolean;
  canEdit: boolean;
  tripId: string;
  userId?: string;
  day?: Day;
  onClose: () => void;
  fullscreen: boolean;
};

const field = "h-11 w-full min-w-0 truncate rounded-xl border bg-background px-2.5 text-sm text-foreground";
const tap = "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-2 text-sm font-semibold hover:bg-accent disabled:opacity-50";
const primary = tap + " flex-1 bg-primary text-primary-foreground hover:bg-primary/90";
const label = "block min-w-0 space-y-1 text-xs font-medium text-muted-foreground";

function Pair({name, children}: {name: string; children: ReactNode}) {
  return <div className="flex items-start justify-between gap-2 text-sm"><span className="min-w-0 truncate">{name}</span>
    <span className="shrink-0 font-semibold tabular-nums">{children}</span></div>;
}

export function RoadPanel({ road, active, canEdit, tripId, userId, day, onClose, fullscreen }: Props) {
  const {plan, request, build, data, message, loading, step, focus} = road;
  const [collapsed, collapse] = useState(false);
  const [from, origin] = useState(plan?.origin ? "origin" : "gps");
  const [to, finish] = useState("stop");
  const [budget, limit] = useState(45);
  const [visit, stay] = useState(15);
  const [buffer, reserve] = useState(5);
  const [locating, locate] = useState(false);
  const [error, fail] = useState("");
  const live = useRef(0);
  const body = useRef<HTMLDivElement>(null);
  if (!active && locating) locate(false);
  useEffect(() => () => { live.current++; }, [active]);
  useEffect(() => { if (body.current) body.current.scrollTop = 0; }, [request]);
  if (!plan) return null;
  const stops = planStops(day);
  const target = plan.destination;
  const all = !!plan.allDay;
  const endStop = stops.find(p => p.id === to);
  const options = stops.filter(p => p.lat !== target.lat || p.lng !== target.lng);
  const first = from === "origin" ? plan.origin : stops.find(p => p.id === from);
  const balance = !all && data ? timeBalance(data.legs, budget, visit, buffer) : null;
  const nav = directionsUrl(target);
  const saving = !!request && !!data && all && dayMatches(request, day);
  const previous = () => {
    live.current++;
    locate(false);
    fail("");
    collapse(false);
    if (request) build(null);
    else onClose();
  };

  function calculate() {
    fail("");
    const submit = (start?: WalkStop) => {
      const points = all ? stops : start ? [start, target, ...(to === "back" ? [start] : endStop ? [endStop] : [])] : [];
      const issue = pathIssue(points);
      if (issue) { fail(issue); return; }
      build({stops:points, gps: !all && from === "gps", round: !all && to === "back", dayNumber: all ? day?.dayNumber : undefined});
    };
    if (all || from !== "gps") { submit(first); return; }
    if (!navigator.geolocation) { fail("Геолокация недоступна. Выберите место из плана."); return; }
    const token = ++live.current;
    locate(true);
    navigator.geolocation.getCurrentPosition(pos => {
      if (token !== live.current) return;
      locate(false);
      if (pos.coords.accuracy > 100) {
        fail("GPS определил место с погрешностью больше 100 м. Попробуйте ещё раз на открытом месте или выберите точку из плана.");
        return;
      }
      submit({name:"Где я", lat:pos.coords.latitude, lng:pos.coords.longitude});
    }, () => {
      if (token !== live.current) return;
      locate(false);
      fail("Не удалось определить позицию. Разрешите геолокацию или выберите место из плана.");
    }, {enableHighAccuracy:true, maximumAge:15000, timeout:12000});
  }

  return <section data-road-panel="" aria-label="Пеший маршрут" className={cn(
    "absolute inset-x-1.5 bottom-1.5 z-[665] flex max-h-[73%] flex-col overflow-hidden rounded-[1.25rem] border bg-card text-card-foreground shadow-xl",
    "md:inset-x-auto md:bottom-auto md:left-3 md:top-3 md:max-h-[calc(100%_-_1.5rem)] md:w-[358px]",
    data && !collapsed && "h-[55%] md:h-auto"
  )}>
    <div className="flex shrink-0 items-center gap-1 p-1">
      {request && <button type="button" className={tap} aria-label="Изменить путь" onClick={previous}><ArrowLeft className="size-5" /></button>}
      <button type="button" className="flex min-h-11 min-w-0 flex-1 items-center gap-2 px-2 text-left" aria-expanded={!collapsed}
        onClick={() => collapse(!collapsed)}>
        {!request && <Footprints className="size-5 shrink-0 text-primary" />}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-bold">{data ? walkDistance(data.meters) + " · " + durationLabel(Math.ceil(data.seconds / 60)) : all ? "Весь день пешком" : "Пешком"}</span>
          <span className="block truncate text-xs text-muted-foreground">{all ? "День " + day?.dayNumber + " · " + stops.length + " " + plural(stops.length, "место", "места", "мест") : target.name}</span>
        </span>
        {collapsed ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
      </button>
      <button type="button" className={tap} aria-label="Закрыть пеший маршрут" onClick={onClose}><X className="size-5" /></button>
    </div>
    {!collapsed && <div ref={body} className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-3 pb-2">
      {!request ? <>
        {all ? <ol className="space-y-1.5">
          {stops.map((p,i) => <li key={p.id} className="flex gap-2 text-sm">
            <span className="w-5 shrink-0 text-right font-semibold text-primary">{i+1}</span><span className="truncate">{p.name}</span>
          </li>)}
        </ol> : <>
          <label className={label}>Откуда идти
            <select className={field} disabled={locating} value={from} onChange={e => {origin(e.target.value); fail("");}}>
              {plan.origin && <option value="origin">{plan.origin.name}</option>}
              <option value="gps">Где я сейчас</option>
              {options.filter(p => !plan.origin || p.lat !== plan.origin.lat || p.lng !== plan.origin.lng)
                .map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <label className={label}>После посещения
            <select className={field} disabled={locating} value={to} onChange={e => {finish(e.target.value); fail("");}}>
              <option value="stop">Закончить здесь</option>
              <option value="back">Вернуться к началу</option>
              {options.map(p => <option key={p.id} value={p.id}>{p.fixed ? "Бронь · " : ""}{p.name}</option>)}
            </select>
          </label>
        </>}
        <p className="text-xs leading-relaxed text-muted-foreground">
          {all ? "Сохраним порядок мест. " : ""}Для расчёта передадим Valhalla только координаты выбранных точек{!all && from === "gps" ? ", включая вашу позицию" : ""}.
        </p>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </> : data && request ? <>
        <ol className="space-y-1.5">
          {data.legs.map((l,i) => <li key={i}>
            <Pair name={request.stops[i].name + " → " + request.stops[i+1].name}>
              {walkDistance(l.meters)} · {data.legs.length === 1 ? durationLabel(Math.ceil(l.seconds/60)) :
                [l.seconds >= 60 && durationLabel(Math.floor(l.seconds/60)), l.seconds % 60 > 0 && (l.seconds % 60 + " с")].filter(Boolean).join(" ")}
            </Pair>
          </li>)}
        </ol>
        {data.warning && <p className="rounded-xl bg-muted p-2 text-xs leading-relaxed">{data.warning}</p>}
        {balance && <div className="space-y-2 rounded-xl bg-muted/60 p-2.5">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-sm font-bold">Время, мин</h4>
            <div className="flex items-center gap-0.5">
              {TIME_LIMITS.map(n => <button key={n} type="button" aria-label={n + " минут"} aria-pressed={budget === n}
                className={cn("min-h-10 min-w-9 rounded-lg text-xs font-bold hover:bg-muted", budget === n && "bg-primary text-primary-foreground hover:bg-primary")}
                onClick={() => limit(n)}>{n}</button>)}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className={label}>На месте
              <select value={visit} className={field} onChange={e => stay(+e.target.value)}>
                {[0,5,10,15,20,30,45,60].map(n => <option key={n} value={n}>{n} мин</option>)}
              </select>
            </label>
            <label className={label}>Запас
              <select value={buffer} className={field} onChange={e => reserve(+e.target.value)}>
                {[0,5,10,15,20].map(n => <option key={n} value={n}>{n} мин</option>)}
              </select>
            </label>
          </div>
          <p role="status" className="text-sm">
            <b className={balance.spare < 0 ? "text-destructive" : "text-foreground"}>
              {balance.spare < 0 ? "Не хватает " + (-balance.spare) + " мин" : "Остаётся " + balance.spare + " мин"}
            </b>
            <span className="block text-xs text-muted-foreground">{balance.walking} мин в пути · {visit} мин на месте · {buffer} мин запас</span>
          </p>
        </div>}
        {data.steps.length > 0 && <div>
          <div className="flex min-h-11 items-center justify-between gap-2">
            <h4 className="text-sm font-bold">По шагам</h4>
            {step != null && <button type="button" onClick={() => focus(null)} className={tap + " text-primary"}>Весь путь</button>}
          </div>
          {data.steps.map((s,i) => <button key={i} type="button" aria-pressed={step === i}
            className={cn("flex w-full items-start gap-2 rounded-xl p-2 text-left text-sm hover:bg-muted", step === i && "bg-primary/10")}
            onClick={() => focus(i === step ? null : i)}>
            <span className="mt-0.5 w-5 shrink-0 text-xs font-bold text-primary">{i+1}</span>
            <span className="flex-1">{s.instruction}{s.meters > 0 && <span className="block text-xs text-muted-foreground">{walkDistance(s.meters)}</span>}</span>
          </button>)}
        </div>}
        <p className="text-xs text-muted-foreground">Время ориентировочное. Учитывайте ограждения и знаки на месте.</p>
      </> : <div role="status" className="space-y-2 rounded-xl bg-muted p-3 text-sm">
        {loading ? <span className="inline-flex items-center gap-2"><Loader2 className="size-4 animate-spin" />Ищем пешеходные дорожки…</span> :
          <>{message || "Путь не найден."}<button type="button" className={tap + " block text-primary"} onClick={road.retry}>Повторить</button></>}
      </div>}
    </div>}
    {!collapsed && <div className="flex shrink-0 items-center gap-1.5 border-t px-2 py-1.5">
      {!request && <button type="button" className={primary} disabled={locating} onClick={calculate}>
        {locating ? <Loader2 className="size-4 animate-spin" /> : from === "gps" && !all ? <LocateFixed className="size-4" /> : <Footprints className="size-4" />}
        {locating ? "Ищем GPS…" : "Построить"}
      </button>}
      {saving && day && data && request && <OfflineMapButton embedded tripId={tripId} userId={userId} canEdit={canEdit}
        active={active} dayNumber={day.dayNumber} walk={{dayNumber:day.dayNumber, points:cleanStops(request.stops), route:data}} />}
      {!all && <a className={cn(tap,request && "flex-1 bg-primary text-primary-foreground hover:bg-primary/90")} target="_blank" rel="noopener noreferrer"
        title="Проложить от текущего положения в навигаторе" href={nav}>
        <Navigation className="size-4" />Навигатор
      </a>}
      {all && request && !saving && <button className={tap + " flex-1"} type="button" onClick={previous}>К местам дня</button>}
    </div>}
    {(data || fullscreen) && <div className="shrink-0 px-3 pb-1 text-right text-[10px] text-muted-foreground">
      {data && "Valhalla · "}<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer" className="underline">© OpenStreetMap</a> · Esri
    </div>}
  </section>;
}
