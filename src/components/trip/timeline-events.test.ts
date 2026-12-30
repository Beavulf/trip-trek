import { describe, expect, it } from "vitest";
import { indexTimeline, timelineDays } from "./timeline-events";

describe("Лента поездки", () => {
  const today = "2026-03-08";
  const expenses = Array.from({ length: 75 }, (_, id) => ({
    id, type: "expense" as const, amount: 3, timestamp: today + "T00:01:00",
  }));
  const photo = { id: 101, type: "photo" as const, timestamp: today + "T23:59:59" };
  const earlier = { id: 102, type: "journal" as const, timestamp: "2026-03-07T23:59:59" };
  const invalid = { ...photo, timestamp: "invalid" };
  const rows = [earlier, ...expenses, invalid, photo];

  it("считает события по местному времени, сохраняет порядок при равных датах", () => {
    const { stats, todayCount, events } = indexTimeline(rows, today);
    expect(todayCount).toBe(76);
    expect(stats).toMatchObject({ photo: 1, expense: 75, journal: 1, place: 0 });
    expect(events.map((e) => e.event)).toEqual([photo, ...expenses, earlier]);
    expect(indexTimeline(rows, "2026-03-09").todayCount).toBe(0);
  });

  it("группирует после фильтра, не занижает сумму трат на границе страницы", () => {
    const { events } = indexTimeline(rows, today);
    const first = timelineDays(events, "all", 50);
    expect(first.remaining).toBe(27);
    expect(first.groups).toHaveLength(1);
    expect(first.groups[0].events).toEqual([photo, ...expenses.slice(0, 49)]);
    expect(first.groups[0]).toMatchObject({ count: 76, counts: { photo: 1, expense: 75 }, spent: 225 });
    const next = timelineDays(events, "all", 100);
    expect(next.remaining).toBe(0);
    expect(next.groups.flatMap((g) => g.events)).toEqual([photo, ...expenses, earlier]);
    const selected = timelineDays(events, "expense", 50);
    expect(selected.remaining).toBe(25);
    expect(selected.groups[0].events).toEqual(expenses.slice(0, 50));
    expect(timelineDays(events, "journal", 50).groups[0].events).toEqual([earlier]);
    expect(timelineDays(events, "place", 50)).toEqual({ groups: [], remaining: 0 });
  });
});
