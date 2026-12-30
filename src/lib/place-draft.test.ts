import { describe, it, expect } from "vitest";
import { draftFromPlace, diffPlaceDraft, parseBudget, placeEdit, type PlaceDraft } from "./place-draft";
import type { Place } from "./types";

const place = (over: Partial<Place>): Place =>
  ({
    id: "p1",
    name: "Музей",
    description: "Интересно",
    category: "sight",
    lat: 1,
    lng: 2,
    dayId: "d1",
    timeOfDay: "morning",
    status: "planned",
    budget: 25,
    address: "Улица 1",
    notes: null,
    rating: null,
    visitedAt: null,
    order: 0,
    ...over,
  }) as Place;

const draft = (over: Partial<PlaceDraft>): PlaceDraft => ({
  name: "Музей",
  category: "sight",
  timeOfDay: "morning",
  budget: "25",
  address: "Улица 1",
  description: "Интересно",
  lat: 1,
  lng: 2,
  dayId: "d1",
  ...over,
});

describe("parseBudget", () => {
  it("строка → число|null", () => {
    expect(parseBudget("25")).toBe(25);
    expect(parseBudget(" 12.5 ")).toBe(12.5);
    expect(parseBudget("")).toBeNull();
    expect(parseBudget("abc")).toBeNull();
  });
});

describe("draftFromPlace", () => {
  it("переносит поля места в строковую форму ввода", () => {
    const d = draftFromPlace(place({ budget: null, timeOfDay: null }));
    expect(d).toEqual(draft({ budget: "", timeOfDay: "" }));
  });
});

describe("Параллельное редактирование места", () => {
  it("сравнивает изменённые поля с исходными значениями, включая null и пустую строку", () => {
    const base = place({ budget: null, address: "", description: null });
    const edit = placeEdit(base, draft({ address: "Новый адрес" }));
    expect(edit.expected).toEqual({ budget: null, address: "", description: null });
    expect(edit.patch).toEqual({ budget: 25, address: "Новый адрес", description: "Интересно" });
  });

  it("при принятии версии из маршрута не теряет независимую правку", () => {
    const current = place({ name: "Чужое имя", address: "Улица 2" });
    const mine = draft({ name: "Моё имя", budget: "30" });
    const edit = placeEdit(place({}), mine, current);
    expect(edit.conflicts).toEqual(["name"]);
    expect(edit.expected).toEqual({ name: "Чужое имя", budget: 25 });
    expect(edit.merged).toEqual(draft({ name: "Чужое имя", address: "Улица 2", budget: "30" }));
    expect(placeEdit(current, edit.merged).patch).toEqual({ budget: 30 });
  });

  it("не смешивает широту и долготу разных точек", () => {
    const edit = placeEdit(place({}), draft({ lat: 3 }), place({ lng: 4 }));
    expect(edit.conflicts).toEqual(["lat", "lng"]);
    expect(edit.expected).toEqual({ lat: 1, lng: 4 });
    expect(edit.merged).toMatchObject({ lat: 1, lng: 4 });
  });
});

describe("diffPlaceDraft", () => {
  it("нет изменений — пустой патч", () => {
    expect(diffPlaceDraft(draft({}), draft({}))).toEqual({});
  });

  it("изменения собираются в готовое тело PATCH (включая сбросы в null)", () => {
    const patch = diffPlaceDraft(
      draft({}),
      draft({ name: "  Новый музей ", timeOfDay: "", budget: "", address: "  ", description: "" })
    );
    expect(patch).toEqual({
      name: "Новый музей",
      timeOfDay: null,
      budget: null,
      address: null,
      description: null,
    });
  });

  it("бюджет сравнивается по числу, а не по строке («25.0» == 25)", () => {
    expect(diffPlaceDraft(draft({ budget: "25" }), draft({ budget: "25.0" }))).toEqual({});
    expect(diffPlaceDraft(draft({ budget: "25" }), draft({ budget: "30" }))).toEqual({ budget: 30 });
  });

  it("день не часть диффа (перенос дня — отдельная мутация)", () => {
    expect(diffPlaceDraft(draft({}), draft({ dayId: "d2" }))).toEqual({});
  });

  it("перенос точки с карты — lat/lng уходят парой", () => {
    expect(diffPlaceDraft(draft({}), draft({ lat: 1.0001, lng: 2.0001 }))).toEqual({ lat: 1.0001, lng: 2.0001 });
  });

  it("микросдвиг координат (GPS-шум) не считается изменением", () => {
    expect(diffPlaceDraft(draft({}), draft({ lat: 1 + 1e-9, lng: 2 - 1e-10 }))).toEqual({});
  });
});
