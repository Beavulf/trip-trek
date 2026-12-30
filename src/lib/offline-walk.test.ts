import { describe, expect, it } from "vitest";
import { matchWalk, projectWalk, readWalks, savedMapDay, updateWalks, type DayWalk } from "./offline-walk";

it("при открытии карты учитывает сохранённый путь выбранного дня, сегодняшнего или последнего сохранения", () => {
  const days = [1, 2, 3].map(dayNumber => ({ dayNumber, date: "2026-03-0" + dayNumber + "T00:00:00.000Z" }));
  const walks = [{ dayNumber: 3 }, { dayNumber: 2 }];
  expect(savedMapDay(days, walks, "2026-03-02", 3)).toBe(3);
  expect(savedMapDay(days, walks, "2026-03-02", 1)).toBe(2);
  expect(savedMapDay(days, walks, "2026-03-01")).toBe(3);
  expect(savedMapDay(days, undefined, "2026-03-02", 1)).toBe(1);
});

const saved = "2026-04-04T12:31:00.000Z";
const points = [{lat: 51.5, lng: -0.07}, {lat: 51.49, lng: -0.06}];
const day = { dayNumber: 1, date: saved, places: points };
const walk: DayWalk = {
  dayNumber: 1, points,
  route: {
    path: [points[0], {lat: 51.501233, lng: -0.063321}, points[1]],
    legs: [{startIndex: 0, endIndex: 2, meters: 1422, seconds: 1120}],
    steps: [{ pathIndex: 1, instruction: "Налево", legIndex: 0, meters: 230, seconds: 200 }],
    seconds: 1120, meters: 1422, source: "Valhalla",
  },
};
const picture = "data:image/webp;base64,UkZNQg==";
const offline = projectWalk(day, walk, saved, picture);

describe("Автономная схема дня", () => {
  it("схема хранит линию дороги в локальных пикселях и привязанные к остановкам подсказки", () => {
    expect(offline.pins).toHaveLength(2);
    expect(offline.line.split(" ")).toHaveLength(3);
    expect(offline.steps).toEqual([{instruction: "Налево", legIndex: 0, meters: 230}]);
    expect(JSON.stringify(offline)).not.toContain("51.501233");
    expect(readWalks([{ ...offline, extra: "не хранить" }], [day])).toEqual([offline]);
    expect(readWalks([offline], [day])[0].image).toBe(picture);
  });

  it("не принимает путь от GPS, часть плана или переставленные точки", () => {
    expect(matchWalk([day], walk)).toBe(day);
    expect(matchWalk([day], { ...walk, points: [...points].reverse() })).toBe(null);
    expect(matchWalk([day], { ...walk, points: [{lat: 51.51, lng: -0.07}, points[1]] })).toBe(null);
    expect(matchWalk([day], { ...walk, points: [points[0]] })).toBe(null);
    expect(matchWalk([day], { ...walk, dayNumber: 2 })).toBe(null);
    expect(() => projectWalk(day, {...walk, route: {...walk.route, path: []}}, saved, null)).toThrow();
  });

  it("отбрасывает повреждённые или внешние подложки, сохраняя схему", () => {
    for (const image of ["https://example.test/x", "data:image/svg+xml;base64,YQ==", picture + "x".repeat(240_000)]) {
      const loaded = readWalks([{...offline, image}], [day])[0];
      expect(loaded.line).toBe(offline.line);
      expect(loaded.image).toBeUndefined();
    }
    expect(readWalks([null, offline], [day])).toEqual([]);
    expect(readWalks([{...offline, line: "broken"}], [day])).toEqual([]);
  });

  it("сбрасывает только пути изменённых дней, не выдаёт старую дату за новую", () => {
    const other = { ...day, dayNumber: 2 };
    const next = projectWalk(other, { ...walk, dayNumber: 2 }, saved, null);
    expect(updateWalks([offline], [day, other], next)).toEqual([next, offline]);
    expect(updateWalks([offline], [{...day, date: "2026-03-01"}])).toEqual([]);
    expect(updateWalks([offline, next], [{...day, places: [...points].reverse()}, other])).toEqual([next]);
    expect(updateWalks([offline], [day], offline)).toEqual([offline]);
  });

  it("не стирает другие дни ради одной большой картинки", () => {
    const days = Array.from({length: 7}, (_, i) => ({...day, dayNumber: i+1}));
    const all = days.map(d => projectWalk(d, { ...walk, dayNumber: d.dayNumber }, saved, "data:image/png;base64," + "A".repeat(230_000)));
    expect(() => updateWalks(all.slice(1), days, all[0])).toThrow("Недостаточно места");
    expect(updateWalks(all.slice(1), days, { ...all[0], image: undefined })).toHaveLength(7);
  });
});
