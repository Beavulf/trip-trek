"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { CalendarPlus, Loader2, MapPin, Pencil } from "lucide-react";
import { useAddDay, useCurrentTripId, useRouteDays, useUpdateDay } from "@/hooks/use-trip";
import { useDialogA11y } from "@/hooks/use-dialog-a11y";
import { MobileBottomSheet } from "../mobile-bottom-sheet";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { CityAutocomplete } from "../city-autocomplete";
import { encodeCustomKey } from "@/lib/city-coords";
import type { Day } from "@/lib/types";

const COLORS = ["#f97316", "#06b6d4", "#8b5cf6", "#ec4899", "#10b981", "#f59e0b", "#ef4444", "#3b82f6"];

const COLOR_NAMES: Record<string, string> = {
  "#f97316": "Оранжевый",
  "#06b6d4": "Бирюзовый",
  "#8b5cf6": "Фиолетовый",
  "#ec4899": "Розовый",
  "#10b981": "Изумрудный",
  "#f59e0b": "Янтарный",
  "#ef4444": "Красный",
  "#3b82f6": "Синий",
};

interface DaySheetProps {
  /** null/undefined → режим создания; день → редактирование */
  day?: Day | null;
  onCityReady?: (city: { lat: number; lng: number }) => void;
  open: boolean;
  onOpenChange: (v: boolean) => void;
}

/**
 * Единый шит дня: создание (кнопка-триггер отдельно) и редактирование
 * существующего дня — город, название, краткое описание, цвет.
 */
export function DaySheet({ day, open, onOpenChange, onCityReady }: DaySheetProps) {
  // Сам шит остаётся смонтированным для exit-анимации. Меняется только экземпляр
  // формы, в том числе при повторном открытии до завершения анимации закрытия.
  const tripId = useCurrentTripId();
  const [visit, setVisit] = useState(0);
  const opening = useRef(0);
  const needsCity = !!onCityReady;
  useEffect(() => {
    return () => { opening.current++; };
  }, [open, tripId, day?.id, needsCity]);
  const close = () => {
    opening.current++;
    setVisit((v) => v + 1);
    onOpenChange(false);
  };
  const panelRef = useDialogA11y<HTMLDivElement>(open, close);
  return (
    <MobileBottomSheet
      open={open}
      onOpenChange={(value) => { if (!value) close(); }}
      titleIcon={day ? <Pencil className="size-5 text-primary" /> : <CalendarPlus className="size-5 text-primary" />}
      title={day ? `День ${day.dayNumber}` : "Новый день"}
      panelRef={panelRef}
      role="dialog"
      ariaLabel={day ? `Редактирование дня ${day.dayNumber}` : "Новый день"}
      maxHeightClass="max-h-[90dvh]"
      contentClassName="space-y-3"
    >
      <DayForm
        key={`${tripId}:${day?.id ?? "new"}:${needsCity}:${visit}`}
        tripId={tripId}
        day={day}
        onCityReady={onCityReady}
        onClose={close}
        opening={opening}
      />
    </MobileBottomSheet>
  );
}

interface DayFormProps extends Pick<DaySheetProps, "day" | "onCityReady"> {
  tripId: string;
  opening: RefObject<number>;
  onClose: () => void;
}

function DayForm({ tripId, day, onCityReady, onClose, opening }: DayFormProps) {
  const isEdit = !!day;
  const needsCity = !!onCityReady;
  const addDay = useAddDay();
  const updateDay = useUpdateDay();
  const { data: days } = useRouteDays();
  // Фоновое обновление того же дня не перезаписывает несохранённый ввод.
  const [city, setCity] = useState(needsCity ? "" : day?.city ?? "");
  const [selectedCity, setSelectedCity] = useState<{ name: string; lat: number; lng: number; timezone?: string; language?: string } | null>(null);
  const [changeCity, setChangeCity] = useState(needsCity);
  const [title, setTitle] = useState(day?.title ?? "");
  const [summary, setSummary] = useState(day?.summary ?? "");
  const [color, setColor] = useState(day?.accentColor || "#f97316");
  const pending = addDay.isPending || updateDay.isPending;
  const nextDayNumber = (days?.length ?? 0) + 1;

  const cityMissing = !selectedCity && (needsCity || (changeCity && city.trim() !== day?.city));
  const submit = async () => {
    if (!tripId || pending || cityMissing) return;
    const started = opening.current;
    if (isEdit && day) {
      const data: { city?: string; cityKey?: string; title?: string; summary?: string; accentColor?: string } = {
        title: title.trim() || `День ${day.dayNumber}`,
        summary: summary.trim(),
        accentColor: color,
      };
      if (selectedCity) {
        data.city = selectedCity.name;
        data.cityKey = encodeCustomKey(selectedCity.lat, selectedCity.lng);
      }
      try {
        await updateDay.mutateAsync({ id: day.id, ...data });
        // Пользователь мог закрыть панель и уже открыть другой день.
        if (started !== opening.current) return;
        if (!needsCity) toast.success(`День ${day.dayNumber} обновлён`);
        onClose();
        if (selectedCity) onCityReady?.(selectedCity);
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Не удалось сохранить день");
      }
      return;
    }

    if (!selectedCity) {
      toast.error("Выбери город из списка", {
        description: "Без города не получится добавлять места и погоду в этот день",
      });
      return;
    }
    try {
      await addDay.mutateAsync({
        tripId,
        city: selectedCity.name,
        cityKey: encodeCustomKey(selectedCity.lat, selectedCity.lng),
        title: title.trim() || undefined,
        accentColor: color,
      });
      toast.success(`День ${nextDayNumber} добавлен! 📅`);
      if (started === opening.current) onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Не удалось добавить день");
    }
  };

  return (
    <>
      {needsCity && (
        <p className="text-sm text-muted-foreground">Выберите город из списка. Сохраним его для этого дня и откроем форму добавления места.</p>
      )}
      {!isEdit && (
        <div className="rounded-xl px-3 py-2 text-xs font-medium flex items-center gap-2" style={{ background: `${color}18`, color }}>
          <CalendarPlus className="size-3.5 shrink-0" />
          Это будет день №{nextDayNumber} маршрута
        </div>
      )}
      <div>
        <label htmlFor="day-city" className="text-xs text-muted-foreground mb-1 block">Город{isEdit ? "" : " *"}</label>
        {isEdit && !changeCity ? (
          <div className="flex items-center gap-2 rounded-xl border border-input bg-background px-3 py-2.5 text-sm">
            <MapPin className="size-4 text-muted-foreground shrink-0" />
            <span className="truncate">{day?.city}</span>
            <button
              type="button"
              onClick={() => setChangeCity(true)}
              className="ml-auto shrink-0 text-xs text-primary hover:underline min-h-11 px-1"
            >
              Сменить
            </button>
          </div>
        ) : (
          <CityAutocomplete
            id="day-city"
            value={city}
            onChange={(value) => { setCity(value); setSelectedCity(null); }}
            onSelect={(c) => setSelectedCity({ name: c.name, lat: c.lat, lng: c.lng, timezone: c.timezone, language: c.language })}
            placeholder={isEdit ? "Выберите новый город…" : "Начни вводить город…"}
          />
        )}
      </div>
      {cityMissing && !needsCity && <p role="status" className="text-sm text-muted-foreground">Выберите город из списка, чтобы сохранить изменения.</p>}
      <div>
        <label htmlFor="day-title" className="text-xs text-muted-foreground mb-1 block">Название дня (необязательно)</label>
        <input
          id="day-title"
          name="title"
          type="text"
          autoComplete="off"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Например, переезд в Шанхай…"
          className="w-full rounded-xl border border-input bg-background px-3 py-2.5 text-sm input-mobile"
        />
      </div>
      {isEdit && (
        <div>
          <label htmlFor="day-summary" className="text-xs text-muted-foreground mb-1 block">Коротко о дне</label>
          <input
            id="day-summary"
            name="summary"
            type="text"
            autoComplete="off"
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            placeholder="Одной строкой — чем займётесь…"
            className="w-full rounded-xl border border-input bg-background px-3 py-2.5 text-sm input-mobile"
          />
        </div>
      )}
      <div>
        <div id="day-color-label" className="text-xs text-muted-foreground mb-1.5">Цвет дня</div>
        <div role="group" aria-labelledby="day-color-label" className="flex gap-2 flex-wrap">
          {COLORS.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setColor(c)}
              aria-label={`Цвет дня: ${COLOR_NAMES[c] ?? c}`}
              aria-pressed={color === c}
              className={cn(
                "size-11 rounded-full transition-all",
                color === c ? "ring-2 ring-offset-2 ring-foreground scale-110" : "opacity-60 hover:opacity-100"
              )}
              style={{ background: c }}
            />
          ))}
        </div>
      </div>
      {selectedCity?.language && (
        <div className="text-[11px] text-muted-foreground bg-muted/50 rounded-lg px-3 py-2">
          💡 Язык города: <b className="uppercase">{selectedCity.language}</b> — погода появится во вкладке «Погода». Фразы можно загрузить во вкладке «Фразы».
        </div>
      )}
      <button
        onClick={submit}
        disabled={pending || cityMissing}
        className="w-full rounded-xl bg-primary text-primary-foreground py-3 font-medium flex items-center justify-center gap-2 disabled:opacity-50 min-h-11"
      >
        {pending ? <Loader2 className="size-4 animate-spin" /> : isEdit ? <Pencil className="size-4" /> : <CalendarPlus className="size-4" />}
        {pending ? "Сохранение…" : needsCity ? "Сохранить и добавить место" : isEdit ? "Сохранить день" : "Добавить день"}
      </button>
    </>
  );
}

/** Кнопка-триггер «Добавить день» — пунктирная плашка в конце маршрута */
export function AddDayButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full flex items-center justify-center gap-2 py-3.5 rounded-2xl border-2 border-dashed border-border hover:border-primary hover:text-primary transition-colors active:scale-[0.98] min-h-11"
    >
      <CalendarPlus className="size-5" />
      <span className="text-sm font-medium">Добавить день</span>
    </button>
  );
}
