import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { exploreOptions, type ExploreStateView } from "@/hooks/trip/use-explore";
import type { NearbyPlace } from "@/lib/nearby-places";
import { ExplorePanel } from "./ExplorePanel";
import { exploreTarget } from "./ExploreDetails";

const point = { lat: 38.692, lng: -9.215 };
const place: NearbyPlace = {
  ...point,
  id: "node/1", group: "food", category: "cafe", label: "Кафе", emoji: "☕",
  name: "Кофейня", localName: "Pastelaria", address: "Rua 1", cuisine: null,
  distance: 125, openingHours: null, website: "javascript:alert(1)", sourceUrl: "https://www.openstreetmap.org/node/1",
};

function panel(state: Partial<ExploreStateView> = {}, canEdit = true) {
  const explore: ExploreStateView = {
    key: "key", searching: true, category: "all", radius: 800, points: [place], friendVotes: new Map(),
    selected: null, offline: false, loading: false, stale: false, partial: false, openFreeMap: false, error: null,
    retry: vi.fn(), back: vi.fn(), search: vi.fn(), searchAt: vi.fn(), setRadius: vi.fn(),
    select: vi.fn(), setCategory: vi.fn(), ...state,
  };
  return renderToStaticMarkup(createElement(ExplorePanel, {
    point, explore, canEdit, onClose: vi.fn(), onAddIdea: vi.fn(), onAddPlace: vi.fn(),
  }));
}

afterEach(() => vi.unstubAllGlobals());

describe("Поиск по выбранной точке", () => {
  it("требует явного выбора точки, поддерживает нулевые координаты и разделяет кэш поездок", () => {
    expect(exploreOptions(null, "a", "all", 800).enabled).toBe(false);
    expect(exploreOptions({ lat: 91, lng: 1 }, "a", "all", 800).enabled).toBe(false);
    expect(exploreOptions({ lat: 0, lng: 0 }, "a", "all", 800).enabled).toBe(true);
    expect(exploreOptions(point, "a", "all", 800).queryKey).not.toEqual(exploreOptions(point, "b", "all", 800).queryKey);
  });

  it("возвращается к тёплым результатам без повторного запроса и передаёт сигнал отмены", async () => {
    const client = new QueryClient();
    const request = vi.fn(async (_url: string, _init: RequestInit) => Response.json({
      places: [place], source: "OSM", stale: false,
    }));
    vi.stubGlobal("fetch", request);
    const options = exploreOptions(point, "trip", "food", 300);
    expect((await client.fetchQuery(options)).places).toEqual([place]);
    await client.fetchQuery(options);
    expect(request).toHaveBeenCalledTimes(1);
    const [[url, init]] = request.mock.calls;
    expect(url).toContain("scope=map");
    expect(url).toContain("radius=300");
    expect(url).toContain("category=food");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    client.clear();
  });

  it("отменяет запрос старой точки и не принимает запоздалый результат", async () => {
    const client = new QueryClient();
    const abort = vi.fn();
    const request = vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_, reject) => {
      init.signal?.addEventListener("abort", () => { abort(); reject(new DOMException("Aborted", "AbortError")); });
    }));
    vi.stubGlobal("fetch", request);
    const options = exploreOptions(point, "trip", "all", 800);
    const pending = client.fetchQuery(options).catch(() => undefined);
    await client.cancelQueries({ queryKey: options.queryKey });
    await pending;
    expect(abort).toHaveBeenCalledTimes(1);
    expect(client.getQueryData(options.queryKey)).toBeUndefined();
    client.clear();
  });

  it("останавливается при лимите запросов без автоматических повторов", async () => {
    const client = new QueryClient();
    const request = vi.fn(async () => new Response(null, { status: 429 }));
    vi.stubGlobal("fetch", request);
    await expect(client.fetchQuery(exploreOptions(point, "a", "all", 800))).rejects.toThrow("Слишком много запросов");
    expect(request).toHaveBeenCalledTimes(1);
    client.clear();
  });

  it("показывает зрителю навигацию и поиск, скрывает добавление в поездку", () => {
    const view = panel({ searching: false }, false);
    expect(view).toContain("Что рядом");
    expect(view).toContain("google.com/maps");
    expect(view).not.toContain("В маршрут");
    expect(view).not.toContain("В идеи");
  });

  it("показывает адрес и местное название, не придумывает часы, ограничивает внешние ссылки", () => {
    const view = panel({ selected: place });
    expect(view).toContain("Pastelaria");
    expect(view).toContain("Скопировать адрес");
    expect(view).toContain("Часы работы не указаны");
    expect(view).toContain("125 м по прямой");
    expect(view).not.toContain("javascript:");
    expect(exploreTarget(place)).toMatchObject({
      ...point, name: "Кофейня", address: "Rua 1", category: "cafe", group: "food", url: place.sourceUrl,
    });
  });

  it("в Китае предлагает Amap и сообщает только известное расписание", () => {
    const view = panel({ selected: { ...place, lat: 39.9, lng: 116.4, openingHours: "24/7" } });
    expect(view).toContain("uri.amap.com");
    expect(view).toContain("Круглосуточно");
    expect(view).not.toContain("google.com/maps");
  });

  it("использует однозначный главный вход для навигации и сохранения", () => {
    const entrance = { lat: 38.69234, lng: -9.21567 };
    const building = { ...place, entrance };
    const view = panel({ selected: building });
    expect(view).toContain("главный вход");
    expect(view).toContain("destination=38.69234,-9.21567");
    expect(exploreTarget(building)).toMatchObject(entrance);
  });

  it("различает пустую область, потерю связи, отказ источника и кэш", () => {
    expect(panel({ points: [] })).toContain("Расширить до 2 км");
    expect(panel({ points: [], offline: true })).toContain("Нет подключения");
    expect(panel({ points: [], error: "Сбой" })).toContain("Повторить поиск");
    expect(panel({ stale: true })).toContain("данные прошлого поиска");
    expect(panel({ stale: true })).toContain("Обновить");
    expect(panel({ stale: true, offline: true })).not.toContain("Обновить");
  });

  it("указывает резервный источник и предупреждает, если мест загружено меньше", () => {
    const view = panel({ partial: true, openFreeMap: true });
    expect(view).toContain("Загружена только часть мест");
    expect(view).toContain("https://openfreemap.org/");
    expect(view).toContain("https://www.openmaptiles.org/");
    expect(view).toContain("https://www.openstreetmap.org/copyright");
    expect(panel({ points: [], partial: true })).toContain("Повторить поиск");
  });

  it("выводит выбор друзей только у отмеченного места и в его карточке", () => {
    const friendVotes = new Map([[place.id, 2]]);
    expect(panel({ friendVotes })).toContain("Выбрали друзья · 2");
    const view = panel({ friendVotes, selected: place });
    expect(view).toMatch(/О месте.*Выбрали друзья · 2.*<\/h3>/);
    expect(panel({ friendVotes: new Map([["way/2", 2], [place.id, 0]]), selected: place }))
      .not.toContain("Выбрали друзья");
  });
});
