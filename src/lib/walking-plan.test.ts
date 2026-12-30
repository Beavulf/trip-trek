import { describe, expect, it, vi } from "vitest";
import { cleanStops, dayMatches, pathIssue, timeBalance, durationLabel } from "./walking-plan";
import { placeReviewSearch } from "./place-links";
import { streetFrame } from "./offline-streets";
import { fetchWalkingRoute } from "@/hooks/trip/use-walking-route";
import type { Day, Place } from "./types";

const a = { lat:51.50691, lng:-0.12232, name:"North" };
const b = { lat:51.50574, lng:-0.11717, name:"South" };

describe("Пешком с картой", () => {
  it("складывает разные направления, остановку и резерв", () => {
    const legs = [{seconds:480},{seconds:600}];
    expect(timeBalance(legs,45,15,0)).toEqual({walking:18,minutes:[8,10],spare:12});
    expect(timeBalance(legs,45,15,5)?.spare).toBe(7);
    expect(timeBalance([{seconds:481}],15,10,5)?.spare).toBe(-9);
    expect(timeBalance([{seconds:331},{seconds:327}],45,15,5)?.spare).toBe(14);
    expect(timeBalance([],60,0,0)).toBeNull();
    expect(timeBalance([{seconds:NaN}],30,15,0)).toBeNull();
    expect(durationLabel(69)).toBe("1 ч 9 мин");
  });
  it("только координаты в запросе, можно вернуться тем же мостом", () => {
    expect(cleanStops([a,b])).toEqual([{lat:a.lat,lng:a.lng},{lat:b.lat,lng:b.lng}]);
    expect(pathIssue([a,b,a])).toBeNull();
    expect(pathIssue([a,a])).toContain("совпадают");
    expect(pathIssue(Array(16).fill(a))).toContain("15 мест");
    expect(pathIssue([a,{...b,lng:200}])).toContain("координаты");
  });
  it("сбой маршрутизатора не превращается в прямую линию", async () => {
    try {
      const http=vi.fn().mockResolvedValueOnce(Response.json({error:"Нет тропы"},{status:422}))
        .mockResolvedValueOnce(Response.json({path:[a,b]}));
      vi.stubGlobal("fetch",http);
      const signal = new AbortController().signal;
      await expect(fetchWalkingRoute([a,b],signal)).rejects.toThrow("Нет тропы");
      await expect(fetchWalkingRoute([a,b],signal)).rejects.toThrow("полный путь");
      expect(JSON.parse(http.mock.calls[0][1].body)).toEqual({points:cleanStops([a,b])});
    } finally { vi.unstubAllGlobals(); }
  });
  it("в копию допускает только неизменённый маршрут дня без GPS", () => {
    const saved = {stops:[a,b],dayNumber:2,round:false,gps:false};
    const day = { dayNumber:2, places:[a,b].map((p,i)=>({...p,order:i,id:String(i)} as Place)) } as Day;
    expect(dayMatches(saved,day)).toBe(true);
    expect(dayMatches({...saved,gps:true},day)).toBe(false);
    expect(dayMatches({...saved,stops:[b,a]},day)).toBe(false);
    expect(dayMatches(saved,{...day,dayNumber:3})).toBe(false);
  });
  it("покрывает коридор маршрута ограниченным набором векторных тайлов", () => {
    const frame = streetFrame([a,b])!;
    expect(frame.tiles.length).toBeGreaterThan(0);
    expect(frame.tiles.length).toBeLessThanOrEqual(6);
    expect(streetFrame([])).toBeNull();
    expect(streetFrame([{lat:90,lng:0}])).toBeNull();
    expect(streetFrame([a,{...b,lng:179}])).toBeNull();
  });
  it("для отзывов ищет исходное имя и адрес, для Китая предлагает Amap", () => {
    const p = {...a, localName:"B&B / Café", address:"London, Bridge Road"};
    const link = placeReviewSearch(p);
    expect(new URL(link.href).searchParams.get("query")).toBe("B&B / Café London, Bridge Road");
    expect(placeReviewSearch({...p,lat:39.9,lng:116.4}).href).toContain("uri.amap.com");
    const plain = placeReviewSearch({...p,localName:null,label:p.name});
    expect(plain.named).toBe(false);
    expect(new URL(plain.href).searchParams.get("query")).toBe("51.50691,-0.12232");
  });
});
