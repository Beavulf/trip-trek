import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { library, loadTrip, ownerId, prepareFullTrip, readCopy, removeCopy, returnList, storeCopy, TemporaryTripError } from "../../mobile/client/data";

function memory() {
  const values: Record<string, string> = {};
  return Object.assign(values, {
    getItem: (key: string) => values[key] ?? null,
    setItem: (key: string, value: string) => { values[key] = value; },
    removeItem: (key: string) => { delete values[key]; },
  });
}

const signal = () => new AbortController().signal;
const ok = (body: unknown) => Response.json(body);
const api = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
function login(user = "u", ids = ["t"]) {
  api.mockResolvedValueOnce(ok({ user: { id: user, email: "private" } }));
  api.mockResolvedValueOnce(ok(ids.map(id => ({ id, title: id, inviteCode: "private", members: [{userId: user}] }))));
  return library(signal());
}

function parts(id = "t") {
  return [
    { meta: { title: id, currency: "EUR", notes: "private" }, days: [{
      date: "2026-03-20", dayNumber: 3, title: "Центр", city: "Рим",
      places: [{ name: "Площадь", address: "Центр", notes: "private", url: "private" }],
    }] },
    [{ tripId: id, name: "Отель", checkIn: "2026-03-20", checkOut: "2026-03-21", bookingRef: "private", phone: "private" }],
    [{ tripId: id, ru: "Спасибо", cn: "Grazie", audio: "private" }],
  ];
}

async function download(id = "t") {
  parts(id).forEach(part => api.mockResolvedValueOnce(ok(part)));
  const pack = await loadTrip(id, signal());
  storeCopy(id, pack);
  return pack;
}

describe("мобильная библиотека", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", memory());
    vi.stubGlobal("navigator", { onLine: true });
    vi.stubGlobal("fetch", api.mockReset());
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("передаёт в полный режим только разрешённую поездку и нужный день", async () => {
    await login("me", ["a","b"]);
    expect(ownerId()).toBe("me");
    localStorage.setItem("triptrek-current-trip","a");
    localStorage.setItem("triptrek-store",JSON.stringify({
      version: 0, state: { currentTripId:"a", selectedDay:1, mapCityFilter:"Berlin", activeTab:"budget" },
    }));
    expect(prepareFullTrip("other",1)).toBe(false);
    expect(localStorage.getItem("triptrek-current-trip")).toBe("a");
    expect(prepareFullTrip("b",3)).toBe(true);
    expect(localStorage.getItem("triptrek-current-trip")).toBe("b");
    const state = () => JSON.parse(localStorage.getItem("triptrek-store")!);
    expect(state()).toEqual({version:0,state:{
      activeTab:"itinerary", currentTripId:"b", selectedDay:3, currentUserId:"me",
      mapCityFilter:null, mapOnlyChill:false, mapOnlyUnvisited:false,
    }});
    expect(prepareFullTrip("a")).toBe(true);
    expect(state().state.selectedDay).toBeNull();
    localStorage.setItem("tt_offline_mobile_owner","other");
    expect(ownerId()).toBe("");
    expect(prepareFullTrip("b")).toBe(false);
  });

  it("при нехватке места восстанавливает прежний выбор и не разрешает переход", async () => {
    await login();
    localStorage.setItem("triptrek-current-trip","before");
    const set = localStorage.setItem;
    vi.spyOn(localStorage, "setItem").mockImplementation((key, value) => {
      if (key === "triptrek-store") throw new Error("quota");
      set(key, value);
    });
    expect(prepareFullTrip("t")).toBe(false);
    expect(localStorage.getItem("triptrek-current-trip")).toBe("before");
    vi.stubGlobal("localStorage",undefined);
    expect(prepareFullTrip("t")).toBe(false);
  });

  it("не выдаёт копии при неожиданном ответе, 401 и 403", async () => {
    await login();
    await download();
    for (const response of [ok({ user: {} }), new Response("{")]) {
      api.mockResolvedValueOnce(response);
      expect((await library(signal())).mode).toBe("error");
      expect(readCopy("t")).toBeNull();
    }
    api.mockResolvedValueOnce(ok({user:{id:"u"}})).mockResolvedValueOnce(ok([{id:"t",title:"t",members:[null]}]));
    expect((await library(signal())).mode).toBe("error");
    for (const status of [401,403]) {
      await login();
      await download();
      api.mockResolvedValueOnce(new Response(null,{status}));
      expect((await library(signal())).mode).toBe("guest");
      expect(ownerId()).toBe("");
      expect(localStorage.getItem("tt_offline_mobile_pack_t")).toBeNull();
    }
  });

  it("по истечении шести секунд открывает копии и игнорирует запоздалый ответ", async () => {
    vi.useFakeTimers();
    await login();
    const saved = await download();
    let finish!: (response: Response) => void;
    api.mockResolvedValueOnce(ok({user:{id:"u"}})).mockReturnValueOnce(new Promise(resolve => {finish = resolve;}));
    const pending = library(signal());
    await vi.advanceTimersByTimeAsync(6000);
    expect(await pending).toEqual({mode:"offline",trips:[{id:"t",title:"t",saved:saved.saved}]});
    finish(new Response(null,{status:401}));
    await vi.advanceTimersByTimeAsync(1);
    expect(readCopy("t")).toEqual(saved);
  });

  it("по внешней отмене не подменяет запрос снимками, без копий при ошибке остаётся ошибка", async () => {
    vi.useFakeTimers();
    api.mockResolvedValueOnce(new Response(null,{status:502}));
    expect((await library(signal())).mode).toBe("error");
    api.mockReturnValueOnce(new Promise(() => {}));
    const first = library(signal());
    await vi.advanceTimersByTimeAsync(6000);
    expect((await first).mode).toBe("error");
    await login();
    await download();
    const controller = new AbortController();
    api.mockReturnValueOnce(new Promise(() => {}));
    const pending = library(controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({name:"AbortError"});
  });

  it("отделяет загрузку от сохранения и оставляет только публичные для участника поля", async () => {
    expect(await login()).toEqual({ mode: "online", trips: [{ id: "t", title: "t", saved: null }] });
    parts().forEach(part => api.mockResolvedValueOnce(ok(part)));
    const pack = await loadTrip("t", signal());
    expect(readCopy("t")).toBeNull();
    expect(pack.canEdit).toBe(false);
    expect(pack.days[0].dayNumber).toBe(3);
    storeCopy("t", pack);
    expect(readCopy("t")).toEqual(pack);
    expect(JSON.stringify(localStorage)).not.toContain("private");
    expect(api.mock.calls.map(([url]) => url)).toEqual([
      "/api/auth/custom-session", "/api/trips", "/api/route?tripId=t", "/api/lodgings?tripId=t", "/api/phrases?tripId=t",
    ]);
    for (const [,init] of api.mock.calls) expect(init?.cache).toBe("no-store");
    removeCopy("t");
    expect(readCopy("t")).toBeNull();
    expect(() => storeCopy("t", pack)).toThrow();
  });

  it("не открывает несохранённые, повреждённые или чужие данные без сети", async () => {
    await login("u", ["t", "other"]);
    const pack = await download();
    localStorage.setItem("tt_offline_mobile_pack_x", "bad");
    localStorage.setItem("tt_offline_mobile_pack_y", JSON.stringify({ ...pack, userId: "x", tripId: "y" }));
    const expected = { mode: "offline", trips: [{ id: "t", title: "t", saved: pack.saved }] };
    api.mockRejectedValueOnce(new TypeError("fetch failed"));
    expect(await library(signal())).toEqual(expected);
    vi.stubGlobal("navigator", { onLine: false });
    expect(await library(signal())).toEqual(expected);
    expect(api).toHaveBeenCalledTimes(7);
    expect(readCopy("t")).toEqual(pack);
    await expect(loadTrip("other", signal())).rejects.toThrow();
  });

  it("сверяет сессии даже для общей поездки, чужие ключи веб-приложения не трогает", async () => {
    await login();
    const pack = await download();
    localStorage.setItem("tt_offline_pack_t", "web");
    await login("v");
    expect(() => storeCopy("t", pack)).toThrow();
    expect(readCopy("t")).toBeNull();
    expect(localStorage.getItem("tt_offline_mobile_pack_t")).toBeNull();
    await download();
    api.mockResolvedValueOnce(ok({user:null}));
    expect((await library(signal())).mode).toBe("guest");
    expect(localStorage.getItem("tt_offline_mobile_owner")).toBeNull();
    expect(localStorage.getItem("tt_offline_mobile_pack_t")).toBeNull();
    expect(localStorage.getItem("tt_offline_pack_t")).toBe("web");
  });

  it.each([401, 403, 404])("отказ %i удаляет снимок и отменяет запоздалое сохранение", async status => {
    await login();
    const previous = await download();
    api.mockResolvedValueOnce(ok(parts()[0])).mockResolvedValueOnce(new Response(null, {status})).mockResolvedValueOnce(ok([]));
    await expect(loadTrip("t", signal())).rejects.toThrow();
    expect(readCopy("t")).toBeNull();
    expect(localStorage.getItem("tt_offline_mobile_pack_t")).toBeNull();
    expect(() => storeCopy("t",previous)).toThrow();
  });

  it("временная ошибка не стирает данные, исключение из списка отбирает доступ", async () => {
    await login();
    const pack = await download();
    api.mockResolvedValueOnce(new Response(null,{status:503}));
    expect((await library(signal())).mode).toBe("offline");
    expect(readCopy("t")).toEqual(pack);
    api.mockResolvedValueOnce(ok({user:{id:"u"}})).mockResolvedValueOnce(new Response(null,{status:500}));
    expect((await library(signal())).mode).toBe("offline");
    expect(readCopy("t")).toEqual(pack);
    expect((await login()).trips[0].saved).toBe(pack.saved);
    await login("u", []);
    expect(localStorage.getItem("tt_offline_mobile_pack_t")).toBeNull();
    await expect(loadTrip("t",signal())).rejects.toThrow();
  });

  it("не применяет старый ответ о выходе и старую поездку после смены аккаунта", async () => {
    let finish!: (response: Response) => void;
    api.mockReturnValueOnce(new Promise(resolve => {finish = resolve;}));
    const previous = library(signal());
    await login();
    finish(ok({user:null}));
    await expect(previous).rejects.toMatchObject({name:"AbortError"});
    api.mockReturnValueOnce(new Promise(resolve => {finish = resolve;})).mockResolvedValueOnce(ok([])).mockResolvedValueOnce(ok([]));
    const late = loadTrip("t",signal());
    await login("v");
    const fresh = await download();
    finish(new Response(null,{status:401}));
    await expect(late).rejects.toMatchObject({name:"AbortError"});
    expect(readCopy("t")).toEqual(fresh);
  });

  it("выход в соседнем окне отменяет запоздалый ответ о входе", async () => {
    await login();
    let finish!: (response: Response) => void;
    api.mockReturnValueOnce(new Promise(resolve => {finish = resolve;}));
    const pending = library(signal());
    localStorage.removeItem("tt_offline_mobile_owner");
    finish(ok({ user: { id: "u" } }));
    await expect(pending).rejects.toMatchObject({name:"AbortError"});
    expect(localStorage.getItem("tt_offline_mobile_owner")).toBeNull();
  });

  it("при сбое списка после смены аккаунта прежние копии не выдаются", async () => {
    await login();
    await download();
    api.mockResolvedValueOnce(ok({user:{id:"new"}})).mockRejectedValueOnce(new TypeError("fetch failed"));
    expect(await library(signal())).toEqual({mode:"offline",trips:[]});
    expect(localStorage.getItem("tt_offline_mobile_pack_t")).toBeNull();
  });

  it("начинает оба запроса сразу, прекращает ждать при отказе второго", async () => {
    await login();
    await download();
    api.mockClear().mockReturnValueOnce(new Promise(() => {})).mockResolvedValueOnce(new Response(null,{status:403}));
    const pending = library(signal());
    expect(api.mock.calls.map(([url]) => url)).toEqual(["/api/auth/custom-session", "/api/trips"]);
    expect((await pending).mode).toBe("guest");
    expect(api.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(localStorage.getItem("tt_offline_mobile_pack_t")).toBeNull();
  });

  it("учитывает исключение из списка при временной недоступности сессии", async () => {
    await login();
    await download();
    api.mockResolvedValueOnce(new Response(null,{status:503})).mockResolvedValueOnce(ok([]));
    const result = await library(signal());
    expect(result.confirmed?.has("t")).toBe(false);
    expect(localStorage.getItem("tt_offline_mobile_pack_t")).toBeNull();
    expect(readCopy("t")).toBeNull();
  });

  it("возвращает актуальную отметку о копии без сети, отбрасывает список при смене аккаунта", async () => {
    vi.useFakeTimers();
    const list = await login();
    const saved = await download();
    expect(returnList(list,"t","u")?.trips[0].saved).toEqual(saved.saved);
    removeCopy("t");
    expect(returnList(list,"t","u")?.trips[0].saved).toBeNull();
    expect(api).toHaveBeenCalledTimes(5);
    await vi.advanceTimersByTimeAsync(60_001);
    expect(returnList(list,"t","u")).toBeUndefined();
    await login("other");
    expect(returnList(list,"t","u")).toBeUndefined();
  });

  it("не возвращает старые копии при смене пользователя, даже если список завис", async () => {
    vi.useFakeTimers();
    await login();
    await download();
    api.mockResolvedValueOnce(ok({user:{id:"new"}})).mockReturnValueOnce(new Promise(() => {}));
    const pending = library(signal());
    await vi.advanceTimersByTimeAsync(1);
    expect(ownerId()).toBe("new");
    expect(localStorage.getItem("tt_offline_mobile_pack_t")).toBeNull();
    await vi.advanceTimersByTimeAsync(6000);
    expect((await pending).trips).toEqual([]);
  });

  it("отличает временный сбой от параллельного отзыва доступа", async () => {
    await login();
    const saved = await download();
    const failure = () => api.mockResolvedValueOnce(new Response(null,{status:503}))
      .mockRejectedValueOnce(new TypeError("fetch failed"));
    failure().mockResolvedValueOnce(ok([]));
    await expect(loadTrip("t",signal())).rejects.toBeInstanceOf(TemporaryTripError);
    expect(readCopy("t")).toEqual(saved);
    failure().mockResolvedValueOnce(new Response(null,{status:403}));
    await expect(loadTrip("t",signal())).rejects.not.toBeInstanceOf(TemporaryTripError);
    expect(readCopy("t")).toBeNull();
  });
});
