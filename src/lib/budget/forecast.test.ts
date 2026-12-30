import { describe, expect, it } from "vitest";
import { budgetForecast } from "./forecast";

const settings = { totalBudget: 600, totalDays: 5, startDate: "2027-01-30T00:00:00.000Z" };
const expense = (amount: number, date: string, category = "food") =>
  ({ amount, createdAt: new Date(date + "T12:00:00").toISOString(), category });
const today = "2027-02-01";
const earlier = [expense(100, "2027-01-12"), expense(120, "2027-01-30"), expense(120, "2027-01-31")];

describe("Прогноз по бюджету всей поездки", () => {
  it("до старта равномерно распределяет остаток после предоплат, без вымышленного прогноза", () => {
    expect(budgetForecast([earlier[0]], settings, "planning", "2027-01-12"))
      .toEqual({ phase: "before", spent: 100, daysLeft: 5, daily: 100 });
    expect(budgetForecast([], settings, "planning", "2027-01-12"))
      .toEqual({ phase: "before", spent: 0, daysLeft: 5, daily: 120 });
  });

  it("в начале поездки и при одних предоплатах не экстраполирует расходы", () => {
    expect(budgetForecast([earlier[0], earlier[1]], settings, "active", "2027-01-30"))
      .toMatchObject({ phase: "active", daily: 100, todaySpent: 120, tomorrow: 95, estimate: null });
    expect(budgetForecast([earlier[0]], settings, "active", today))
      .toMatchObject({ todaySpent: 0, daily: 166.66, estimate: null });
  });

  it("исключает переводы и считает предоплату один раз, не удваивает сегодняшний расход", () => {
    const expenses = [...earlier, expense(20, today), expense(50, today, "settlement")];
    expect(budgetForecast(expenses, settings, "planning", today)).toMatchObject({
      phase: "active", spent: 360, todaySpent: 20, daysLeft: 3, elapsed: 2,
      average: 120, daily: 86.66, todayLeft: 66.66, estimate: 700, difference: 100,
    });
    expect(budgetForecast([...expenses, expense(120, today)], settings, "active", today)).toMatchObject({
      spent: 480, todaySpent: 140, daily: 86.66, todayLeft: -53.34, tomorrow: 60, estimate: 720,
    });
  });

  it("считает календарные дни без покупок и местную дату записи, переносит границу месяца", () => {
    const payment = { amount: 39.99, category: "other", createdAt: new Date(2027, 0, 30, 0, 1).toISOString() };
    const late = { ...payment, createdAt: new Date(2027, 1, 1, 23, 59).toISOString() };
    expect(budgetForecast([payment, late], settings, "active", today)).toMatchObject({
      average: 20, spent: 79.98, todaySpent: 39.99, estimate: 119.97, difference: -480.03,
    });
  });

  it("при неопределённой дате учитывает факт без влияния на среднее, не создаёт лишние копейки", () => {
    const unknown = { createdAt: "", category: "other", amount: 0.1 };
    expect(budgetForecast([unknown, expense(0.2, today)], { ...settings, totalBudget: 1.1 }, "active", today))
      .toMatchObject({ spent: 0.3, daily: 0.33, todayLeft: 0.13, estimate: null });
    expect(budgetForecast([], { ...settings, totalDays: 0 }, "active", today)).toEqual({ phase: "unknown", spent: 0 });
  });

  it("без лимита нет сравнения, при перерасходе нет положительного ориентира", () => {
    expect(budgetForecast(earlier, { ...settings, totalBudget: 0 }, "active", today))
      .toMatchObject({ daily: null, difference: null, estimate: 700 });
    expect(budgetForecast(earlier, { ...settings, totalBudget: 330 }, "active", today))
      .toMatchObject({ daily: 0, todayLeft: 0, tomorrow: null, difference: 370 });
  });

  it("в последний день не предсказывает следующий, после окончания показывает только итог", () => {
    expect(budgetForecast(earlier, settings, "active", "2027-02-03"))
      .toMatchObject({ phase: "active", daysLeft: 1, daily: 260, estimate: null });
    expect(budgetForecast(earlier, settings, "active", "2027-02-04"))
      .toEqual({ phase: "finished", spent: 340, average: 68 });
    expect(budgetForecast(earlier, settings, "completed", today))
      .toEqual({ phase: "finished", spent: 340, average: 113.33 });
  });
});
