import { describe, expect, it } from "vitest";
import { dayWalk, legMeters, walkDistance, walkDuration, walkStart } from "./day-walk";
import { daySections } from "./time-of-day";
import { flatRoutePlaces } from "./route-threads";
import type { Place } from "./types";

const stop = (name: string, lng: number, over: Partial<Place> = {}) =>
  ({ id: name, name, lat: 0, lng, timeOfDay: null, status: "planned", ...over } as Place);

describe("Оценка прогулки", () => {
  it("нет переходов у одного места и у пустого дня", () => {
    expect(dayWalk([])).toBeNull();
    expect(dayWalk([stop("А", 0)])).toBeNull();
  });
  it("не занижает расстояние при отсутствующих или неверных координатах", () => {
    expect(dayWalk([stop("А", 0), stop("Б", NaN), stop("В", 10)])).toBeNull();
    expect(legMeters(stop("А", 0), stop("Б", 182))).toBeNull();
  });
  it("учитывает меридиан смены дат и близкие места", () => {
    expect(legMeters(stop("парк", 179.999), stop("музей", -179.999))).toBe(222);
    expect(walkDistance(222)).toBe("222 м");
    expect(walkDistance(1420)).toBe("1,4 км");
    expect(walkDuration(0)).toBe("Рядом");
    expect(walkDuration(85)).toBe("≈ 2 мин пешком");
    expect(walkDuration(4500)).toBe("≈ 1 ч пешком");
    expect(walkDuration(4800)).toBe("≈ 1 ч 4 мин пешком");
  });
  it("отдельно замечает длинный перегон и много остановок", () => {
    expect(dayWalk([stop("А", 0), stop("Б", 0.05)])).toMatchObject({ transport: true, busy: false });
    expect(dayWalk(Array(8).fill(stop("А", 0)))).toMatchObject({ transport: false, busy: true });
  });
  it("учитывает оба соседних отрезка и ничего не переставляет", () => {
    const stops = [stop("старт", 0, { timeOfDay: "morning" }), stop("А", 0.02), stop("Б", 0.01), stop("финиш", 0.03, { timeOfDay: "evening" })];
    expect(dayWalk(stops)?.suggestion).toEqual({ first: "А", second: "Б", saved: 2224 });
    expect(stops.map(s => s.name)).toEqual(["старт", "А", "Б", "финиш"]);
  });
  it("не предлагает нарушить порядок времени или переместить текущее и посещённое место", () => {
    for (const over of [{ timeOfDay: "morning" }, { status: "visited" }, { status: "current" }] as Partial<Place>[]) {
      expect(dayWalk([stop("А", 0, { status: "visited" }), stop("Б", 0.02, over), stop("В", 0.01)])?.suggestion).toBeNull();
    }
  });
  it("карточка и карта одинаково располагают неизвестные слоты и места без времени", () => {
    const places = [stop("А", 1, { timeOfDay: "evening" }), stop("Б", 2, { timeOfDay: "custom" }), stop("В", 3)];
    expect(daySections(places).flatMap(s => s.places)).toEqual(flatRoutePlaces([{ id: "день", dayNumber: 1, places }]));
  });
  it("начинается с текущей точки, первой непосещённой либо с начала", () => {
    const first = stop("А", 0, { status: "visited" });
    expect(walkStart([first, stop("Б", 0), stop("В", 0, { status: "current" })])).toBe(2);
    expect(walkStart([first, stop("Б", 0)])).toBe(1);
    expect(walkStart([first])).toBe(0);
  });
});
