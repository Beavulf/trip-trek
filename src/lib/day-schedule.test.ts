import { describe, expect, it } from "vitest";
import { clockLabel, proposeSchedule, type ScheduleRow } from "./day-schedule";

function row(id: string, startMinute: number | null, fields: Partial<ScheduleRow> = {}) {
  return { id, startMinute, durationMin: 30, travelMin: 10, fixed: false, status: "planned", ...fields };
}
const starts = (rows: ScheduleRow[]) => rows.map(item => item.startMinute);

describe("План дня", () => {
  it("выводит время без привязки к часовому поясу и без перехода через сутки", () => {
    expect([0, 7, 60, 754, 1439, 1440, -1, 0.5, NaN].map(clockLabel))
      .toEqual(["00:00", "00:07", "01:00", "12:34", "23:59", "—", "—", "—", "—"]);
  });

  it("без задержки показывает накладку по времени подхода к текущему месту, ничего не передвигает", () => {
    const items = [row("a", 480, { travelMin: 75 }), row("b", 520, { travelMin: 15 }), row("c", 560)];
    const result = proposeSchedule(items, 0);
    expect(starts(result.rows)).toEqual([480, 520, 560]);
    expect(result.issues).toEqual([{ id: "b", text: expect.stringMatching(/5 мин.*08:45/) }]);
    expect(result.incomplete).toBe(0);
    expect(result.overflow).toBe(false);
  });

  it("сдвигает только на остаток задержки, сохраняет все прочие поля и не мутирует исходный план", () => {
    const items = [480, 525, 580, 720].map((start, i) => Object.freeze({ ...row(String(i), start), tag: i }));
    const result = proposeSchedule(items, 20);
    expect(starts(result.rows)).toEqual([500, 540, 580, 720]);
    expect(starts(items)).toEqual([480, 525, 580, 720]);
    expect(result.rows.map(item => item.tag)).toEqual([0, 1, 2, 3]);
    expect(result.issues).toEqual([]);
  });

  it("пропускает посещённое и не переносит фиксированное, даже когда уже не успеваем", () => {
    const result = proposeSchedule([
      row("a", 360, { status: "visited" }), row("b", 420), row("c", 470, { fixed: true }), row("d", 520),
    ], 25);
    expect(starts(result.rows)).toEqual([360, 445, 470, 520]);
    expect(result.issues).toEqual([{ id: "c", text: expect.stringContaining("15 мин") }]);
  });

  it("фиксированное первое посещение тоже проверяет на опоздание", () => {
    const result = proposeSchedule([row("a", 360, { fixed: true }), row("b", 440)], 10);
    expect(starts(result.rows)).toEqual([360, 440]);
    expect(result.issues[0]).toMatchObject({ id: "a", text: expect.stringContaining("10 мин") });
  });

  it("учитывает длительность места без старта и не выдумывает для него время", () => {
    const result = proposeSchedule([row("a", 480), row("b", null), row("c", 560)], 20);
    expect(starts(result.rows)).toEqual([500, null, 580]);
    expect(result.incomplete).toBe(1);
  });

  it("считает карточки с пропусками один раз, отличает ноль от неизвестного времени", () => {
    const result = proposeSchedule([
      row("a", null, { durationMin: null, travelMin: null }),
      row("b", 0, { durationMin: 1, travelMin: 0 }),
      row("c", 30, { durationMin: -1, travelMin: NaN }),
      row("d", 60, { travelMin: null }),
    ], 5);
    expect(result.incomplete).toBe(3);
    expect(starts(result.rows)).toEqual([null, 5, 30, 60]);
    expect(proposeSchedule([row("a", 0, { travelMin: null })], 240).incomplete).toBe(0);
    expect(proposeSchedule([row("a", 0, { durationMin: 0 }), row("b", 30, { travelMin: 1441 })], 0).incomplete).toBe(2);
  });

  it("не заворачивает старт или окончание за полночь, включая ровно 00:00", () => {
    for (const delay of [0, 30, 240]) {
      const result = proposeSchedule([row("a", 1410)], delay);
      expect(result.overflow).toBe(true);
      expect(starts(result.rows)).toEqual([1410]);
      expect(result.issues[0].id).toBe("a");
    }
    expect(proposeSchedule([row("a", 1409)], 0).overflow).toBe(false);
    expect(proposeSchedule([row("a", 1409), row("b", null)], 0).overflow).toBe(true);
  });

  it("не предлагает сдвиг для пустого дня и недопустимой задержки", () => {
    expect(proposeSchedule([], 20)).toEqual({ rows: [], issues: [], incomplete: 0, overflow: false });
    for (const delay of [-1, 0.5, 241, NaN]) expect(starts(proposeSchedule([row("a", 0)], delay).rows)).toEqual([0]);
    expect(starts(proposeSchedule([row("a", 0)], 240).rows)).toEqual([240]);
  });
});
