"use client";

import { useMemo, useState } from "react";
import { ChevronDown, Footprints, Navigation, Pause, Play, Route, Trash2 } from "lucide-react";
import { useMapDistance, type DistanceOptions } from "@/hooks/trip/use-map-distance";
import { useDayRoad } from "@/hooks/trip/use-day-road";
import { durationLabel } from "@/lib/walking-plan";
import { walkDistance } from "@/lib/day-walk";
import { plannedDistance } from "@/lib/map-distance";
import { formatTripDate } from "@/lib/trip-days";
import type { Day } from "@/lib/types";
import { cn } from "@/lib/utils";
import { MobileBottomSheet } from "../mobile-bottom-sheet";

interface Props extends Pick<DistanceOptions, "onPosition" | "onRecordingChange"> {
  active: boolean;
  open: boolean;
  onOpenChange: (value: boolean) => void;
  tripId?: string | null;
  userId?: string | null;
  days: Day[];
  selectedDay?: number | null;
  currentDay?: number | null;
  onBuildDay?: (day: Day) => void;
}

function NumberPair({ today, total, day }: { today?: number; total: number | null; day: number }) {
  return (
    <dl className="mt-3 grid grid-cols-2 divide-x divide-border tabular-nums">
      {[[`День ${day}`, today], ["Вся поездка", total]].map(([label, meters]) => (
        <div key={label} className="min-w-0 first:pr-2 last:pl-3">
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="text-lg font-bold tracking-tight sm:text-xl">
            {typeof meters === "number" ? walkDistance(meters) : "—"}
          </dd>
        </div>
      ))}
    </dl>
  );
}

// Время жизни наблюдателя ограничено открытой вкладкой карты и одной учётной записью.
export function DistancePanel(props: Props) {
  if (!props.active || !props.days.length) return null;
  return <DistanceSession key={JSON.stringify([props.userId, props.tripId])} {...props} />;
}

function DistanceSession({ open, onOpenChange, tripId, userId, selectedDay, currentDay, days, onPosition, onRecordingChange, onBuildDay }: Props) {
  const meter = useMapDistance({ open, days, userId: userId ?? "", tripId: tripId ?? "", onPosition, onRecordingChange });
  const [picked, setPicked] = useState<string | null>(null);
  const [background, setBackground] = useState(false);
  const [reset, setReset] = useState<{ id: string; meters: number } | null>(null);
  const day = days.find(d => d.id === (meter.dayId ?? picked)) ??
    days.find(d => d.dayNumber === selectedDay) ?? days.find(d => d.dayNumber === currentDay) ?? days[0];
  const plan = useMemo(() => open ? plannedDistance(days) : null, [open, days]);
  // Сводка читает уже рассчитанные переходы. Перебор дней в счётчике
  // не должен отправлять координаты или расходовать лимит маршрутизатора.
  const path = useDayRoad(tripId, open ? day : undefined, false, false, false);
  const measured = meter.byDay.get(day.id) ?? 0;
  const recording = meter.dayId !== null;
  const close = (value: boolean) => {
    if (!value) {
      setPicked(meter.dayId);
      setReset(null);
    }
    onOpenChange(value);
  };
  return (
    <MobileBottomSheet open={open} onOpenChange={close} title="Километраж"
      titleIcon={<Footprints className="size-5 text-primary" aria-hidden />} contentClassName="space-y-3">
      <label className="relative block">
        <select
          aria-label="День для подсчёта расстояния"
          value={day.id}
          disabled={recording || days.length === 1}
          onChange={event => {
            setPicked(event.target.value);
            setReset(null);
          }}
          className="min-h-11 w-full min-w-0 appearance-none truncate rounded-xl border bg-card pl-3 pr-9 text-base font-semibold disabled:opacity-100"
        >
          {open && days.map(d => (
            <option key={d.id} value={d.id}>День {d.dayNumber} · {formatTripDate(d.date)} · {d.city}</option>
          ))}
        </select>
        {!recording && days.length > 1 && <ChevronDown className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2" aria-hidden />}
      </label>
      <section className="rounded-2xl border p-3.5 text-sm">
        <h3 className="flex items-center gap-2 font-semibold"><Route className="size-4 text-primary" aria-hidden />По плану</h3>
        <NumberPair today={plan?.perDay.get(day.id)} total={plan?.total ?? null} day={day.dayNumber} />
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
          По прямой между местами каждого дня. Время остановок не учитывается.
          {day.places.length < 2 ? " Нужны хотя бы две точки за день." :
            !plan?.perDay.has(day.id) ? " Проверьте координаты мест." : ""}
        </p>
        {onBuildDay && day.places.length >= 2 && (
          <button type="button" className="mt-2 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-primary/25 bg-primary/5 px-2 font-semibold text-primary hover:bg-primary/10"
            onClick={() => { close(false); onBuildDay(day); }}>
            <Navigation className="size-4" aria-hidden />
            {path.complete
              ? "Пешком · " + walkDistance(path.meters) + " · " + durationLabel(Math.ceil(path.seconds / 60))
              : "Построить по улицам"}
          </button>
        )}
      </section>
      <section className="rounded-2xl border border-primary/25 bg-primary/5 p-3.5 text-sm">
        <h3 className="flex items-center gap-2 font-semibold">
          <Footprints className="size-4 text-primary" aria-hidden />Мои прогулки
          {recording && <span className="ml-auto flex items-center gap-1.5 text-xs text-primary">
            <span className="size-2 rounded-full bg-current" />GPS
          </span>}
        </h3>
        <NumberPair today={meter.available ? measured : undefined} total={meter.available ? meter.total : null} day={day.dayNumber} />
        <p role="status" className="mt-2 text-xs leading-relaxed">
          {!meter.available ? "Для записи нужен доступ к поездке и хранилищу браузера." : meter.message}
        </p>
        {meter.nativeAvailable && (
          <label className="mt-2 flex min-h-11 items-center gap-2 text-sm font-medium">
            <input type="checkbox" className="size-5 shrink-0 accent-primary" checked={background}
              disabled={recording} onChange={event => setBackground(event.target.checked)} />
            Считать при заблокированном экране
          </label>
        )}
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
          {background && meter.nativeAvailable
            ? "Можно свернуть приложение. Для остановки нажмите «Остановить» в уведомлении. Вернитесь на карту, чтобы сохранить итог."
            : "При сворачивании, блокировке телефона и уходе с карты счётчик встанет на паузу."}
          {" "}Сохраняются только метры по дням на этом устройстве.
        </p>
        {reset?.id === day.id && !recording ? (
          <div className="mt-3 space-y-2" role="group" aria-label="Сброс километража">
            <p>Удалить {walkDistance(reset.meters)} за день {day.dayNumber} на этом устройстве?</p>
            <div className="flex gap-2">
              <button type="button" className="min-h-11 flex-1 rounded-xl border bg-card font-semibold" onClick={() => setReset(null)}>Отмена</button>
              <button type="button" className="min-h-11 flex-1 rounded-xl bg-destructive font-semibold text-white" onClick={() => {
                meter.clearDay(reset.id, reset.meters);
                setReset(null);
              }}>Удалить</button>
            </div>
          </div>
        ) : (
          <div className="mt-3 flex gap-2">
            <button type="button" disabled={!recording && !meter.available}
              className={cn("flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl px-2 font-semibold transition-colors disabled:opacity-50",
                recording ? "border bg-card hover:bg-muted" : "bg-primary text-primary-foreground hover:bg-primary/90")}
              onClick={() => {
                setPicked(day.id);
                if (recording) meter.stop();
                else meter.start(day, background);
              }}>
              {recording ? <Pause className="size-4" aria-hidden /> : <Play className="size-4" aria-hidden />}
              {recording ? "Поставить на паузу" : measured ? "Продолжить прогулку" : "Начать прогулку"}
            </button>
            {!recording && measured > 0 && (
              <button type="button" className="grid size-11 shrink-0 place-items-center rounded-xl border bg-card text-destructive hover:bg-destructive/10"
                aria-label="Сбросить счётчик за день" onClick={() => setReset({ id: day.id, meters: measured })}>
                <Trash2 className="size-4" aria-hidden />
              </button>
            )}
          </div>
        )}
      </section>
    </MobileBottomSheet>
  );
}
