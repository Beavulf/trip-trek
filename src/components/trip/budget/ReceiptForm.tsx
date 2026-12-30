"use client";

import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Check, Loader2, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useRateFor } from "@/hooks/trip/use-currency";
import type { Participant, TripDay } from "@/lib/types";
import { currencySymbol } from "@/lib/currencies";
import { toBaseCurrency } from "@/lib/budget/convert";
import { fromCents, toCents } from "@/lib/budget/money";
import { moneyExact } from "@/lib/budget/format";
import { MAX_RECEIPT_ITEMS, parseReceipt, receiptCents, receiptPlan } from "@/lib/budget/receipt";
import { CurrencySelect } from "../currency-select";
import { FxHint } from "../fx-hint";
import { StickySubmit } from "../quick-add/StickySubmit";
import { CategoryField } from "./CategoryField";
import { ReceiptScan } from "./ReceiptScan";

type Props = {
  tripId: string; userId: string; participants: Participant[]; days: TripDay[];
  initial: { amount: string; category: string; paidById: string; dayId: string; currencyCode: string };
  saving: boolean; setSaving: (value: boolean) => void; onDone: () => void;
};
type Row = { key: number; name: string; amount: string; people: string[] };
const field = "w-full min-w-0 min-h-11 rounded-xl border border-input bg-background px-2.5 py-2 text-base";
const action = "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border px-3 text-sm font-medium hover:bg-muted disabled:opacity-50";

function newId() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  // В локальной сети браузер может не предоставлять randomUUID.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  return Array.from(bytes, (b, i) => ([4, 6, 8, 10].includes(i) ? "-" : "") + b.toString(16).padStart(2, "0")).join("");
}

export function ReceiptForm({ tripId, userId, participants, days, initial, saving, setSaving, onDone }: Props) {
  const client = useQueryClient();
  const [currency, setCurrency] = useState(initial.currencyCode);
  const [category, setCategory] = useState(initial.category);
  const [paidById, setPayer] = useState(initial.paidById);
  const [dayId, setDay] = useState(initial.dayId);
  const [total, setTotal] = useState(initial.amount);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const next = useRef(0);
  const pending = useRef(false);
  const receiptId = useRef("");
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const fx = useRateFor(currency);
  const people = participants.map(p => p.id);
  const row = (name = "", amount = ""): Row => ({
    key: next.current++, name, amount, people: people.length === 1 ? people : [],
  });
  const edit = (key: number, patch: Partial<Row>) => {
    setError("");
    setRows(old => old.map(item => item.key === key ? { ...item, ...patch } : item));
  };
  const parse = () => {
    const result = parseReceipt(text, currency);
    if (!result.rows) return setError(result.error);
    setRows(result.rows.map(line => row(line.name, line.amount)));
    if (result.total) setTotal(result.total);
    setText("");
    setError("");
  };
  const items = rows.map(r => ({ name: r.name.trim(), cents: receiptCents(r.amount) ?? 0, people: r.people }));
  const sum = items.reduce((n, item) => n + item.cents, 0);
  const totalCents = receiptCents(total) ?? 0;
  const usd = toBaseCurrency(fromCents(totalCents), currency, fx.rates) ?? 0;
  const input = {
    tripId, userId, receiptId: "", currency, category, paidById, dayId: dayId || undefined,
    totalCents, totalUsdCents: toCents(usd), items,
  };
  const plan = receiptPlan(input);
  const unavailable = !people.includes(paidById) || items.some(item => item.people.some(id => !people.includes(id)));
  const money = (n: number) => moneyExact(currencySymbol(currency), fromCents(n));
  const problem = !items.length ? "Разберите текст или добавьте позицию."
    : text.trim() ? "Разберите новый текст или очистите его."
    : unavailable ? "Состав изменился. Выберите плательщика и участников заново."
    : dayId && !days.some(d => d.id === dayId) ? "Выберите день поездки заново."
    : !totalCents ? "Укажите итог чека для сверки."
    : !fx.ready ? "Для пересчёта нужен курс валюты."
    : plan.error ?? "";

  const submit = async () => {
    if (pending.current || saving || problem || !plan.expenses) return;
    pending.current = true;
    setSaving(true);
    setError("");
    try {
      // При потере ответа сохраняем в этой вкладке только номер операции.
      // Повтор после закрытия формы также проходит серверную сверку позиций.
      const key = "tt_receipt_pending:" + userId + ":" + tripId;
      try { receiptId.current ||= sessionStorage.getItem(key) ?? ""; } catch { /* приватный режим */ }
      receiptId.current ||= newId();
      try { sessionStorage.setItem(key, receiptId.current); } catch { /* номер остаётся в форме */ }
      const response = await fetch("/api/expenses/receipt", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...input, receiptId: receiptId.current }),
      });
      const result = await response.json();
      const confirmed = response.ok && result?.saved === items.length;
      if (confirmed || response.status === 409) {
        try {
          if (sessionStorage.getItem(key) === receiptId.current) sessionStorage.removeItem(key);
        } catch { /* хранилище недоступно */ }
      }
      if (!mounted.current) return;
      if (!confirmed) {
        setError(result?.error || "Не удалось подтвердить чек. Проверьте историю трат.");
        return;
      }
      toast.success(result.repeated ? "Этот чек уже сохранён" : `Чек сохранён · позиций ${result.saved}`);
      onDone();
    } catch {
      setError("Нет подтверждения. Повторите отправку в этом окне, чтобы не добавить чек дважды.");
    } finally {
      void client.invalidateQueries({ queryKey: ["expenses", tripId] });
      void client.invalidateQueries({ queryKey: ["trip", tripId] });
      pending.current = false;
      if (mounted.current) setSaving(false);
    }
  };

  return <>
    <fieldset disabled={saving} className="min-w-0 space-y-3">
      <p className="text-sm text-muted-foreground">Каждая позиция станет отдельной тратой. Выберите, кто делит её поровну.</p>
      <div className="grid grid-cols-2 gap-2">
        <label className="min-w-0 text-xs text-muted-foreground">Валюта чека
          <CurrencySelect className={field + " mt-1 text-foreground"} value={currency} onChange={setCurrency} ariaLabel="Валюта чека" />
        </label>
        <label className="min-w-0 text-xs text-muted-foreground">Кто заплатил
          <select className={field + " mt-1 text-foreground"} value={paidById} onChange={e => setPayer(e.target.value)}>
            {!people.includes(paidById) && <option value="">Выберите</option>}
            {participants.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
      </div>
      <CategoryField value={category} onChange={setCategory} />
      <label className="block text-xs text-muted-foreground">День чека
        <select className={field + " mt-1 text-foreground"} aria-label="День чека" value={dayId} onChange={e => setDay(e.target.value)}>
          <option value="">Без дня</option>
          {!!dayId && !days.some(d => d.id === dayId) && <option value={dayId}>День недоступен</option>}
          {days.map(d => <option key={d.id} value={d.id}>День {d.dayNumber} · {d.city}</option>)}
        </select>
      </label>
      {(!rows.length || text) && <div className="space-y-2">
        <label className="block text-sm font-medium">Текст чека
          <textarea className={field + " mt-1 block font-normal"} value={text} rows={3} maxLength={12000}
            placeholder={"Пицца 12,50\nЧай 2\nИтого 14,50"} onChange={e => { setText(e.target.value); setError(""); }} />
        </label>
        <p className="text-xs text-muted-foreground">Одна строка на позицию. В конце укажите цену за всё количество.</p>
        <div className="grid gap-2">
          <ReceiptScan onText={value => setText(current => current.trim() ? current.trimEnd() + "\n" + value : value)} />
          <button type="button" className={action + " flex-1 text-primary"} onClick={parse} disabled={!text.trim()}>
            {rows.length ? "Заменить позиции" : "Разобрать чек"}
          </button>
        </div>
      </div>}
      {rows.map((r, i) => <div className="space-y-2 rounded-xl border p-2" key={r.key} role="group" aria-label={`Позиция ${i+1}`}>
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(5rem,32%)_2.75rem] gap-1">
          <input className={field} placeholder="Название" aria-label={`Название позиции ${i+1}`} value={r.name} maxLength={200}
            onChange={e => edit(r.key, { name: e.target.value })} />
          <input className={field} placeholder="Цена" inputMode="decimal" aria-label={`Цена позиции ${i+1}`} maxLength={20} value={r.amount}
            onChange={e => edit(r.key, { amount: e.target.value })} />
          <button type="button" aria-label={`Удалить позицию ${i+1}`} className="grid min-h-11 place-items-center text-muted-foreground"
            onClick={() => {setError(""); setRows(rows.filter(item => item.key !== r.key));}}><Trash2 className="size-4" /></button>
        </div>
        {(!items[i].cents || !r.name.trim() || r.name.length > 200) && <p className="text-xs text-destructive">Проверьте название и цену этой строки.</p>}
        <div className="flex flex-wrap items-center gap-1">
          {r.people.some(id => !people.includes(id)) && <button className={action} type="button"
            onClick={() => edit(r.key, { people: [] })}>Сбросить выбор</button>}
          {participants.length > 1 && <button className="min-h-11 px-2 text-xs font-medium text-primary" type="button"
            onClick={() => edit(r.key, { people })}>Все</button>}
          {participants.map(p => {
            const selected = r.people.includes(p.id);
            return <button className={action + " min-w-0 max-w-full aria-pressed:border-primary aria-pressed:bg-primary/10"} key={p.id}
              type="button" aria-pressed={selected} onClick={() => edit(r.key, { people: selected ? r.people.filter(id => id !== p.id) : [...r.people, p.id] })}>
              {selected && <Check className="size-3.5 shrink-0" aria-hidden />}<span className="truncate">{p.name}</span>
            </button>;
          })}
        </div>
      </div>)}
      <button className={action + " w-full"} type="button" disabled={rows.length >= MAX_RECEIPT_ITEMS}
        onClick={() => { setRows([...rows, row()]); setError(""); }}><Plus className="size-4" />Добавить позицию</button>
      <label className="block text-sm font-medium">Итог чека · {currency}
        <input aria-label="Итог чека" className={field + " mt-1"} placeholder="0,00" inputMode="decimal" maxLength={20}
          value={total} onChange={e => {setTotal(e.target.value); setError("");}} />
      </label>
      <div className="text-xs text-muted-foreground"><FxHint code={currency} amountNum={fromCents(totalCents)} amountUSD={usd} fx={fx} withRate /></div>
      {plan.shares && !problem && <div className="rounded-xl bg-muted/50 p-3 text-sm">
        <p className="mb-1 font-medium">Доли в бюджете</p>
        {participants.filter(p => plan.shares.has(p.id)).map(p => <div key={p.id} className="flex justify-between gap-2">
          <span className="truncate">{p.name}</span><span className="tabular-nums">{moneyExact("$", fromCents(plan.shares.get(p.id)!))}</span>
        </div>)}
      </div>}
    </fieldset>
    <StickySubmit>
      <div role="status" className="mb-1.5 space-y-1 text-center text-xs">
        {!!rows.length && <p className="font-medium tabular-nums">По позициям {money(sum)}
          {!!totalCents && (sum === totalCents ? " · Итог совпадает" :
            ` · ${sum > totalCents ? "Лишние" : "Не хватает"} ${money(Math.abs(sum - totalCents))}`)}
        </p>}
        {error ? <p className="text-destructive">{error}</p> : problem && <p className="text-muted-foreground">{problem}</p>}
      </div>
      <button type="button" className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary px-2 text-base font-semibold text-primary-foreground disabled:opacity-50"
        disabled={saving || !!problem} onClick={submit}>
        {saving && <Loader2 className="size-4 animate-spin" />}
        {saving ? "Сохраняем…" : "Сохранить чек"}{!problem && " · " + moneyExact("$", usd)}
      </button>
    </StickySubmit>
  </>;
}
