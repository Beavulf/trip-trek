import { describe, it, expect } from "vitest";
import { ideaMapLink, mapFriendVotes, mapPlaceCategory, readIdeaMapLink, spacedPins, visibleMapFrame } from "./map-discovery";

describe("Место с карты", () => {
  it("переносит координаты со ссылкой, включая нулевую долготу", () => {
    const link = ideaMapLink({ lat: 51.47781, lng: 0, url: "https://www.openstreetmap.org/node/7" });
    expect(link).toContain("/node/7?");
    expect(readIdeaMapLink(link, "Greenwich")).toEqual({ lat: 51.47781, lng: 0, address: "Greenwich" });
    expect(readIdeaMapLink("https://elsewhere.test/?mlat=1&mlon=2")).toBeNull();
    expect(readIdeaMapLink("https://www.openstreetmap.org/?mlat=999&mlon=2")).toBeNull();
    expect(readIdeaMapLink("https://www.openstreetmap.org/")).toBeNull();
  });
  it("выбирает одну из поддерживаемых категорий", () => {
    expect(mapPlaceCategory("cafe","food")).toBe("cafe");
    expect(mapPlaceCategory("subway_entrance","transport")).toBe("transport");
    expect(mapPlaceCategory("fast_food","food")).toBe("restaurant");
    expect(mapPlaceCategory()).toBe("sight");
  });
  it("даёт приоритет выбранному объекту в плотной группе", () => {
    const points = [{x: 0, y: 0}, {x: 12, y: 5}, {x: 51, y: 5}];
    expect(spacedPins(points)).toEqual([0,2]);
    expect(spacedPins(points, 1)).toEqual([1,2]);
    expect(spacedPins(points.map(p => ({x: p.x * 4, y: p.y * 4})))).toEqual([0,1,2]);
    expect(spacedPins([], -1)).toEqual([]);
  });
  it("отделяет собственный голос от выбора друзей и учитывает главный вход", () => {
    const p = {lat: 51, lng: -1, id: "way/123", entrance: {lat: 51.01, lng: -1}, sourceUrl: "https://www.openstreetmap.org/way/123"};
    const url = ideaMapLink({...p.entrance, url: p.sourceUrl});
    expect(mapFriendVotes([p], [{url, votes: 1, voted: true}]).size).toBe(0);
    expect(mapFriendVotes([p], [{url, votes: 3, voted: true}]).get(p.id)).toBe(2);
    expect(mapFriendVotes([p], [{url: null, votes: 3, voted: true}]).size).toBe(0);
  });
  it("центр остаётся выше мобильной панели и справа от списка на ПК", () => {
    expect(visibleMapFrame(390, 522, 390, 290).y).toBeLessThan(220);
    expect(visibleMapFrame(1152, 610, 352, 580).x).toBeGreaterThan(650);
  });
});
