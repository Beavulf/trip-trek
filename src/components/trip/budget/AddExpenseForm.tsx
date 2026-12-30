"use client";

import { useState } from "react";
import { Wallet, Plus, Users, Check, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { useTrip, useAddExpense, useCurrentTripId } from "@/hooks/use-trip";
import { useRateFor } from "@/hooks/trip/use-currency";
import { useAuth } from "@/hooks/use-auth";
import { EXPENSE_CATEGORIES } from "@/lib/types";
import { CurrencySelect } from "@/components/trip/currency-select";
import { expenseSelectableParticipants } from "@/lib/budget";
import { toBaseCurrency } from "@/lib/budget/convert";
import { expenseShareText, moneyExact } from "@/lib/budget/format";
import { FxHint } from "../fx-hint";
import { getSavedCurrency, saveCurrency, clearSavedCurrency } from "@/lib/currency-pref";
import { StickySubmit } from "../quick-add/StickySubmit";
import { CategoryField } from "./CategoryField";
import { ReceiptForm } from "./ReceiptForm";

interface AddExpenseFormProps {
  onDone: () => void;
}

export function AddExpenseForm({ onDone }: AddExpenseFormProps) {
  const tripId = useCurrentTripId();
  const { data: trip } = useTrip();
  const add = useAddExpense();
  const { data: session } = useAuth();
  const currentUserId = (session?.user as { id?: string } | undefined)?.id || "";
  const [mode, setMode] = useState<"single" | "receipt" | "back">("single");
  const [savingReceipt, setSavingReceipt] = useState(false);

  const [amount, setAmount] = useState("");
  const [chosenCurrency, setCurrencyCode] = useState(() => getSavedCurrency(tripId));
  const currencyCode = chosenCurrency || trip?.settings?.currency || "USD";
  // Запоминаем валюту по умолчанию: иначе следующая трата снова открывается в USD, и «85» в юанях
  // легко записать как $85 (ошибка в 7 раз). Снять галочку — забыть выбор
  const [rememberCurrency, setRememberCurrency] = useState(true);
  const [category, setCategory] = useState("food");
  const [description, setDescription] = useState("");
  const [paidById, setPaidById] = useState(
    currentUserId || expenseSelectableParticipants(trip?.participants ?? [])[0]?.id || ""
  );
  // Форма монтируется только при открытом шите, когда trip уже в кэше —
  // дефолт дня берём initializer'ом: текущий день поездки, до старта — день 1.
  // «Без дня» раньше был дефолтом, и траты молча выпадали из аналитики по дням
  const [dayId, setDayId] = useState(() => {
    if (!trip?.days?.length) return "";
    return (
      trip.days.find((d) => d.dayNumber === trip.currentDayNumber)?.id ??
      trip.days[0]?.id ??
      ""
    );
  });
  // null = юзер ещё не трогал выбор → дефолт «только плательщик» (по умолчанию я — личная трата)
  // выводим на рендере (тот же приём, что в quick-add/ExpenseForm)
  const [splitOverride, setSplitOverride] = useState<Set<string> | null>(null);

  // Зрители вне денег: ни плательщиком, ни «за кого» их не выбрать (и по умолчанию на них не делится)
  const participants = expenseSelectableParticipants(trip?.participants ?? []);
  const splitUsers = splitOverride ?? new Set(paidById ? [paidById] : []);
  // В поездке в одиночку платить и делить некому: блоки «Кто заплатил» и «За кого» скрываем
  const canSplit = participants.length > 1;

  const toggleUser = (id: string) => {
    const next = new Set(splitUsers);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSplitOverride(next);
  };

  // "Выбрать всех"
  const selectAll = () => {
    setSplitOverride(new Set(participants.map(p => p.id)));
  };

  // Конвертация в USD (единая валюта хранения). Нет курса — отправка заблокирована, а не «курс 1»
  const fx = useRateFor(currencyCode);
  const amountNum = parseFloat(amount) || 0;
  const amountUSD = toBaseCurrency(amountNum, currencyCode, fx.rates) ?? 0;
  const shareText = expenseShareText(amountUSD, splitUsers.size);

  const submit = async () => {
    if (!Number.isFinite(amountNum) || amountNum <= 0) {
      toast.error("Введите сумму больше нуля");
      return;
    }
    if (!paidById) {
      toast.error("Выберите кто заплатил");
      return;
    }
    if (!fx.ready) {
      toast.error(`Курс ${currencyCode} ещё не загрузился`, { description: "Подожди секунду, повтори или выбери USD" });
      return;
    }
    if (!Number.isFinite(amountUSD) || Math.round(amountUSD * 100) < 1) {
      toast.error("После пересчёта сумма должна быть не меньше $0,01");
      return;
    }
    if (splitUsers.size === 0) {
      toast.error("Выберите хотя бы одного участника траты");
      return;
    }

    // Сохраняем валюту если выбрана галочка (scoped по trip)
    if (rememberCurrency && tripId) {
      saveCurrency(tripId, currencyCode);
    }

    // splitWith = все участники КРОМЕ плательщика
    const splitWithArr = Array.from(splitUsers).filter(id => id !== paidById);
    // excludeSelf = плательщик НЕ в splitUsers (купил только для других)
    const excludeSelf = !splitUsers.has(paidById);

    try {
      await add.mutateAsync({
        tripId,
        amount: Math.round(amountUSD * 100) / 100,
        category,
        // Без описания — название категории («Питание»): сумма и категория — минимум для записи траты
        description: description.trim() || EXPENSE_CATEGORIES[category]?.label || "Трата",
        paidById,
        dayId: dayId || undefined,
        splitWith: splitWithArr,
        excludeSelf,
        // Сохраняем оригинальную сумму и валюту, чтобы показать «изначально 100 ¥» в истории трат.
        originalAmount: amountNum,
        originalCurrency: currencyCode,
      });

      // Подсказка — только после реального успеха
      if (splitWithArr.length > 0) {
        const payer = trip?.participants.find(p => p.id === paidById);
        const names = trip?.participants
          .filter(p => splitWithArr.includes(p.id))
          .map(p => p.name)
          .join(", ");
        toast.success("Трата добавлена 💸", {
          description: excludeSelf
            ? `${names} → ${payer?.name || "тебе"}. ${shareText}`
            : shareText,
          duration: 5000,
        });
      } else {
        const usdText = moneyExact("$", amountUSD);
        toast.success("Трата добавлена 💸", { description: currencyCode === "USD" ? usdText : `${amountNum} ${currencyCode} → ${usdText}` });
      }
      setAmount(""); setDescription("");
      onDone();
    } catch (err) {
      toast.error("Не удалось добавить трату", {
        description: err instanceof Error ? err.message : "Попробуйте ещё раз",
      });
      // НЕ закрываем форму — пусть пользователь видит что ввёл
    }
  };

  return (
    <div className="space-y-3">
      <div role="group" aria-label="Способ добавления" className="grid grid-cols-2 gap-1 rounded-2xl bg-muted p-1">
        {(["single", "receipt"] as const).map(key => (
          <button key={key} type="button" disabled={savingReceipt || add.isPending}
            className="min-h-11 rounded-xl px-1 text-sm font-medium text-muted-foreground aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-sm"
            aria-pressed={key === "receipt" ? mode === "receipt" : mode !== "receipt"}
            onClick={() => setMode(key === "receipt" ? key : mode === "single" ? mode : "back")}>
            {key === "receipt" ? "Чек по позициям" : "Одна трата"}
          </button>
        ))}
      </div>
      {mode !== "single" && <div hidden={mode !== "receipt"}>
        <ReceiptForm key={`${tripId}:${currentUserId}`} tripId={tripId} userId={currentUserId}
          initial={{ amount, category, paidById, dayId, currencyCode }} participants={participants}
          days={trip?.days ?? []} saving={savingReceipt} setSaving={setSavingReceipt} onDone={onDone} />
      </div>}
      <div hidden={mode === "receipt"} className="space-y-3">
      {/* Сумма + валюта — сразу в фокусе, крупные (аудит 2026-10-06: submit был
          за пределами первого экрана, поля шли вразнобой) */}
      <div className="grid grid-cols-[1fr_auto] gap-2 items-end">
        <div>
          <label className="text-xs text-muted-foreground mb-1 block">Сумма</label>
          <input
            type="number"
            inputMode="decimal"
            aria-label="Сумма"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
            enterKeyHint="done"
            placeholder="0"
            min="0"
            className="w-full rounded-xl border border-input bg-background px-3 py-2.5 text-2xl font-bold input-mobile"
          />
        </div>
        <div>
          <label className="text-xs text-muted-foreground mb-1 block">Валюта</label>
          <CurrencySelect
            value={currencyCode}
            onChange={(code) => {
              setCurrencyCode(code);
            }}
            className="rounded-xl border border-input bg-background px-2 py-3.5 text-base input-mobile min-w-[6.5rem]"
          />
        </div>
      </div>

      {/* Конвертация + галочка запомнить */}
      <div className="flex items-center justify-between text-[11px] -mt-1">
        <FxHint code={currencyCode} amountNum={amountNum} amountUSD={amountUSD} fx={fx} withRate />
        <label className="flex items-center gap-1.5 cursor-pointer active:scale-95 transition-transform shrink-0 min-h-9">
          <input
            type="checkbox"
            checked={rememberCurrency}
            onChange={(e) => {
              setRememberCurrency(e.target.checked);
              if (!tripId) return;
              if (e.target.checked) {
                saveCurrency(tripId, currencyCode);
              } else {
                clearSavedCurrency(tripId);
              }
            }}
            className="size-3.5 accent-primary"
          />
          <span className="text-muted-foreground">Запомнить {currencyCode}</span>
        </label>
      </div>

      <input
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        aria-label="Описание траты"
        placeholder="Описание (необязательно)"
        maxLength={500}
        className="w-full rounded-xl border border-input bg-background px-3 py-2.5 text-base input-mobile"
      />

      <CategoryField value={category} onChange={setCategory} />

      {/* Кто заплатил */}
      {canSplit && (
      <div>
        <label className="text-xs text-muted-foreground mb-1 block flex items-center gap-1">
          <Wallet className="size-3" /> Кто заплатил?
        </label>
        <div className="flex gap-1.5 flex-wrap">
          {participants.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setPaidById(p.id)}
              aria-pressed={paidById === p.id}
              className={cn(
                "flex items-center gap-1.5 px-2.5 min-h-10 rounded-xl text-sm font-medium transition-colors active:scale-[0.97]",
                paidById === p.id
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "bg-background border border-input hover:bg-accent"
              )}
            >
              <div className="size-5 rounded-full grid place-items-center text-[10px]" style={{ background: p.color }}>
                {p.emoji}
              </div>
              {p.name}
            </button>
          ))}
        </div>
      </div>
      )}

      {/* Участники траты */}
      {canSplit && (
      <div>
        <div className="flex flex-wrap items-center justify-between mb-1">
          <label className="text-xs text-muted-foreground flex items-center gap-1">
            <Users className="size-3" /> За кого?
          </label>
          <div className="flex items-center">
            {/* Личная трата одним тапом: без ручного снятия галочек с остальных */}
            <button
              type="button"
              onClick={() => setSplitOverride(new Set([paidById]))}
              className="text-xs text-primary font-medium active:scale-95 transition-transform min-h-11 px-2"
            >
              {paidById === currentUserId ? "Только я" : "Только плательщик"}
            </button>
            <button
              type="button"
              onClick={selectAll}
              className="text-xs text-primary font-medium active:scale-95 transition-transform min-h-11 px-2"
            >
              Выбрать всех
            </button>
          </div>
        </div>
        <div className="bg-background rounded-xl border border-input p-1.5 space-y-0.5">
          {participants.map((p) => {
            const checked = splitUsers.has(p.id);
            const isPayer = p.id === paidById;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => toggleUser(p.id)}
                aria-pressed={checked}
                className={cn(
                  "w-full flex items-center gap-2 p-2 rounded-lg text-sm transition-colors active:scale-[0.98] min-h-11",
                  "hover:bg-accent active:bg-accent",
                  checked && "bg-primary/10"
                )}
              >
                <div className={cn(
                  "size-5 rounded-md border-2 grid place-items-center shrink-0 transition-colors",
                  checked ? "bg-primary border-primary" : "border-input"
                )}>
                  {checked && <Check className="size-3 text-primary-foreground" />}
                </div>
                <div className="size-6 rounded-full grid place-items-center text-[10px]" style={{ background: p.color }}>
                  {p.emoji}
                </div>
                <span className="flex-1 text-left">{p.name}</span>
                {isPayer && <span className="text-[10px] text-muted-foreground bg-muted px-1.5 py-0.5 rounded">плательщик</span>}
              </button>
            );
          })}
        </div>
      </div>
      )}

      <div>
        <label className="text-xs text-muted-foreground mb-1 block">День</label>
        <select value={dayId} onChange={(e) => setDayId(e.target.value)} className="w-full rounded-xl border border-input bg-background px-3 py-2.5 text-sm input-mobile min-h-11">
          <option value="">Без дня</option>
          {trip?.days.map((d) => (
            <option key={d.id} value={d.id}>День {d.dayNumber} · {d.city}</option>
          ))}
        </select>
      </div>

      <StickySubmit>
        {canSplit && (
          <p role="status" className={cn("mb-1.5 text-center text-xs tabular-nums", splitUsers.size ? "text-muted-foreground" : "text-destructive")}>
            {splitUsers.size === 0
              ? "Выбери хотя бы одного участника"
              : splitUsers.has(paidById) && splitUsers.size === 1
                ? "Личная трата, без долгов"
                : `${shareText} · ${splitUsers.has(paidById) ? "с плательщиком" : "без плательщика"}`}
          </p>
        )}
        <button
          type="button"
          onClick={submit}
          disabled={add.isPending || !fx.ready}
          className="w-full rounded-xl bg-primary text-primary-foreground py-3.5 min-h-[48px] text-base font-medium flex items-center justify-center gap-2 active:scale-[0.98] transition-transform disabled:opacity-50"
        >
          {add.isPending ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
          {/* Сумма в USD прямо на кнопке: видно, что именно запишется (особенно при вводе в юанях и т.п.) */}
          Добавить трату{amountUSD > 0 ? ` · ${moneyExact("$", amountUSD)}` : ""}
        </button>
      </StickySubmit>
      </div>
    </div>
  );
}
