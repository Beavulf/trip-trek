import { describe, expect, it } from "vitest";
import { plannedDistance, walkStep, walkTotals, type WalkFix } from "./map-distance";
import type { Place } from "./types";

describe("Расстояние по плану", () => {
  const place = (lng: number, timeOfDay = "morning") => ({ lat: 0, lng, timeOfDay }) as Place;

  it("сверяет порядок с линией карты и не соединяет разные дни", () => {
    const days = [
      { id: "x", dayNumber: 1, places: [place(0), place(0.002, "evening"), place(0.001)] },
      { id: "y", dayNumber: 2, places: [place(-179.999), place(179.999)] },
      { id: "z", dayNumber: 3, places: [place(32)] },
    ];
    const result = plannedDistance(days);
    expect(result.perDay).toEqual(new Map([["x", 222], ["y", 222]]));
    expect(result.total).toBe(444);
    expect(days[0].places[1].lng).toBe(0.002);
  });

  it("не выдаёт неполную длину за итог и различает отсутствие пути и совпадающие точки", () => {
    expect(plannedDistance([]).total).toBeNull();
    const day = { id: "short", dayNumber: 1, places: [place(30), place(30)] };
    expect(plannedDistance([day]).total).toBe(0);
    const result = plannedDistance([day, { id: "broken", dayNumber: 2, places: [place(25), place(NaN), place(28)] }]);
    expect(result.perDay).toEqual(new Map([["short", 0]]));
    expect(result.total).toBeNull();
  });
});

describe("Личная прогулка", () => {
  const fix = (seconds: number, lng: number, fields: Partial<WalkFix> = {}): WalkFix => ({
    time: seconds * 1000, lat: 0, lng, accuracy: 5, speed: null, ...fields,
  });
  const start = fix(0, 0);

  it("игнорирует дрожание, накапливая короткие шаги до выхода за порог", () => {
    expect(walkStep(null, start, 0)).toEqual({ anchor: start, meters: 0, status: "walking" });
    const slow = walkStep(start, fix(5, 0.00005), 5000);
    expect(slow.anchor).toBe(start);
    expect(slow.meters).toBe(0);
    expect(walkStep(slow.anchor, fix(10, 0.0001), 10000).meters).toBe(11);
  });

  it("отбрасывает неточные, старые, будущие и повторные измерения", () => {
    for (const point of [fix(10, 0.0001, { accuracy: 50 }), fix(10, NaN), fix(10, 0.0001, { lat: 92 }),
      fix(30, 0.0001), fix(-25, 0.0001), fix(10, 0.0001, { accuracy: 0 })]) {
      expect(walkStep(start, point, 10000)).toEqual({ anchor: start, meters: 0, status: "weak" });
    }
    expect(walkStep(start, fix(0, 0.0001), 10000).meters).toBe(0);
  });

  it("не считает прыжок GPS, поездку в транспорте и участок после перерыва", () => {
    const jump = walkStep(start, fix(10, 0.5), 10000);
    expect(jump).toEqual({ anchor: start, meters: 0, status: "fast" });
    expect(walkStep(jump.anchor, fix(20, 0.0002), 20000).meters).toBe(22);
    const car = walkStep(start, fix(10, 0.0001, { speed: 11 }), 10000);
    expect(car).toEqual({ anchor: null, meters: 0, status: "fast" });
    expect(walkStep(car.anchor, fix(20, 0.0002), 20000).meters).toBe(0);
    const resumed = fix(120, 0.0002);
    expect(walkStep(start, resumed, 120000)).toEqual({ anchor: resumed, meters: 0, status: "walking" });
  });

  it("читает только суммы по дням поездки без геопозиции и лишних полей", () => {
    const days = [{ id: "A" }, { id: "B" }, { id: "C" }];
    const raw = JSON.stringify({ A: 350, B: 90, C: -2, D: 1100, lat: 35, lng: 24 });
    const result = walkTotals(raw, days);
    expect(result.total).toBe(440);
    expect(Object.fromEntries(result.byDay)).toEqual({ A: 350, B: 90 });
    expect(walkTotals("broken", days).total).toBe(0);
    expect(walkTotals('{"A":"300","B":12.8}', days).total).toBe(0);
  });
});
