import { describe, expect, it } from "vitest";
import { parseReceipt, receiptCents, receiptPlan, type Receipt } from "./receipt";
import { pairDebtCents } from "./balances";

const check: Receipt = {
  tripId: "t", receiptId: "r", paidById: "a", currency: "USD", category: "food",
  totalCents: 1450, totalUsdCents: 1450,
  items: [
    { name: "Пицца", cents: 1250, people: ["a", "b", "c"] },
    { name: "Чай", cents: 200, people: ["b"] },
  ],
};

describe("Разбор чека", () => {
  it("принимает десятичные цены и итог один раз, не превращает итог в трату", () => {
    expect(parseReceipt("Пицца 12,50 USD\r\nЧай 2$\nИТОГО: 14.50\nК оплате 14,5", "USD")).toEqual({
      rows: [{ name: "Пицца", amount: "12.50" }, { name: "Чай", amount: "2" }], total: "14.50",
    });
    expect(receiptCents("1 200,09")).toBe(120009);
    expect(receiptCents("2.7")).toBe(270);
  });
  it("не пропускает строки с ошибками и не угадывает суммы", () => {
    for (const value of ["", "0", "1.005", "-1", "1e2", "15x2", "1 00", "100,5,0"]) expect(receiptCents(value)).toBeNull();
    expect(parseReceipt("Скидка -10\nМусор\nЦена 12 EUR", "USD").rows?.map(r => r.amount)).toEqual(["", "", ""]);
    expect(parseReceipt("А 2\nTotal 2\nИтого 3", "USD").error).toBeTruthy();
    expect(parseReceipt("A 1\n".repeat(41), "USD").error).toBeTruthy();
  });
});

describe("Доли позиций", () => {
  it("сверяет доли с расчётом долгов, учитывает плательщика только в его позициях", () => {
    const result = receiptPlan(check);
    expect(result.expenses?.[0]).toMatchObject({ amount: 12.5, splitWith: "b,c", excludeSelf: false });
    expect(result.expenses?.[1]).toMatchObject({ amount: 2, splitWith: "b", excludeSelf: true });
    expect(result.shares?.get("a")).toBe(416);
    expect(result.shares?.get("b")).toBe(617);
    expect(result.shares?.get("c")).toBe(417);
    expect(pairDebtCents(result.expenses!, "b", "a")).toBe(617);
  });
  it("не теряет цент при пересчёте полного чека и не создаёт нулевых трат", () => {
    const input = {
      ...check, currency: "EUR", totalCents: 300, totalUsdCents: 325,
      items: ["A", "B", "C"].map(name => ({ name, cents: 100, people: ["a"] })),
    };
    const plan = receiptPlan(input);
    expect(plan.expenses?.map(row => row.amount)).toEqual([1.09, 1.08, 1.08]);
    expect(plan.shares?.get("a")).toBe(325);
    expect(receiptPlan({ ...input, totalUsdCents: 2 }).error).toBeTruthy();
  });
  it("блокирует несовпадение суммы, переводы, пустые и повторные доли", () => {
    for (const patch of [{ totalCents: 1400, totalUsdCents: 1400 }, { totalUsdCents: 5 }, { category: "settlement" },
      { currency: "XXX" }, { category: "__proto__" }, { items: [] }]) expect(receiptPlan({ ...check, ...patch }).error).toBeTruthy();
    for (const people of [[], ["a", "a"]]) expect(receiptPlan({
      ...check, items: [{ name: "Обед", cents: 1450, people }],
    }).error).toBeTruthy();
  });
});
