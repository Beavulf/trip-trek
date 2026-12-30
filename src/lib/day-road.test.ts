import { describe, expect, it } from "vitest";
import { dayRoadParts, roadSegments } from "./day-road";
import type { MapLocation } from "./map-location";
import type { WalkingRoute } from "./walking-route";
import { walkingPoints } from "./walking-route-valhalla";

const point = (lng: number): MapLocation => ({ lat: 0, lng });
const stops = (...values: number[]) => values.map(point);
const row = (length: number) => Array.from({ length }, (_, i) => point(i / 100));

function route(points: MapLocation[]): WalkingRoute {
  const legs = points.slice(1).map((_, i) => ({ startIndex: i, endIndex: i + 1, meters: 100, seconds: 75 }));
  return { path: points, legs, meters: 100 * legs.length, seconds: 75 * legs.length, source: "Valhalla", steps: [] };
}

describe("Части пешего пути за день", () => {
  it("не отправляет пустой день, одну точку или совпадающие места", () => {
    for (const points of [[], row(1), stops(0, 0), stops(1, 1.00001)]) {
      expect(dayRoadParts(points)).toEqual([]);
    }
  });

  it("соблюдает пределы до округления расстояния в метрах", () => {
    expect(dayRoadParts(stops(0, 0.0000179))).toEqual([]); // 1,99 м
    expect(dayRoadParts(stops(0, 0.0000181))).toHaveLength(1); // 2,01 м
    expect(dayRoadParts(stops(0, 0.899322))).toEqual([]); // 100 000,04 м
  });

  it("отбирает только координаты и сохраняет порядок, включая возврат к началу", () => {
    const points = stops(1, 1.01, 1).map(p => ({ ...p, name: "Отель", notes: "Моя заметка" }));
    expect(dayRoadParts(points)).toEqual([{ start: 0, points: stops(1, 1.01, 1) }]);
    expect(points[0].name).toBe("Отель");
  });

  it("разбивает 30 точек на три части с одной общей остановкой на каждом стыке", () => {
    const points = row(30);
    expect(dayRoadParts(points)).toEqual([
      { start: 0, points: points.slice(0, 15) },
      { start: 14, points: points.slice(14, 29) },
      { start: 28, points: points.slice(28) },
    ]);
    expect(dayRoadParts(row(15))).toHaveLength(1);
    expect(dayRoadParts(row(29))).toHaveLength(2);
  });

  it("оставляет ровно 100 км в одной части и начинает следующую с последней точки", () => {
    const points = stops(0, 0.44966, 0.89932, 0.9, 1.3);
    expect(dayRoadParts(points)).toEqual([
      { start: 0, points: points.slice(0, 3) },
      { start: 2, points: points.slice(2) },
    ]);
  });

  it("учитывает округление сервером перед расчётом суммы", () => {
    const points = stops(0.000004, 0.449662, 0.899326);
    expect(walkingPoints({ points })).toContain("100 км");
    const parts = dayRoadParts(points);
    expect(parts.map(p => p.start)).toEqual([0, 1]);
    for (const part of parts) expect(walkingPoints({ points: part.points })).toBeInstanceOf(Array);
  });

  it("разрывает путь без пропуска следующих пригодных рёбер и без сдвига индексов", () => {
    const points = stops(0, 0.01, NaN, 0.02, 0.03, 0.03001, 0.04, 1, 1.01, 200, 1.02, 1.03);
    expect(dayRoadParts(points)).toEqual([0, 3, 5, 7, 10].map(start => ({
      start, points: points.slice(start, start + 2),
    })));
  });

  it("не считает переход через линию перемены дат кругосветным", () => {
    expect(dayRoadParts(stops(179.99, -179.99))).toHaveLength(1);
  });
});

describe("Участки геометрии в исходных промежутках дня", () => {
  it("собирает ответы не по порядку, без потери общей точки и с промежутком на месте сбоя", () => {
    const points = row(5);
    const first = route(points.slice(0, 3));
    first.path = stops(0, 0.005, 0.01, 0.015, 0.02);
    first.legs = [
      { startIndex: 0, endIndex: 2, meters: 80, seconds: 60 },
      { startIndex: 2, endIndex: 4, meters: 120, seconds: 90 },
    ];
    expect(roadSegments(points, [{ start: 3, route: route(points.slice(3)) }, { start: 0, route: first }])).toEqual([
      { path: first.path.slice(0, 3), meters: 80, seconds: 60 },
      { path: first.path.slice(2), meters: 120, seconds: 90 },
      null,
      { path: points.slice(3), meters: 100, seconds: 75 },
    ]);
  });

  it("оставляет пустые промежутки без ответов и не создаёт лишний для первого места", () => {
    expect(roadSegments([], [])).toEqual([]);
    expect(roadSegments(row(1), [])).toEqual([]);
    expect(roadSegments(row(4), [])).toEqual([null, null, null]);
  });

  it("не принимает неверные индексы начала, обрезанные ответы и разрывы между legs", () => {
    const points = row(3);
    const valid = route(points);
    for (const start of [-1, 0.5, 1, 1000, NaN]) {
      expect(roadSegments(points, [{ start, route: valid }])).toEqual([null, null]);
    }
    for (const bad of [
      { ...valid, path: points.slice(0, 2) },
      { ...valid, legs: [valid.legs[0], { ...valid.legs[1], startIndex: 0 }] },
      { ...valid, legs: [valid.legs[0], { ...valid.legs[1], endIndex: 3 }] },
    ]) expect(roadSegments(points, [{ start: 0, route: bad }])).toEqual([null, null]);
  });

  it("не перекрывает невалидные, дальние или совпадающие остановки", () => {
    for (const points of [stops(0, 0.01, 1), stops(0, 0.01, 0.01), stops(0, NaN, 0.02)]) {
      expect(roadSegments(points, [{ start: 0, route: route(points) }])).toEqual([null, null]);
    }
  });

  it("допускает привязку к улице, но не рисует вчерашний ответ после переноса места", () => {
    const parts = [{ start: 0, route: route(stops(0.0001, 0.0101, 0.02)) }];
    expect(roadSegments(row(3), parts).every(Boolean)).toBe(true);
    expect(roadSegments(stops(0, 0.015, 0.02), parts)).toEqual([null, null]);
  });
});
