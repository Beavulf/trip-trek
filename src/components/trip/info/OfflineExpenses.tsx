"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { OFFLINE_UPDATE } from "@/lib/offline-copy";
import { cancelRejectedExpense, type Entry, expenseIssue, pendingExpenses, queueExpense, rejectedExpense } from "@/lib/budget/offline-expenses";
import { parseTravelPack, travelPackSource } from "@/lib/travel-pack";

function subscribe(refresh: () => void) {
  window.addEventListener("storage", refresh);
  window.addEventListener(OFFLINE_UPDATE, refresh);
  return () => {
    window.removeEventListener("storage", refresh);
    window.removeEventListener(OFFLINE_UPDATE, refresh);
  };
}

export function OfflineExpenses({ user, trip, online, currency, editable }: {
  user: string; trip: string; online: boolean; currency?: string; editable?: boolean;
}) {
  // При отказе меняется причина при том же количестве. Снимок для React
  // должен быть стабильным и учитывать эти изменения.
  const snapshot = useSyncExternalStore(subscribe, () => JSON.stringify(pendingExpenses(user, trip)), () => "[]");
  const pending = useMemo<Entry[]>(() => JSON.parse(snapshot), [snapshot]);
  const count = pending.length;
  const [draftCurrency, setDraftCurrency] = useState("");
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const raw = useSyncExternalStore(subscribe, () => currency ? null : travelPackSource(trip, user), () => null);
  const pack = useMemo(() => parseTravelPack(raw, trip, user), [raw, trip, user]);
  const code = draftCurrency || currency || pack?.currency;
  const showForm = (!online || amount || description) && (editable ?? pack?.canEdit) && code;
  const sync = () => window.dispatchEvent(new Event("triptrek:sync-expenses"));
  if (!count && !showForm) return null;
  return (
    <section className="min-w-0 space-y-2 rounded-2xl border bg-card px-3 py-2 text-sm">
      {count > 0 && <div role="status" className="flex flex-wrap items-center justify-between gap-2">
        <p>Ожидают отправки · {count}</p>
        {online && pending.some(row => !rejectedExpense(row)) && <button type="button" className="min-h-11 px-2 font-semibold text-primary" onClick={sync}>Отправить</button>}
      </div>}
      {count > 0 && (
        <ul className="max-h-60 divide-y overflow-y-auto overscroll-contain">
          {pending.map(row => (
            <li key={row.offlineId} className="py-2">
              <p className="flex flex-wrap justify-between gap-x-2">
                <span className="min-w-0 [overflow-wrap:anywhere]">{row.description}</span>
                <strong className="tabular-nums">{row.originalAmount.toLocaleString("ru-RU")} {row.originalCurrency}</strong>
              </p>
              {row.issue && <p className="text-xs leading-relaxed text-muted-foreground">{expenseIssue[row.issue]}</p>}
              {rejectedExpense(row) && (
                <button type="button" className="min-h-11 font-medium text-destructive" onClick={() => {
                  if (!window.confirm(`Убрать «${row.description}» из очереди? Эта трата не была отправлена в бюджет.`)) return;
                  if (!cancelRejectedExpense(user, trip, row.offlineId)) toast.error("Не удалось убрать запись. Обновите список.");
                }}>Убрать из очереди</button>
              )}
            </li>
          ))}
        </ul>
      )}
      {showForm && <details>
        <summary className="cursor-pointer py-3 font-semibold">Записать личную трату</summary>
        <form className="space-y-3 pb-2" onSubmit={(event) => {
          event.preventDefault();
          const value = Number(amount.trim().replace(",", "."));
          if (!/^\d+([.,]\d{1,2})?$/.test(amount.trim()) || value <= 0 || value > 1_000_000) {
            toast.error("Введите сумму от 0,01 до 1 000 000");
            return;
          }
          if (!queueExpense({ tripId: trip, paidById: user, originalAmount: value, originalCurrency: code,
            category: "other", description: description.trim() || "Личная трата" })) {
            toast.error("Не удалось сохранить. Проверьте свободное место и доступ к хранилищу.");
            return;
          }
          setDraftCurrency("");
          setAmount("");
          setDescription("");
          toast.success("Трата сохранена на устройстве");
          if (navigator.onLine) sync();
        }}>
          <p className="text-xs leading-relaxed text-muted-foreground">Запишем в «Прочее» без разделения с друзьями. Пересчитаем по курсу при отправке. До отправки не выходите из аккаунта.</p>
          <label className="block">Сумма в {code}
            <input inputMode="decimal" required className="mt-1 min-h-11 w-full rounded-xl border bg-background px-3 text-base" value={amount} onChange={e => { setDraftCurrency(code); setAmount(e.target.value); }} />
          </label>
          <label className="block">На что потратили
            <input maxLength={500} className="mt-1 min-h-11 w-full rounded-xl border bg-background px-3 text-base" value={description} onChange={e => { setDraftCurrency(code); setDescription(e.target.value); }} />
          </label>
          <button type="submit" className="min-h-11 w-full rounded-xl bg-primary font-semibold text-primary-foreground">Сохранить трату</button>
        </form>
      </details>}
    </section>
  );
}
