import { describe, it, expect } from "vitest";
import { closestPlaces, nearbyParams, nearbyTile, nearbyOverpassQuery, readNearbyBatch, type NearbyQuery } from "./nearby-osm";

const center: NearbyQuery = { lat: 0, lng: 0, category: "all", radius: 800 };
const node = (id: number, tags: object, lat = 0, lon = 0) => ({ type: "node", id, tags, lat, lon });
const find = (elements: unknown[], query = center) =>
  closestPlaces(readNearbyBatch({ elements }, query.category)!.places, query);

describe("Поиск по выбранной точке", () => {
  it("различает «Все» на карте и в разделе заведений", () => {
    const read = (params: string) => nearbyParams(new URLSearchParams(params));
    expect(read("scope=map&lat=0&lng=0")).toEqual(center);
    expect(read("lat=0&lng=0&category=all")).toEqual({ ...center, category: "food", radius: 1500 });
    expect(read("lat=0&lng=0&category=cafe&radius=3000")).toMatchObject({ category: "cafe", radius: 3000 });
    expect(read("scope=map&lat=-22.2&lng=88&category=park&radius=9000")).toMatchObject({ category: "park", radius: 2000 });
    for (const raw of ["", "lat=0", "lat=1&lng=182", "lat=91&lng=1", "lat=1x&lng=2", "lat=1&lng=NaN",
      "lat=1&lng=2&category=__proto__", "scope=map&lat=2&lng=3&category=constructor", "lat=1&lng=2&radius=-34"]) {
      expect(read(raw)).toBeNull();
    }
  });

  it("не отправляет поставщику точные координаты, проверяет фактический радиус после округления", () => {
    const q = { ...center, lat: 50.123454, lng: 12.456499 };
    const osm = nearbyOverpassQuery(nearbyTile(q));
    expect(osm).not.toContain("50.123454");
    expect(osm).not.toContain("12.456499");
    expect(osm).toContain("node.places");
    expect(osm).toContain("way.places");
    expect(osm).toContain("rel.places");
    expect(nearbyOverpassQuery({ ...center, lat: 90 })).toContain("(around:");
    expect(nearbyOverpassQuery({ ...center, lng: -180 })).toContain("(around:");
    const tags = { amenity: "toilets" };
    expect(find([node(1, tags, 0.0071), node(2, tags, 0.0073)])).toHaveLength(1);
  });

  it("принимает центры зданий и составных объектов, сохраняет местный адрес, часы и источник", () => {
    const result = find([
      { type: "way", id: 8, center: { lat: 0.001, lon: 0 }, tags: { tourism: "museum", name: "博物馆", "name:ru": "Музей",
        "addr:street": "中山路", "addr:housenumber": "8号", "addr:city": "上海",
        opening_hours: "Mo-Fr 10:00-20:00", website: "https://museum.example.org/" } },
      { type: "relation", id: 8, center: { lat: 0.002, lon: 0 }, tags: { leisure: "park", name: "Сад" } },
      { type: "way", id: 5, tags: { leisure: "garden" } },
    ]);
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({
      id: "way/8", group: "sight", name: "Музей", localName: "博物馆", address: "中山路 8号, 上海",
      distance: 111, openingHours: "Mo-Fr 10:00-20:00", website: "https://museum.example.org/",
      sourceUrl: "https://www.openstreetmap.org/way/8",
    });
    expect(result[1]).toMatchObject({ id: "relation/8", group: "park", distance: 222, localName: null });
  });

  it("выдаёт явный главный вход замкнутого контура отдельно от центра и расстояния", () => {
    const query = nearbyOverpassQuery(center);
    expect(query).toContain('node(w.places)["entrance"="main"]->.doors;.doors out count;');
    expect(query).toContain(".doors out body qt 320;way.places(bn.doors);out skel qt 320;");
    expect(query).not.toContain("[bbox:");
    expect(nearbyOverpassQuery({ ...center, radius: 5000 })).not.toContain(".doors");
    const result = find([
      { type: "way", id: 8, center: { lat: 0.001, lon: 0 }, tags: { tourism: "museum" } },
      { type: "relation", id: 8, center: { lat: 0.002, lon: 0 }, tags: { leisure: "park" } },
      { type: "count", tags: { nodes: "1" } },
      node(7, { entrance: "main", amenity: "cafe" }, 0.0002, -0.0004),
      { type: "way", id: 8, nodes: [7, 9, 12, 7] },
    ]);
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({
      id: "way/8", distance: 111, lat: 0.001, lng: 0, entrance: { lat: 0.0002, lng: -0.0004 },
    });
    expect(result[1]).not.toHaveProperty("entrance");
  });

  it("не угадывает вход по соседству, при неполном, неоднозначном или закрытом входе", () => {
    const building = { type: "way", id: 8, center: { lat: 0, lon: 0 }, tags: { tourism: "museum" } };
    const outline = { type: "way", id: 8, nodes: [1, 7, 9, 1] };
    const main = node(7, { entrance: "main" });
    const count = { type: "count", tags: { nodes: "1" } };
    const two = { type: "count", tags: { nodes: "2" } };
    for (const extra of [
      [count, main, { ...outline, nodes: [1, 2, 3, 1] }],
      [count, main, { ...outline, nodes: [1, 7, 9, 12] }],
      [count, main, outline, { ...outline, id: 3 }],
      [two, main, node(9, { entrance: "main" }), outline],
      [count, node(7, { entrance: "yes" }), outline],
      [count, node(7, { entrance: "main", access: "private" }), outline],
      [count, node(7, { entrance: "main" }, 91), outline],
      [two, main, outline],
      [count, main, ...Array.from({ length: 320 }, (_, i) => ({ ...outline, id: i + 1 }))],
    ]) {
      expect(find([building, ...extra])[0]).not.toHaveProperty("entrance");
    }
  });

  it("сохраняет безымянные объекты, отбрасывает закрытые и некорректные точки", () => {
    const result = find([
      node(1, { amenity: "atm" }), node(2, { amenity: "drinking_water" }),
      node(3, { amenity: "toilets" }), node(4, { amenity: "pharmacy" }),
      node(5, { railway: "subway_entrance" }), node(6, { shop: "supermarket" }),
      node(9, { amenity: "pharmacy", access: "private" }), node(8, { amenity: "restaurant" }, Number.NaN),
      node(7, { leisure: "gym" }), { id: -1 }, null, node(0, { amenity: "cafe" }), node(11, { amenity: "bar", access: "no" }),
    ]);
    expect(result.map(p => p.name)).toEqual(["Банкомат", "Питьевая вода", "Туалет", "Аптека", "Вход в метро", "Супермаркет"]);
    expect(result.every(p => p.openingHours === null && p.address === null)).toBe(true);
    for (const website of ["javascript:alert(1)", "data:text/html,test", "https://127.0.0.1", "https://test:pass@example.org", "https://db"]) {
      expect(find([node(1, { amenity: "cafe", website })])[0].website).toBeNull();
    }
  });

  it("применяет порядок до ограничения количества и не склеивает разные филиалы", () => {
    const named = { name: "Кафе у дома", amenity: "cafe" };
    const items = [node(1, named, 0.001), node(2, { ...named, name: "КАФЕ У ДОМА!" }, 0.0011),
      node(3, named, 0.00005), node(4, { name: "Бистро", amenity: "fast_food" }), node(5, { amenity: "pub" })];
    expect(find([...items, ...items]).map(p => p.id)).toEqual(["node/4", "node/5", "node/3", "node/1"]);
    expect(find([...items].reverse())).toEqual(find(items));
    expect(find(items, { ...center, category: "restaurant" }).map(p => p.id)).toEqual(["node/4"]);
    expect(find(items, { ...center, category: "bar" }).map(p => p.id)).toEqual(["node/5"]);
    const nearLast = Array.from({ length: 60 }, (_, i) => node(i + 1, { ...named, name: "Кафе " + i }, (59 - i) / 10000));
    expect(find(nearLast)).toHaveLength(30);
    expect(find(nearLast)[0].id).toBe("node/60");
  });

  it("объединяет совпадающие метки памятника и выбирает вариант с местным названием", () => {
    const column = node(2, { historic: "monument", name: "Nelson's Column", "name:ru": "Колонна Нельсона" });
    const statue = node(1, { historic: "monument", name: "Horatio Nelson" });
    const nearby = node(3, { historic: "monument", name: "Другой памятник" }, 0.00006);
    const expected = ["Колонна Нельсона", "Другой памятник"];
    expect(find([column, statue, nearby]).map(p => p.name)).toEqual(expected);
    expect(find([nearby, statue, column]).map(p => p.name)).toEqual(expected);
  });

  it("отличает сбой поставщика от пустой выдачи", () => {
    expect(readNearbyBatch({ elements: [], remark: "runtime error" }, "all")).toBeNull();
    expect(readNearbyBatch({}, "all")).toBeNull();
    expect(readNearbyBatch({ elements: [] }, "all")).toEqual({ places: [], limited: false });
  });
});
