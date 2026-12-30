import type { Expense } from "../types";
import { daysBetween, keyToStoredDate, localTodayKey, toDateKey } from "../lodging";
import { fromCents, toCents } from "./money";

type Settings = { totalBudget: number; totalDays: number; startDate: string };
type Payment = Pick<Expense, "amount" | "category" | "createdAt">;

/** Ориентир для всей компании. Дата записи совпадает с историей трат:
 * привязанный к дню билет могли оплатить задолго до начала поездки. */
export function budgetForecast(expenses: Payment[], settings: Settings, status: string | undefined, today: string) {
  const { totalDays, startDate, totalBudget } = settings;
  const start = toDateKey(startDate);
  const elapsed = daysBetween(start, today);
  const limit = Number.isFinite(totalBudget) ? toCents(totalBudget) : 0;
  let spentC = 0;
  let todayC = 0;
  let earlierC = 0;
  for (const expense of expenses) {
    if (expense.category === "settlement") continue;
    const cents = toCents(expense.amount);
    if (!Number.isSafeInteger(cents) || cents <= 0) continue;
    spentC += cents;
    const date = new Date(expense.createdAt);
    // Учитываем сумму даже у старой записи без даты, но не повторяем её в прогнозе.
    if (!Number.isFinite(date.getTime())) continue;
    const key = localTodayKey(date);
    if (key === today) todayC += cents;
    else if (key >= start && key < today) earlierC += cents;
  }
  const spent = fromCents(spentC);
  if (!Number.isSafeInteger(totalDays) || totalDays < 1 || !keyToStoredDate(start) || !keyToStoredDate(today)) {
    return { phase: "unknown", spent } as const;
  }
  if (status === "completed" || elapsed >= totalDays) {
    const days = Math.min(totalDays, elapsed + 1);
    return { phase: "finished", spent, average: days > 0 ? fromCents(Math.round(spentC / days)) : null } as const;
  }

  const daysLeft = totalDays - Math.max(0, elapsed);
  // Считаем на начало дня, иначе каждая новая трата уменьшала бы и
  // сам ориентир. Округление вниз не обещает лишнюю копейку на каждый день.
  const available = limit - spentC + (elapsed >= 0 ? todayC : 0);
  const dailyC = limit > 0 ? Math.floor(Math.max(0, available) / daysLeft) : null;
  const daily = dailyC === null ? null : fromCents(dailyC);
  if (elapsed < 0) return { phase: "before", spent, daysLeft, daily } as const;

  // Полные дни, в том числе без расходов. За сегодня берём хотя бы
  // уже записанное. Предоплаты включены в spentC ровно один раз.
  const averageC = elapsed > 0 && earlierC > 0 ? earlierC / elapsed : null;
  const estimateC = averageC !== null && daysLeft > 1
    ? spentC + Math.round((earlierC * (daysLeft - 1) + Math.max(0, earlierC - todayC * elapsed)) / elapsed)
    : null;
  return {
    phase: "active", spent, daysLeft, daily, elapsed, todaySpent: fromCents(todayC),
    todayLeft: dailyC === null ? null : fromCents(dailyC - todayC),
    tomorrow: daysLeft > 1 && dailyC !== null && todayC > dailyC && limit > spentC
      ? fromCents(Math.floor((limit - spentC) / (daysLeft - 1))) : null,
    average: averageC === null ? null : fromCents(Math.round(averageC)),
    estimate: estimateC === null ? null : fromCents(estimateC),
    difference: estimateC === null || !(limit > 0) ? null : fromCents(estimateC - limit),
  } as const;
}

export type BudgetForecast = ReturnType<typeof budgetForecast>;
