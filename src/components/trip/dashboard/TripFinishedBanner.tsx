"use client";

import { useState } from "react";
import { Archive, Flag, Loader2, Scale, X } from "lucide-react";
import { toast } from "sonner";
import { useSetTripStatus, useTrip } from "@/hooks/use-trip";
import { useAuth } from "@/hooks/use-auth";
import { useTripStore } from "@/lib/trip-store";
import { moneyExact } from "@/lib/budget";
import { currencySymbol } from "@/lib/currencies";

// Баннер-финал: после endDate поездка обычно «повисает» — долги не закрыты,
// статуса completed нет (ретро-кейс 2026-10: Китай, хвост $32 никто не увидел).
// Показываем один раз сверху Обзора: сколько должны + куда идти закрывать +
// владельцу — архивирование. Баннер исчезает, когда статус стал completed.
// Праздничная ветка (долгов нет) даёт кнопку «Смотреть итоги» — RecapSheet рендерит TripFinale.

export function TripFinishedBanner({ debtTotal, hadSpending, onShowRecap }: {
  debtTotal: number;
  hadSpending: boolean;
  onShowRecap: () => void;
}) {
  const { data: trip } = useTrip();
  const { data: session } = useAuth();
  const setStatus = useSetTripStatus();
  const { openBudget } = useTripStore();
  const [confirming, setConfirming] = useState(false);

  if (!trip) return null;
  const hasDebts = debtTotal > 0.005;
  const currentUserId = (session?.user as { id?: string } | undefined)?.id || "";
  const isOwner = trip.participants.some(
    (p) => p.id === currentUserId && p.role === "owner"
  );
  const sym = currencySymbol(trip.settings.currency);

  const archive = () => {
    setStatus.mutate({ tripId: trip.settings.id, status: "completed" }, {
      onSuccess: () => {
        toast.success("Поездка завершена и заархивирована 🏁");
        setConfirming(false);
      },
      onError: (e) => toast.error(e instanceof Error ? e.message : "Не получилось"),
    });
  };

  return (
    <section className="rounded-2xl border bg-card p-5">
      <div className="flex items-start gap-3">
        <Flag className="mt-1 size-5 shrink-0 text-primary" aria-hidden />
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <h2 className="w-full font-semibold">{hasDebts ? "Расчёты с друзьями" : "Итоги поездки"}</h2>
          {hasDebts ? (
            <>
              <p className="w-full text-sm text-muted-foreground">
                Участникам осталось вернуть{" "}
                <b className="text-foreground">
                  {moneyExact(sym, debtTotal)}
                </b>.
              </p>
              <button
                type="button"
                onClick={() => openBudget("summary")}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground active:scale-[0.98] transition-transform"
              >
                <Scale className="size-4" /> Посмотреть долги
              </button>
            </>
          ) : (
            <>
              <p className="w-full text-sm text-muted-foreground">
                {hadSpending
                  ? "Все долги закрыты."
                  : "Общих расходов нет."}
              </p>
              {/* Поездка без общих трат тоже может содержать фото, записи и посещённые места. */}
              <button
                type="button"
                onClick={onShowRecap}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground motion-safe:transition-transform motion-safe:active:scale-[0.98]"
              >
                Смотреть итоги →
              </button>
            </>
          )}

          {isOwner &&
            (confirming ? (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <span className="text-xs text-muted-foreground">Отправить поездку в архив?</span>
                <button
                  type="button"
                  onClick={archive}
                  disabled={setStatus.isPending}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-primary px-3.5 text-xs font-medium text-primary-foreground active:scale-[0.98] transition-transform disabled:opacity-50"
                >
                  {setStatus.isPending ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Archive className="size-3.5" />
                  )}
                  В архив
                </button>
                <button
                  type="button"
                  onClick={() => setConfirming(false)}
                  className="inline-flex min-h-11 items-center gap-1 rounded-xl border border-input px-3.5 text-xs font-medium active:scale-[0.98] transition-transform"
                >
                  <X className="size-3.5" /> Отмена
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirming(true)}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-input bg-background px-3.5 text-xs font-medium text-muted-foreground hover:text-foreground active:scale-[0.98] transition-transform"
              >
                <Archive className="size-3.5" /> Архивировать поездку
              </button>
            ))}
        </div>
      </div>
    </section>
  );
}
