import { readOfflineUser, notifyOfflineChange } from "@/lib/offline-copy";
import { toBaseCurrency } from "./convert";
import { normalizeExpenseInput } from "./expense-input";

interface PendingExpense {
  tripId: string;
  paidById: string;
  originalAmount: number;
  originalCurrency: string;
  amount?: number;
  category: string;
  description: string;
  splitWith?: string[];
  excludeSelf?: boolean;
  dayId?: string;
}
export const expenseIssue = {
  rate: "Нет курса валюты. Попробуем ещё раз при подключении.",
  amount: "После пересчёта сумма вне диапазона от 0,01 до 1 000 000 долларов.",
  day: "Этот день удалён из поездки.",
  members: "Один из участников больше не в поездке.",
  conflict: "Данные расходятся с сохранённой тратой. Проверьте историю бюджета.",
  pending: "Нет подтверждения от сервера. Повторите отправку без создания новой траты.",
};

type Issue = keyof typeof expenseIssue;
export type Entry = PendingExpense & { offlineId: string; issue?: Issue };

export function rejectedExpense(row: Entry) {
  return row.issue === "day" || row.issue === "members" || row.issue === "amount";
}

const prefix = (user: string, trip: string) => "tt_offline_expenses_" + JSON.stringify([user, trip]) + ":";
const owns = (user: string) => user && readOfflineUser<{id: string}>()?.id === user;

export function pendingExpenses(user: string, trip: string): Entry[] {
  return readQueue(user, trip);
}

// Выход очищает все поездки, в том числе траты с ошибкой отправки.
export function pendingExpenseCount(user: string): number {
  return readQueue(user).length;
}

function readQueue(user: string, trip?: string): Entry[] {
  const rows: Entry[] = [];
  if (!owns(user)) return rows;
  try {
    const start = trip === undefined ? "tt_offline_expenses_[" + JSON.stringify(user) + "," : prefix(user, trip);
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(start)) continue;
      try {
        const row = JSON.parse(localStorage.getItem(key) || "null");
        if (row?.paidById === user && typeof row.tripId === "string" && (trip === undefined || row.tripId === trip) &&
          key === prefix(user, row.tripId) + row.offlineId &&
          typeof row.description === "string" && Number.isFinite(row.originalAmount) &&
          typeof row.originalCurrency === "string" && row.category !== "settlement") rows.push(row);
      } catch { /* Повреждённая запись не блокирует соседние. */ }
    }
  } catch { /* Хранилище отключено. */ }
  return rows;
}

export function queueExpense(data: PendingExpense): boolean {
  if (!owns(data.paidById) || !data.tripId || data.category === "settlement" ||
      !Number.isFinite(data.originalAmount) || data.originalAmount <= 0 ||
      !/^[A-Z]{3}$/.test(data.originalCurrency) || !data.description.trim()) return false;
  // Без курса проверяем форму, точный диапазон в USD проверим перед отправкой.
  if (!normalizeExpenseInput({ ...data, amount: data.amount ?? (data.originalCurrency === "USD" ? data.originalAmount : 1) }).ok) return false;
  try {
    const offlineId = crypto.randomUUID();
    localStorage.setItem(prefix(data.paidById, data.tripId) + offlineId, JSON.stringify({ ...data, offlineId }));
    notifyOfflineChange();
    return true;
  } catch { return false; }
}

// Отсутствие подтверждения не означает отказа. До сверки с сервером запись
// нельзя убирать из очереди, иначе следующая ручная попытка получит новый UUID.
export function cancelRejectedExpense(user: string, trip: string, id: string) {
  const row = pendingExpenses(user, trip).find(entry => entry.offlineId === id);
  if (!row || !rejectedExpense(row)) return false;
  try {
    localStorage.removeItem(prefix(user, trip) + id);
    notifyOfflineChange();
    return true;
  } catch { return false; }
}

const busy = new Map<string, Promise<number>>();
export async function uploadExpenses(user: string, trip: string): Promise<number> {
  const start = prefix(user, trip);
  if (busy.has(start)) return busy.get(start)!;
  // Один курс на попытку. Сбой сервиса валют не мешает синхронизации
  // уже рассчитанных трат и сумм, которые сразу записали в USD.
  const flush = async () => {
    let count = 0;
    let rates: Record<string, number> | undefined;
    let requested = false;
    const queue = pendingExpenses(user, trip).filter(row => !rejectedExpense(row));
    const needsRate = (row: Entry) => row.amount == null && row.originalCurrency !== "USD";
    queue.sort((a,b) => Number(needsRate(a)) - Number(needsRate(b)));
    for (const row of queue) {
      const key = start + row.offlineId;
      const update = (issue: Issue | undefined) => {
        if (!owns(user) || !localStorage.getItem(key)) return;
        localStorage.setItem(key, JSON.stringify({ ...row, issue }));
        notifyOfflineChange();
      };
      try {
        if (needsRate(row) && !requested) {
          requested = true;
          try {
            const fx = await fetch("/api/currency", { signal: AbortSignal.timeout(12000) });
            if (fx.ok) rates = (await fx.json()).rates;
          } catch { /* Следующая попытка запросит курс заново. */ }
        }
        if (!owns(user)) break;
        // Пока загружался курс, другая вкладка могла уже отправить запись
        // или зафиксировать сумму. Берём последнюю версию перед POST.
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        const latest: Entry = JSON.parse(raw);
        if (rejectedExpense(latest)) continue;
        if (latest.amount != null) row.amount = latest.amount;
        if (row.amount == null) {
          const amount = toBaseCurrency(row.originalAmount, row.originalCurrency, rates);
          if (amount === null) { update("rate"); continue; }
          row.amount = amount;
        }
        const { issue: _issue, ...body } = row;
        if (!normalizeExpenseInput(body).ok) { update("amount"); continue; }
        // Фиксируем сумму до POST. При обрыве повтор останется тем же запросом.
        localStorage.setItem(key, JSON.stringify(body));
        const response = await fetch("/api/expenses", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body), signal: AbortSignal.timeout(15000),
        });
        if (!response.ok) {
          const reason = response.status === 400 ? (await response.json().catch(() => null))?.offlineIssue : null;
          if (reason === "day" || reason === "members") update(reason);
          else update(response.status === 409 ? "conflict" : "pending");
          if (response.status === 401 || response.status === 403 || response.status >= 500) break;
          continue;
        }
        const saved = await response.json();
        if (!saved?.id || saved.tripId !== trip || saved.paidById !== user) { update("pending"); continue; }
        if (!owns(user) || !localStorage.getItem(key)) continue;
        localStorage.removeItem(key);
        count++;
        notifyOfflineChange();
      } catch {
        try { update("pending"); } catch { /* Исходная запись остаётся на устройстве. */ }
        break;
      }
    }
    return count;
  };
  // Две вкладки могут одновременно отреагировать на online. Даже без
  // Web Locks уникальный ключ в БД не позволит учесть одну трату дважды.
  const task = (async () => {
    if (typeof navigator !== "undefined" && navigator.locks) return await navigator.locks.request(start, flush);
    return flush();
  })().catch(() => 0);
  busy.set(start, task);
  try { return await task; } finally { busy.delete(start); }
}
