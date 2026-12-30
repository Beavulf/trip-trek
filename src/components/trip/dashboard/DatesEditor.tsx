"use client";

import { useState } from "react";
import { toast } from "sonner";
import { useUpdateTripDates } from "@/hooks/use-trip";

/**
 * Редактор дат поездки. Живёт внутри градиентного hero «Обзора»,
 * поэтому оформлен в светлых тонах на прозрачном фоне (как инлайн-редактор бюджета).
 */
export function DatesEditor({ tripId, startStr, endStr, onDone }: { tripId: string; startStr: string; endStr: string; onDone: () => void }) {
  const update = useUpdateTripDates();
  const [start, setStart] = useState(startStr);
  const [end, setEnd] = useState(endStr);

  const error = !start || !end ? "Укажите обе даты." : end < start ? "Окончание поездки не может быть раньше начала." : "";

  const save = () => {
    if (error || update.isPending) return;
    update.mutate({ tripId, startDate: start, endDate: end }, {
      onSuccess: () => {
        toast.success("Даты обновлены");
        onDone();
      },
    });
  };

  return (
    <div className="mt-4 pt-4 border-t border-white/20 space-y-2.5">
      <div className="grid max-w-md gap-2 min-[380px]:grid-cols-2">
        <label className="block">
          <span className="text-xs text-white/95 block mb-1">Начало поездки</span>
          <input
            type="date"
            value={start}
            disabled={update.isPending}
            onChange={(e) => { update.reset(); setStart(e.target.value); }}
            className="min-w-0 w-full min-h-11 text-sm rounded-xl bg-white/15 backdrop-blur px-2.5 text-white [color-scheme:dark] outline-none focus:ring-2 focus:ring-white/40"
          />
        </label>
        <label className="block">
          <span className="text-xs text-white/95 block mb-1">Окончание поездки</span>
          <input
            type="date"
            value={end}
            min={start}
            disabled={update.isPending}
            onChange={(e) => { update.reset(); setEnd(e.target.value); }}
            className="min-w-0 w-full min-h-11 text-sm rounded-xl bg-white/15 backdrop-blur px-2.5 text-white [color-scheme:dark] outline-none focus:ring-2 focus:ring-white/40"
          />
        </label>
      </div>
      {(error || update.error) && <p role="alert" className="max-w-md text-sm">{error || update.error?.message}</p>}
      <div className="flex max-w-md gap-2">
        <button
          type="button"
          onClick={onDone}
          disabled={update.isPending}
          className="flex-1 min-h-11 rounded-xl bg-white/15 hover:bg-white/25 text-white py-2 text-xs font-medium transition-colors"
        >
          Отмена
        </button>
        <button
          type="button"
          onClick={save}
          disabled={update.isPending || !!error}
          className="flex-1 min-h-11 rounded-xl bg-white text-stone-900 py-2 text-xs font-semibold disabled:opacity-50 transition-opacity"
        >
          {update.isPending ? "Сохраняем…" : "Сохранить"}
        </button>
      </div>
    </div>
  );
}
