"use client";

import { useRef, useState } from "react";
import { Pencil, Check, X, CalendarDays, ChevronDown } from "lucide-react";
import { toast } from "sonner";
import { cn, plural } from "@/lib/utils";
import { budgetMeter } from "@/lib/budget/overview";
import type { BudgetForecast } from "@/lib/budget/forecast";
import { moneyExact, moneyWhole } from "@/lib/budget/format";
import { useCurrentTripId, useUpdateTripBudget } from "@/hooks/use-trip";
import { BudgetMeter } from "./BudgetMeter";

interface BudgetHeroProps {
  forecast: BudgetForecast;
  totalBudget: number;
  currencySymbol?: string;
  /** Зритель деньги не правит: карандаш скрыт */
  canEdit?: boolean;
  /** Откуда общий бюджет: "members" — сумма личных бюджетов участников (см. /api/trip) */
  budgetSource?: "members" | "trip";
  /** При budgetSource="members" карандаш открывает бюджеты участников, а не правит общее поле */
  onEditMembers?: () => void;
  /** Мои траты и лимит; null — зритель или поездка в одиночку: личная строка совпала бы с общей */
  me?: { spent: number; budget: number | null } | null;
  /** Мои долги; null — считать не с кем */
  debts?: { iOwe: number; owedToMe: number } | null;
  /** Перейти к расчёту между друзьями */
  onShowDebts?: () => void;
}

// Шапка отвечает на три вопроса: сколько потратили, сколько потратил я и что с долгами.
// Цвета темнее брендового оранжевого: белый мелкий текст на orange-500 не набирает и 3:1.
export function BudgetHero({
  forecast,
  totalBudget,
  currencySymbol: sym = "$",
  canEdit = true,
  budgetSource = "trip",
  onEditMembers,
  me = null,
  debts = null,
  onShowDebts,
}: BudgetHeroProps) {
  const tripId = useCurrentTripId();
  const update = useUpdateTripBudget();
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState(String(totalBudget));
  const saving = useRef(false);

  const openEditor = () => {
    setVal(String(totalBudget));
    setEditing(true);
  };

  const save = () => {
    if (!canEdit || saving.current || update.isPending) return;
    const num = parseFloat(val);
    if (!Number.isFinite(num) || num < 0) {
      toast.error("Введите корректную сумму");
      return;
    }
    saving.current = true;
    update.mutate({ tripId, totalBudget: num }, {
      onSettled: () => { saving.current = false; },
      onSuccess: () => {
        toast.success("Бюджет обновлён");
        setEditing(false);
      },
      onError: (err) => {
        toast.error("Не удалось обновить бюджет", {
          description: err instanceof Error ? err.message : "Попробуйте ещё раз",
        });
      },
    });
  };

  const cancel = () => {
    if (!saving.current) setEditing(false);
  };

  const totalSpent = forecast.spent;
  const meter = budgetMeter(totalSpent, totalBudget);
  const hasBudget = meter.state !== "none";
  const over = meter.state === "over";
  // Общий бюджет = сумма личных: правка общего поля ничего бы не изменила (число считается из
  // участников), поэтому карандаш ведёт в их бюджеты
  const fromMembers = budgetSource === "members" && !!onEditMembers;
  const edit = fromMembers ? onEditMembers : openEditor;

  return (
    <section
      aria-label="Итог по бюджету"
      className={cn(
        "rounded-3xl bg-gradient-to-br p-4 text-white shadow-lg sm:p-5",
        over ? "from-rose-700 to-red-800" : "from-orange-700 to-rose-600"
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm font-medium text-white/90">Потрачено</div>
          <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span className="text-[clamp(2rem,9vw,2.625rem)] font-bold leading-none tracking-tight tabular-nums [overflow-wrap:anywhere]">
              {amount(sym, totalSpent)}
            </span>
            {editing && canEdit ? (
              <span className="flex items-center gap-1.5">
                <span className="text-white/90">из {sym}</span>
                <input
                  type="number"
                  inputMode="decimal"
                  value={val}
                  onChange={(e) => setVal(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") save();
                    if (e.key === "Escape") cancel();
                  }}
                  disabled={update.isPending}
                  autoFocus
                  aria-label="Бюджет поездки"
                  className="w-24 rounded-lg bg-white/15 px-2 py-1 text-lg font-bold tabular-nums outline-none placeholder:text-white/60"
                  placeholder="1100"
                />
                <button type="button" onClick={save} disabled={update.isPending} aria-label="Сохранить бюджет" className="grid size-11 place-items-center rounded-xl bg-white/20 transition-[background-color,transform] hover:bg-white/30 active:scale-95 disabled:opacity-50">
                  <Check className="size-4" />
                </button>
                <button
                  type="button"
                  disabled={update.isPending}
                  onClick={cancel}
                  aria-label="Отменить"
                  className="grid size-11 place-items-center rounded-xl bg-white/20 transition-[background-color,transform] hover:bg-white/30 active:scale-95"
                >
                  <X className="size-4" />
                </button>
              </span>
            ) : (
              hasBudget && <span className="text-lg font-medium text-white/90 tabular-nums [overflow-wrap:anywhere]">из {amount(sym, totalBudget)}</span>
            )}
          </div>
        </div>
        {!editing && canEdit && hasBudget && (
          <button
            type="button"
            onClick={edit}
            className="grid size-11 shrink-0 place-items-center rounded-xl bg-white/15 transition-[background-color,transform] hover:bg-white/25 active:scale-95"
            title="Изменить бюджет"
            aria-label="Изменить бюджет"
          >
            <Pencil className="size-4" />
          </button>
        )}
      </div>

      {hasBudget ? (
        <>
          <BudgetMeter
            meter={meter}
            className="mt-4 h-3 bg-black/20"
            fillClassName="bg-white"
            overClassName="bg-amber-300"
          />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm [overflow-wrap:anywhere]">
            <span className="text-white/90 tabular-nums">{meter.percent}% бюджета</span>
            {over ? (
              <span className="rounded-full bg-white px-2.5 py-0.5 font-semibold text-red-700 tabular-nums">
                Перерасход {amount(sym, meter.overBy)}
              </span>
            ) : (
              <span className="font-semibold tabular-nums">Осталось {amount(sym, meter.remaining)}</span>
            )}
          </div>
          {fromMembers && !editing && (
            <p className="mt-1.5 text-xs text-white/85">Общий бюджет складывается из личных</p>
          )}
        </>
      ) : (
        !editing &&
        canEdit && (
          <button
            type="button"
            onClick={edit}
            className="mt-3 min-h-11 rounded-xl bg-white px-4 text-sm font-semibold text-orange-800 transition-transform active:scale-[0.98]"
          >
            Задать бюджет
          </button>
        )
      )}

      <Outlook value={forecast} sym={sym} remaining={meter.remaining} />

      {(me || debts) && (
        <div className={cn("mt-4 grid divide-x divide-white/15 rounded-2xl bg-black/20", me && debts ? "grid-cols-2" : "grid-cols-1")}>
          {me && <MyShare me={me} sym={sym} />}
          {debts && <MyDebts debts={debts} sym={sym} onShow={onShowDebts} />}
        </div>
      )}
    </section>
  );
}

// В дневном ориентире даже несколько центов могут изменить итог поездки.
const amount = (sym: string, value: number) => Number.isInteger(value) ? moneyWhole(sym, value) : moneyExact(sym, value);

function Outlook({ value, sym, remaining }: { value: BudgetForecast; sym: string; remaining: number }) {
  const money = (v: number) => amount(sym, v);
  const pace = (v: number) => v > 0 ? money(v) : `меньше ${money(0.01)}`;
  let line: React.ReactNode = null;
  if (value.phase === "finished" && value.average !== null && value.spent > 0) {
    line = <>Поездка завершена · в среднем {pace(value.average)} в день</>;
  }
  if (value.phase === "before" && value.daily !== null && remaining > 0) {
    line = <>Ориентир на поездку · {pace(value.daily)} в день{value.spent > 0 && " с учётом предоплат"}</>;
  }
  if (value.phase === "active" && value.daily !== null && value.todayLeft !== null && (remaining > 0 || value.daily > 0)) {
    if (value.daysLeft === 1) {
      line = <>Последний день · сегодня потратили {money(value.todaySpent)}</>;
    } else if (value.todaySpent === 0) {
      line = <>Ориентир · {pace(value.daily)} в день на оставшиеся {value.daysLeft} {plural(value.daysLeft, "день", "дня", "дней")}</>;
    } else {
      line = <>Сегодня {money(value.todaySpent)} из {money(value.daily)}
        {value.todayLeft > 0 ? ` · ещё ${money(value.todayLeft)}`
          : value.tomorrow !== null ? ` · дальше ${pace(value.tomorrow)} в день`
          : value.todayLeft === 0 ? " · дневной ориентир исчерпан" : null}</>;
    }
  }
  const showProjection = value.phase === "active" && value.estimate !== null && value.average !== null;
  if (!line && !showProjection) return null;
  return (
    <div className="mt-3 border-t border-white/25 pt-2 text-sm tabular-nums [overflow-wrap:anywhere]">
      {line && <div className="flex items-start gap-2">
        <CalendarDays className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <span>{line}</span>
      </div>}
      {showProjection && (
        <details className="group -mb-1">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-lg py-1 text-left focus-visible:outline-2 focus-visible:outline-offset-2 [&::-webkit-details-marker]:hidden">
            <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <strong className="font-semibold">Прогноз к концу поездки ≈ {money(value.estimate)}</strong>
              {value.difference !== null && <span className="text-xs">
                {value.difference > 0 ? `На ${money(value.difference)} сверх бюджета`
                  : value.difference < 0 ? `Запас ${money(-value.difference)}` : "Ровно по бюджету"}
              </span>}
            </span>
            <ChevronDown aria-hidden className="size-4 shrink-0 group-open:rotate-180 motion-safe:transition-transform" />
          </summary>
          <p className="pb-2 text-xs leading-relaxed text-white/95">
            За {value.elapsed} {plural(value.elapsed, "полный день", "полных дня", "полных дней")} в пути
            в среднем ушло {pace(value.average)} в день. Ожидаем такой же расход до конца поездки.
            Если сегодня потратили больше, учитываем всю сумму. Предоплаты считаем один раз, переводы пропускаем.
            {value.daily !== null && remaining > 0 && " Для дневного ориентира делим утренний остаток на все дни до конца поездки, включая сегодня."}
          </p>
        </details>
      )}
    </div>
  );
}

function MyShare({ me, sym }: { me: { spent: number; budget: number | null }; sym: string }) {
  const meter = budgetMeter(me.spent, me.budget);
  return (
    <div className="min-w-0 px-3 py-2.5">
      <div className="text-xs text-white/85">Твои траты</div>
      <div className="mt-0.5 truncate text-sm font-semibold tabular-nums">
        {moneyWhole(sym, me.spent)}
        {meter.state !== "none" && <span className="font-normal text-white/90"> из {moneyWhole(sym, me.budget ?? 0)}</span>}
      </div>
      {meter.state !== "none" && (
        <div className="mt-0.5 text-xs text-white/90 tabular-nums">
          {meter.state === "over" ? `сверх лимита ${moneyWhole(sym, meter.overBy)}` : `осталось ${moneyWhole(sym, meter.remaining)}`}
        </div>
      )}
    </div>
  );
}

function MyDebts({
  debts,
  sym,
  onShow,
}: {
  debts: { iOwe: number; owedToMe: number };
  sym: string;
  onShow?: () => void;
}) {
  const hasDebts = debts.iOwe > 0 || debts.owedToMe > 0;
  if (!hasDebts) {
    return (
      <div className="min-w-0 px-3 py-2.5">
        <div className="text-xs text-white/85">Долги</div>
        <div className="mt-0.5 text-sm font-semibold">Всё закрыто</div>
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={onShow}
      className="flex min-w-0 items-center gap-1 rounded-r-2xl px-3 py-2.5 text-left transition-colors hover:bg-white/10"
    >
      <span className="min-w-0 flex-1 space-y-1">
        {debts.iOwe > 0 && <DebtLine label="С тебя" value={moneyExact(sym, debts.iOwe)} />}
        {debts.owedToMe > 0 && <DebtLine label="Тебе должны" value={moneyExact(sym, debts.owedToMe)} />}
      </span>
      <ChevronDown className="size-4 shrink-0 text-white/80" aria-hidden="true" />
    </button>
  );
}

function DebtLine({ label, value }: { label: string; value: string }) {
  return (
    <span className="block">
      <span className="block text-xs text-white/85">{label}</span>
      <span className="block truncate text-sm font-semibold tabular-nums">{value}</span>
    </span>
  );
}
