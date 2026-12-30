import { describe, expect, it } from "vitest";
import { decodeWalkShape, readValhalla, valhallaPayload, walkingPoints } from "./walking-route-valhalla";
import { isWalkingRoute, MAX_WALK_SHAPE } from "./walking-route";

const a = {lat: 0, lng: 0};
const b = {lat: 0.001, lng: 0.001};
const summary = {time: 160.7, length: 0.222, has_ferry: false};
function path() {
  const maneuver = {
    begin_shape_index: 0, travel_mode: "pedestrian", instruction: "Дойдите до перехода.",
    length: 0.11, time: 83, ferry: false, gate: false,
  };
  return {trip: {
    status: 0,
    units: "kilometers",
    summary: {...summary, time: 320, length: 0.444},
    legs: [
      // Геометрия углом. Возвращаемся по другой стороне квартала.
      {shape:"??o}@??o}@", summary, maneuvers:[{...maneuver}]},
      {shape:"o}@o}@n}@??n}@", summary:{...summary, time:159.3}, maneuvers:[{...maneuver}]},
    ],
  }};
}

describe("Пеший маршрут", () => {
  it("оставляет обратный путь отдельным участком со своей геометрией и временем", () => {
    const route = readValhalla(path(), [a, b, a]);
    if (typeof route === "string") throw Error(route);
    expect(isWalkingRoute(route)).toBe(true);
    expect(route.path).toEqual([a,{lat:0.001,lng:0},b,{lat:0,lng:0.001},a]);
    expect(route.legs).toEqual([
      {meters:222, seconds:161, startIndex:0, endIndex:2},
      {meters:222, seconds:159, startIndex:2, endIndex:4},
    ]);
    expect(route.meters).toBe(444);
    expect(route.seconds).toBe(320);
    expect(route.steps[1]).toMatchObject({pathIndex:2, legIndex:1, meters:110, seconds:83});
    expect(route.warning).toBeUndefined();
  });

  it("не принимает повреждённую геометрию, чужой профиль, паром или потерянный участок", () => {
    const mutations = [
      (r: ReturnType<typeof path>) => { r.trip.units = "miles"; },
      (r: ReturnType<typeof path>) => { r.trip.legs[0].maneuvers[0].travel_mode = "drive"; },
      (r: ReturnType<typeof path>) => { r.trip.summary.has_ferry = true; },
      (r: ReturnType<typeof path>) => { r.trip.legs[1].maneuvers[0].ferry = true; },
      (r: ReturnType<typeof path>) => { r.trip.legs.pop(); },
      (r: ReturnType<typeof path>) => { r.trip.legs[0].shape = "????"; },
      (r: ReturnType<typeof path>) => { r.trip.legs[0].shape = "??o}@o}@"; },
      (r: ReturnType<typeof path>) => { r.trip.legs[1].shape = "o{@o}@n}@??n}@"; },
      (r: ReturnType<typeof path>) => { r.trip.legs[1].maneuvers[0].begin_shape_index = 3; },
      (r: ReturnType<typeof path>) => { r.trip.legs[0].summary = {...summary, time:2}; },
    ];
    for (const mutate of mutations) {
      const fixture = path();
      mutate(fixture);
      expect(typeof readValhalla(fixture, [a,b,a])).toBe("string");
    }
  });

  it("предупреждает о воротах и небольшом смещении, отказывает при привязке за 50 м", () => {
    const raw = path();
    raw.trip.legs[0].maneuvers[0].gate = true;
    const route = readValhalla(raw, [a, {...b,lat:0.0012},a]);
    if (typeof route === "string") throw Error(route);
    expect(route.warning).toContain("22 м");
    expect(route.warning).toContain("ворота");
    expect(readValhalla(raw, [a, {...b,lat:0.002},a])).toMatch(/вход/);
  });

  it("проверяет формат polyline6 и лимит точек", () => {
    expect(decodeWalkShape("??n}@??n}@")).toEqual([a,{lat:-0.001,lng:0},{lat:-0.001,lng:-0.001}]);
    for (const bad of ["", "??", "??_", "??o}@","???<", "??______?", "??~~~~~^?", "??".repeat(MAX_WALK_SHAPE+1)]) {
      expect(decodeWalkShape(bad)).toBeNull();
    }
  });

  it("не доверяет устаревшей или повреждённой копии на клиенте", () => {
    const route = readValhalla(path(), [a,b,a]);
    if (typeof route === "string") throw Error(route);
    for (const bad of [
      undefined, null, {}, {...route, path:[null,null]}, {...route, legs:[]}, {...route,seconds:0},
      {...route, source:0}, {...route,path:[...route.path,{lat:1,lng:1}]},
      {...route, steps:[{...route.steps[0], instruction:""}]},
      {...route, steps:[{...route.steps[0], pathIndex:3}]},
    ]) expect(isWalkingRoute(bad)).toBe(false);
  });

  it("нормализует координаты, не пропускает названия, далёкие поездки и пустой путь", () => {
    expect(walkingPoints({points:[a,b,a]})).toEqual([a,b,a]);
    expect(walkingPoints({points:[a,{...b,lng:0.001000212}]})).toEqual([a,b]);
    for (const invalid of [
      {points:[a,a]}, {points:[a]}, {points:[a,{...b,lng:Infinity}]},
      {points:[a,{...b,lat:91}]}, {points:[a,{...b,lng:2}]}, {points:[a,{...b,name:"Секрет"}]},
      {points:[a,b],url:"https://another.example/route"}, {points:Array(8).fill([a,b]).flat()},
    ]) expect(typeof walkingPoints(invalid)).toBe("string");
    expect(valhallaPayload([a,b]).costing).toBe("pedestrian");
  });
});
