import { describe, expect, it } from "vitest";
import type { Day, Place } from "@/lib/types";
import { overviewActions, overviewPeriod, pickNextStep, requiresFreshAccess } from "./dashboard-plan";

describe("Быстрые действия на Обзоре", () => {
  it("предлагает приглашение только при доступном коде", () => {
    expect(overviewActions("before", true, true)).toEqual(["checklist", "lodging", "invite"]);
    expect(overviewActions("before", true, false)).toEqual(["checklist", "lodging", "budget"]);
  });
  it("открывает запись трат и фото только редакторам", () => {
    expect(overviewActions("during", true, false)).toEqual(["lodging", "expense", "photo"]);
    expect(overviewActions("during", false, true)).toEqual(["lodging", "phrases", "gallery"]);
  });
  it("после поездки и в архиве оставляет фотографии, дневник и расчёты", () => {
    expect(overviewActions("after", true, true)).toEqual(["gallery", "journal", "budget"]);
    expect(overviewActions("after", false, false)).toEqual(["gallery", "journal", "budget"]);
  });
});

function place(status: Place["status"], timeOfDay: string | null = null): Place {
  return { id: status + timeOfDay, status, timeOfDay } as Place;
}
function day(dayNumber: number, ...places: Place[]): Day {
  return { dayNumber, places, id: String(dayNumber) } as Day;
}

describe("Ближайшая точка на Обзоре", () => {
  it("различает пустой маршрут, день без мест и полностью пройденный маршрут", () => {
    expect(pickNextStep([], 1).kind).toBe("no-days");
    expect(pickNextStep([day(1), day(2)], 2)).toEqual({ kind: "empty", dayNumber: 2 });
    expect(pickNextStep([day(1, place("visited"))], 1).kind).toBe("complete");
  });

  it("до старта находит первый день с местом, в пути показывает ближайший будущий день", () => {
    const days = [day(1, place("planned")), day(2, place("visited")), day(3, place("current"))];
    expect(pickNextStep(days, 0)).toMatchObject({ kind: "next", dayNumber: 1 });
    expect(pickNextStep(days, 2)).toMatchObject({ kind: "next", dayNumber: 3 });
  });

  it("выбирает в порядке разделов Маршрута без перестановки исходных точек", () => {
    const entries = [place("planned", "evening"), place("planned", "morning")];
    expect(pickNextStep([day(1, ...entries)], 1)).toMatchObject({ kind: "next", place: entries[1] });
    expect(entries[0].timeOfDay).toBe("evening");
  });

  it("не объявляет маршрут пройденным, когда остались только вчерашние места", () => {
    const days = [day(1, place("planned")), day(2, place("visited"))];
    expect(pickNextStep(days, 2)).toEqual({ kind: "missed", dayNumber: 1 });
  });
});

describe("Состояния Обзора", () => {
  const settings = { startDate: "2026-06-11", endDate: null, totalDays: 3 };
  it("до старта темп трат рассчитывается на длительность поездки, даже если до неё месяц", () => {
    expect(overviewPeriod(settings, "2026-05-11")).toMatchObject({ phase: "before", paceDays: 3, countdown: 31 });
  });
  it("учитывает последний день, вычисляемый без явного endDate, и статус архива", () => {
    expect(overviewPeriod(settings, "2026-06-13")).toMatchObject({ phase: "during", paceDays: 1 });
    expect(overviewPeriod(settings, "2026-06-14")).toMatchObject({ phase: "after", paceDays: 0 });
    expect(overviewPeriod(settings, "2026-06-12", "completed").phase).toBe("after");
  });
  it("учитывает календарную дату завершения в UTC", () => {
    const timed = { ...settings, endDate: "2026-06-13T23:59:59.999Z" };
    expect(overviewPeriod(timed, "2026-06-14").phase).toBe("after");
  });
  it("не показывает кэш после потери доступа или удаления поездки", () => {
    for (const status of [401, 403, 404]) expect(requiresFreshAccess({ status })).toBe(true);
    for (const error of [null, new Error("offline"), { status: 503 }]) expect(requiresFreshAccess(error)).toBe(false);
  });
});
