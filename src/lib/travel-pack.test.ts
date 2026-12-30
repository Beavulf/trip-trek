import { describe, expect, it } from "vitest";
import { parseTravelPack, projectTravelPack, travelDestinations, travelPackReviewAt, travelRouteChanged } from "./travel-pack";

const day = { dayNumber: 5, date: "2026-03-21", city: "Шанхай", title: "Прогулка" };
const stay = { name: "Отель", city: day.city, checkIn: day.date, checkOut: "2026-03-22" };

function snapshot(places: unknown[], stays: unknown[], cityKey?: string) {
  const raw = JSON.stringify({
    tripId: "t", userId: "u", title: "Путешествие", currency: "USD", saved: day.date,
    days: [{ ...day, cityKey, places }, { ...day, dayNumber: 6, city: "Рим", cityKey: "rome", places: [] }],
    stays, phrases: [],
  });
  const pack = parseTravelPack(raw, "t", "u")!;
  const destination = travelDestinations(pack.days);
  return {
    day: pack.days[0].dayNumber,
    places: pack.days[0].places.map(p => destination(p, day.city)),
    stays: pack.stays.map(s => destination(s, s.city)),
  };
}

describe("адреса сохранённого маршрута", () => {
  it("старая копия без cityKey и координат жилья использует точки того же города", () => {
    const saved = snapshot([{ name: "Башня", lat: 31.23, lng: 121.47 }], [{ ...stay, address: "  外滩 12 & 14  " }]);
    expect(saved.day).toBe(5);
    expect(saved.places[0].copy).toBe("31.23, 121.47");
    expect(saved.places[0].url).toContain("uri.amap.com/navigation?to=121.47,31.23");
    expect(saved.stays[0].copy).toBe("外滩 12 & 14");
    expect(new URL(saved.stays[0].url).searchParams.get("keyword")).toBe("Шанхай 外滩 12 & 14");
  });

  it("выбирает карту по точке жилья, адрес копирует как текст, при отсутствии точки учитывает город дня", () => {
    const saved = snapshot([{ name: "Музей", lat: 0, lng: 0 }],
      [{ ...stay, address: "Улица 7", lat: 22.32, lng: 114.17 }], "custom:31.23,121.47");
    expect(saved.stays[0]).toMatchObject({ copy: "Улица 7", kind: "адрес" });
    expect(saved.stays[0].url).toContain("google.com/maps/dir/?api=1&destination=22.32,114.17");
    expect(saved.places[0].url).toContain("uri.amap.com/search");
    expect(saved.places[0].copy).toBe("Музей");
  });

  it("не отправляет в океан или к пустому адресу, сохраняет нулевую широту", () => {
    const saved = snapshot([{ name: " ", address: " ", lat: 0, lng: 0 }, { name: "", lat: 0, lng: -78 }],
      [{ ...stay, name: " ", lat: 93, lng: 1 }, { ...stay, nameLocal: "旅店" }]);
    expect(saved.places[0]).toMatchObject({ copy: "", url: "" });
    expect(saved.places[1]).toMatchObject({ copy: "0, -78", kind: "координаты" });
    expect(saved.stays[0]).toMatchObject({ copy: "", url: "" });
    expect(saved.stays[1].copy).toBe("旅店");
  });

  it.each(["custom:999,32", "custom:0,0", "custom:NaN,120"])("невалидный центр %s и битые точки не меняют карту", (key) => {
    const saved = snapshot([
      { name: "Башня", lat: 31.23, lng: 121.47 },
      { name: "Без координат", lat: 0, lng: 0 },
      { name: "Сбой", lat: 91, lng: 15 },
    ], [stay], key);
    expect(saved.stays[0].url).toContain("uri.amap.com/search");
  });
});

describe("свежесть копии в дороге", () => {
  const saved = "2026-03-20T23:59:50.000Z";
  const time = Date.parse(saved);
  const place = { name: "Музей", address: "Дом 5" };
  const days = [{ ...day, places: [place] }];
  const meta = { title: "Тур", currency: "USD" };
  const pack = { ...meta, saved, canEdit: false, ...projectTravelPack(days, [], []) };

  it("старая копия без часов сохраняет слот и не отличается от маршрута с пустым расписанием", () => {
    const old = [{ ...day, places: [{ ...place, timeOfDay: "morning" }] }];
    const restored = parseTravelPack(JSON.stringify({ ...pack, days: old, userId: "u", tripId: "t" }), "t", "u")!;
    expect(restored.days[0].places[0]).toMatchObject({ timeOfDay: "morning", startMinute: null, fixed: null });
    const current = [{ ...day, places: [{ ...old[0].places[0], startMinute: null, fixed: false }] }];
    expect(travelRouteChanged(restored, { meta, days: current }, time + 1)).toBe(false);
  });

  it("сохраняет полночь и закрепление, замечает изменения времени без ложного предупреждения после обновления", () => {
    const timed = (startMinute: number, fixed: boolean) => [{ ...day, places: [{ ...place, startMinute, fixed }] }];
    const savedDays = projectTravelPack(timed(0, true), [], []).days;
    const restored = parseTravelPack(JSON.stringify({ ...pack, days: savedDays, userId: "u", tripId: "t" }), "t", "u")!;
    expect(restored.days[0].places[0]).toMatchObject({ startMinute: 0, fixed: true });
    expect(travelRouteChanged(restored, { meta, days: timed(0, true) }, time + 1)).toBe(false);
    expect(travelRouteChanged(restored, { meta, days: timed(0, false) }, time + 1)).toBe(true);
    expect(travelRouteChanged(restored, { meta, days: timed(1439, true) }, time + 1)).toBe(true);
    expect(projectTravelPack(timed(1440, true), [], []).days[0].places[0]).toMatchObject({ startMinute: null, fixed: null });
  });

  it("предупреждает через 24 часа, а не в ближайшую полночь", () => {
    expect(travelPackReviewAt(saved)).toBe(Date.parse("2026-03-21T23:59:50.000Z"));
  });

  it("замечает изменённый адрес, удалённый день и название поездки", () => {
    expect(travelRouteChanged(pack, { meta, days: [{ ...day, places: [{ ...place, address: "Дом 7" }] }] }, time + 1)).toBe(true);
    expect(travelRouteChanged(pack, { meta, days: [] }, time + 1)).toBe(true);
    expect(travelRouteChanged(pack, { meta: { ...meta, title: "Новый тур" }, days }, time + 1)).toBe(true);
  });

  it("игнорирует старый кэш, неизвестный ответ и поля, которых нет в копии", () => {
    for (const updated of [time - 1, time, NaN]) {
      expect(travelRouteChanged(pack, { meta, days: [] }, updated)).toBe(false);
    }
    expect(travelRouteChanged(pack, undefined, time + 1)).toBe(false);
    expect(travelRouteChanged(pack, { meta, days: null }, time + 1)).toBe(false);
    expect(travelRouteChanged(pack, { meta, days: [{ ...day, places: [{ ...place, notes: "личное" }] }] }, time + 1)).toBe(false);
  });
});
