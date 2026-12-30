"use client";

import { useEffect, useRef, useState } from "react";
import { useCurrentTripId, useExpenses, useTrip } from "@/hooks/use-trip";
import { calculateSettlements, moneyParticipants } from "@/lib/budget";
import { isOptimisticExpenseId } from "@/hooks/trip/use-expenses";
import {
  debtClearSeenKey,
  debtHadKey,
  recapSeenKey,
  shouldAutoRecap,
  shouldCelebrateDebts,
} from "@/lib/celebrations";
import { CelebrationOverlay } from "../celebration-overlay";
import { RecapSheet } from "./recap-sheet";
import { TripFinishedBanner } from "./TripFinishedBanner";

// Оркестратор финала поездки: баннер + авто-моменты «долги закрыты» и «Итоги».
// Все пороги — чистые правила lib/celebrations; здесь только данные: один момент за раз,
// автопоказ «Итогов» ждёт закрытия праздника, а кнопкой «Итоги поездки» они открываются всегда.
export function TripFinale() {
  const tripId = useCurrentTripId();
  const { data: trip } = useTrip();
  const { data: expenses, isError, isPaused, refetch } = useExpenses();
  const [debtsClearOpen, setDebtsClearOpen] = useState(false);
  const [recapOpen, setRecapOpen] = useState(false);
  // «Итоги» поставлены в очередь после праздника: ref, чтобы эффекты не зависели от UI-состояния
  const queueBusy = useRef(false);

  const failed = isError || isPaused;
  const ready = !!tripId && !!trip && !!expenses && !failed && !expenses.some((e) => isOptimisticExpenseId(e.id));
  // Родитель уже определил конец поездки, в том числе по длительности при пустом endDate.
  const finished = trip?.trip?.status !== "completed";
  // Те же «участники денег», что в баннере и на вкладке Бюджет: долги ушедших не превращаются в «чисто»
  const people = trip ? moneyParticipants(trip.participants, trip.formerParticipants, expenses ?? []) : [];
  const settlements = trip ? calculateSettlements(expenses ?? [], people) : [];
  const debtTotal = settlements.reduce((s, x) => s + x.amount, 0);
  const hasDebts = debtTotal > 0.005;
  const hadSpending = (expenses ?? []).some((e) => e.category !== "settlement");

  useEffect(() => {
    if (!ready || !finished || !tripId) return;
    const get = (k: string): string | null => {
      try {
        return localStorage.getItem(k);
      } catch {
        return null; // приватный режим — без праздников
      }
    };
    const mark = (k: string) => {
      try {
        localStorage.setItem(k, "1");
      } catch {
        /* приватный режим */
      }
    };

    if (hasDebts) {
      mark(debtHadKey(tripId));
      return;
    }
    const had = !!get(debtHadKey(tripId));
    if (shouldCelebrateDebts(had, true, !!get(debtClearSeenKey(tripId)))) {
      // Дайте Обзору открыться. Если человек уже ушёл, событие ещё не показано.
      const t = setTimeout(() => {
        mark(debtClearSeenKey(tripId));
        queueBusy.current = shouldAutoRecap({ finished: true, hasDebts: false, hadSpending, seen: !!get(recapSeenKey(tripId)) });
        if (queueBusy.current) mark(recapSeenKey(tripId));
        setDebtsClearOpen(true);
      }, 700);
      return () => clearTimeout(t);
    }
    if (queueBusy.current) return; // recap ждёт закрытия праздника
    if (shouldAutoRecap({ finished: true, hasDebts: false, hadSpending, seen: !!get(recapSeenKey(tripId)) })) {
      // Сначала показываем Обзор. Метку ставим при открытии, чтобы размонтирование не погасило показ.
      const t = setTimeout(() => {
        mark(recapSeenKey(tripId));
        setRecapOpen(true);
      }, 1000);
      return () => clearTimeout(t);
    }
  }, [ready, finished, tripId, hasDebts, hadSpending]);

  const closeDebtsClear = () => {
    setDebtsClearOpen(false);
  };

  // «Итоги поездки» — открыть сразу; флаг очереди гасим, чтобы эффект ниже не переоткрыл лист через 350мс
  const closeDebtsOpenRecap = () => {
    queueBusy.current = false;
    closeDebtsClear();
    setRecapOpen(true);
  };

  // Праздник закрылся (любым путём) — если «Итоги» были в очереди, открыть их следом
  useEffect(() => {
    if (debtsClearOpen || !queueBusy.current) return;
    queueBusy.current = false;
    const t = setTimeout(() => setRecapOpen(true), 350);
    return () => clearTimeout(t);
  }, [debtsClearOpen]);

  if (!finished) return null;
  if (failed) {
    return (
      <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border bg-card px-4 py-2 text-sm">
        Не удалось проверить долги.
        <button type="button" className="min-h-11 font-semibold text-primary" onClick={() => void refetch()}>Повторить</button>
      </div>
    );
  }
  if (!ready) return <div className="h-28 rounded-2xl shimmer" aria-busy="true" aria-label="Проверяем долги" />;

  return (
    <>
      <TripFinishedBanner debtTotal={debtTotal} hadSpending={hadSpending} onShowRecap={() => setRecapOpen(true)} />
      <CelebrationOverlay
        open={debtsClearOpen}
        onOpenChange={(v) => {
          if (!v) closeDebtsClear();
        }}
        emoji="🤝"
        title="Все долги закрыты!"
        subtitle="Ни одного хвоста — поездка завершена красиво."
        actions={[
          { label: "Итоги поездки", onClick: closeDebtsOpenRecap },
          { label: "Понятно", onClick: () => closeDebtsClear() },
        ]}
      />
      <RecapSheet open={recapOpen} onOpenChange={setRecapOpen} />
    </>
  );
}
