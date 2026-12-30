import { describe, expect, it } from "vitest";
import { addressMatches, addressSearchUrl, dayForMap, typedLocation, usableAddress, validLocation } from "./map-location";
import { buildRouteCities } from "./route";
import type { Day } from "./types";

describe("Поиск и выбор места", () => {
  it("оставляет одноимённые адреса в разных городах и убирает дубли координат", () => {
    const first = { lat: "0", lon: "-0.2", display_name: "Парк, Лондон, Великобритания" };
    const next = { lat: "42.9", lon: "-81.2", display_name: "Парк, Лондон, Канада" };
    expect(addressMatches([first, { ...first }, next])).toEqual([
      { lat: 0, lng: -0.2, address: first.display_name },
      { lat: 42.9, lng: -81.2, address: next.display_name },
    ]);
  });

  it("в ответе поиска нет точек без подписи, некорректных и пустых координат", () => {
    const item = { lat: "45", lon: "10", display_name: "Улица" };
    expect(addressMatches([null, "x", {}, { ...item, lat: "45x" }, { ...item, lon: " " },
      { ...item, lat: "-91" }, { ...item, lon: "181" }, { ...item, display_name: "" }])).toEqual([]);
  });

  it("передаёт адрес целиком и ориентируется на выбранный город без жёсткой границы", () => {
    const params = new URL(addressSearchUrl(" Морской & Южный #2 ", { lat: -89.9, lng: 179.99 })).searchParams;
    expect(params.get("q")).toBe("Морской & Южный #2");
    expect(params.get("viewbox")).toBe("179.59,-89.60,180.00,-90.00");
    expect(params.has("bounded")).toBe(false);
  });

  it("позволяет вставить координаты без внешнего поиска", () => {
    expect(typedLocation(" -23.4567, 0 ")).toEqual({ lat: -23.4567, lng: 0 });
    expect(typedLocation("0; -180")).toEqual({ lat: 0, lng: -180 });
    expect(typedLocation("Москва, 2")).toBeNull();
    expect(typedLocation("90.01, 180")).toBeNull();
    expect(typedLocation("1.2,3.4,5")).toBeNull();
    expect(validLocation({ lat: Infinity, lng: 30 })).toBe(false);
  });

  it("при сбое не сохраняет строку координат как почтовый адрес", () => {
    expect(usableAddress({ address: "23, 45", fallback: true })).toBe("");
    expect(usableAddress()).toBe("");
    expect(usableAddress({ address: " Невский проспект " })).toBe("Невский проспект");
  });
});

describe("Связь карты с маршрутом", () => {
  const days = [
    { id: "a", dayNumber: 1, cityKey: "custom:43,-81" },
    { id: "b", dayNumber: 2, cityKey: "custom:43,-81" },
    { id: "c", dayNumber: 3, cityKey: "london" },
  ];
  it("выбирает нужный день в городе, где путешественник провёл несколько дней", () => {
    expect(dayForMap(days, 2, null)?.id).toBe("b");
    expect(dayForMap(days, 2, days[0].cityKey)?.id).toBe("b");
    expect(dayForMap(days, null, days[0].cityKey)).toBeUndefined();
    expect(dayForMap(days, 2, "london")?.id).toBe("c");
    expect(dayForMap(days, 99, null)).toBeUndefined();
    expect(dayForMap(days.slice(0, 1), null, null)?.id).toBe("a");
  });

  it("у двух разных Лондонов отдельные подписи, у двух дней в одном городе общий фильтр", () => {
    const source: Day[] = days.map((d) => ({
      ...d, city: "Лондон", title: "", date: "", summary: null, accentColor: null, places: [], photos: [],
    }));
    expect(buildRouteCities(source, []).map((r) => r.city)).toEqual(["Лондон · день 1", "Лондон · день 3"]);
    expect(buildRouteCities(source.slice(0, 2), [])[0].city).toBe("Лондон");
    expect(source[0].city).toBe("Лондон");
  });
});
