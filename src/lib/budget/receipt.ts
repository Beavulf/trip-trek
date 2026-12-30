import { currencyOf } from "@/lib/currencies";
import { EXPENSE_CATEGORIES } from "@/lib/types";
import { expenseParticipants } from "./balances";
import { MAX_EXPENSE_AMOUNT } from "./expense-input";
import { fromCents, shareCents } from "./money";

export const MAX_RECEIPT_ITEMS = 40;
export const MAX_RECEIPT_CENTS = 100_000_000_000_000;
export type ReceiptItem = { name: string; cents: number; people: string[] };
export type Receipt = {
  tripId: string; receiptId: string; paidById: string; dayId?: string;
  currency: string; category: string; totalCents: number; totalUsdCents: number;
  items: ReceiptItem[];
};

// Ввод читаем без parseFloat, чтобы «12,50» не превратилось в 12, а «15х2» в 15.
export function receiptCents(text: string): number | null {
  const value = text.trim();
  if (!/^(?:\d+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)(?:[.,]\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.replace(/\s/g, "").split(/[.,]/);
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return cents > 0 && cents <= MAX_RECEIPT_CENTS ? cents : null;
}

export function parseReceipt(text: string, currency: string) {
  let total = "";
  const rows: { name: string; amount: string }[] = [];
  const suffixes = [currency, currencyOf(currency)?.sym].filter(Boolean) as string[];
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.trim();
    if (!line) continue;
    const suffix = suffixes.find(s => line.toUpperCase().endsWith(s.toUpperCase()));
    if (suffix) line = line.slice(0, -suffix.length).trimEnd();
    const match = /^(.+?)\s+((?:\d{1,3}(?:[ \u00a0\u202f]\d{3})+|\d+)(?:[.,]\d{1,2})?)$/.exec(line);
    // Непонятную строку оставляем для ручной правки. Не выбрасываем её незаметно.
    if (!match || !receiptCents(match[2]) || /[-−+]$/.test(match[1].trim())) {
      rows.push({ name: raw.trim(), amount: "" });
      continue;
    }
    const name = match[1].trim().replace(/[:=]$/, "").trim();
    const amount = match[2].replace(/\s/g, "").replace(",", ".");
    if (/^(итог[о]?|всего|к оплате|сумма|total|grand total)$/i.test(name)) {
      if (total && receiptCents(total) !== receiptCents(amount)) return { error: "В чеке разные итоги. Оставьте один." };
      total ||= amount;
    } else rows.push({ name, amount });
  }
  if (!rows.length) return { error: "Добавьте хотя бы одну строку с названием и ценой." };
  if (rows.length > MAX_RECEIPT_ITEMS) return { error: `За раз можно добавить до ${MAX_RECEIPT_ITEMS} позиций.` };
  return { rows, total };
}

// Округляем общую сумму один раз. Оставшиеся центы распределяем по наибольшим
// дробным остаткам, при равенстве — по порядку строк в чеке.
function allocate(items: ReceiptItem[], total: number, usd: number) {
  const denominator = BigInt(total);
  const parts = items.map(({ cents }, i) => {
    const product = BigInt(cents) * BigInt(usd);
    return { i, amount: Number(product / denominator), remainder: Number(product % denominator) };
  });
  const extra = usd - parts.reduce((sum, p) => sum + p.amount, 0);
  const ordered = [...parts].sort((a, b) => b.remainder - a.remainder || a.i - b.i);
  for (let i = 0; i < extra; i++) ordered[i].amount++;
  return parts;
}

export function receiptPlan(input: Receipt) {
  const { items, totalCents, totalUsdCents, paidById, category, currency } = input;
  if (!items.length || items.length > MAX_RECEIPT_ITEMS) return { error: "Проверьте число позиций." };
  if (!Object.hasOwn(EXPENSE_CATEGORIES, category) || !currencyOf(currency)) return { error: "Выберите категорию и валюту." };
  if (!Number.isSafeInteger(totalCents) || totalCents < 1 || totalCents > MAX_RECEIPT_CENTS ||
    !Number.isSafeInteger(totalUsdCents) || totalUsdCents < 1 || totalUsdCents > MAX_EXPENSE_AMOUNT * 100 ||
    (currency === "USD" && totalUsdCents !== totalCents)) return { error: "Проверьте итог чека и курс валюты." };
  for (const [i, row] of items.entries()) {
    if (!row.name.trim() || row.name.length > 200 || !Number.isSafeInteger(row.cents) || row.cents <= 0 ||
      row.cents > MAX_RECEIPT_CENTS) return { error: `Проверьте название и цену в строке ${i + 1}.` };
    if (!row.people.length || new Set(row.people).size !== row.people.length)
      return { error: `Проверьте участников в строке ${i + 1}.` };
  }
  if (items.reduce((sum, row) => sum + row.cents, 0) !== totalCents) return { error: "Сумма позиций не совпадает с итогом чека." };
  const usd = allocate(items, totalCents, totalUsdCents);
  if (usd.some(p => p.amount < 1)) return { error: "После пересчёта одна из позиций дешевле цента. Объедините её с другой." };
  const shares = new Map<string, number>();
  const expenses = items.map(({ name, cents, people }, i) => {
    const expense = {
      tripId: input.tripId, dayId: input.dayId ?? null, paidById, category, description: name.trim(),
      originalAmount: fromCents(cents), originalCurrency: currency, amount: fromCents(usd[i].amount),
      splitWith: people.filter(id => id !== paidById).sort().join(","), excludeSelf: !people.includes(paidById),
    };
    const ids = expenseParticipants(expense);
    const amounts = shareCents(expense.amount, ids.length);
    ids.forEach((id, index) => shares.set(id, (shares.get(id) ?? 0) + amounts[index]));
    return expense;
  });
  return { expenses, shares };
}
