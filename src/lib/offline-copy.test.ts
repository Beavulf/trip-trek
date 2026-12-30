import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cancelRejectedExpense, pendingExpenseCount, pendingExpenses, queueExpense, uploadExpenses } from "./budget/offline-expenses";
import { otherSavedTrips, parseTravelPack, saveTravelPack, travelPackSource } from "./travel-pack";
import { clearOfflineData, forgetOfflineTrip, fetchSession, fetchWithOfflineCopy, readOfflineCopy, readOfflineUser, reviewTripCopies, saveOfflineCopy, saveOfflineUser, syncTicketTrips, ticketChangeKey, ticketGrant, walkDistanceKey } from "./offline-copy";
import { draftKey, readDraft, writeDraft } from "./form-draft";
import type { DayWalk } from "./offline-walk";

vi.mock("./offline-streets", () => ({
  renderOfflineStreets: async () => "data:image/webp;base64,UkZNQg==",
}));

function fakeStorage(): Storage {
  const m = new Map<string, string>();
  const base = {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
    key: (i: number) => [...m.keys()][i] ?? null,
    get length() {
      return m.size;
    },
  };
  // Object.keys(localStorage) в браузере перечисляет ключи: повторяем это
  return new Proxy(base, {
    ownKeys: () => [...m.keys()],
    getOwnPropertyDescriptor: (_t, k) => (m.has(String(k)) ? { enumerable: true, configurable: true, value: m.get(String(k)) } : undefined),
  }) as unknown as Storage;
}

const json = (body: unknown) => new Response(JSON.stringify(body));
const parse = (r: Response) => r.json() as Promise<string[]>;

describe("копия на устройстве", () => {
  beforeEach(() => vi.stubGlobal("localStorage", fakeStorage()));
  afterEach(() => vi.unstubAllGlobals());

  const spend = {
    tripId: "t1", paidById: "me", category: "other", description: "Поезд",
    originalAmount: 20, originalCurrency: "EUR",
  };

  it("очищает только выбранный километраж и отзывает доступ без зависимости от билетов", async () => {
    saveOfflineUser({ id: "me" });
    const first = walkDistanceKey("me", "t1");
    const second = walkDistanceKey("me", "t2");
    const foreign = walkDistanceKey("other", "t1");
    for (const key of [first, second, foreign]) localStorage.setItem(key, '{"day":100}');
    const review = reviewTripCopies("me", "t1");
    expect(review.labels).toEqual(["Личный километраж"]);
    localStorage.setItem(first, '{"day":112}');
    await expect(review.clear()).rejects.toThrow("изменились");
    await reviewTripCopies("me", "t1").clear();
    expect(localStorage.getItem(first)).toBeNull();
    expect(localStorage.getItem(second)).not.toBeNull();
    expect(localStorage.getItem(foreign)).not.toBeNull();
    localStorage.setItem(first, '{"day":150}');
    syncTicketTrips("me", [{ id: "t2", members: [{ userId: "me" }] }]);
    expect(localStorage.getItem(first)).toBeNull();
    expect(localStorage.getItem(second)).not.toBeNull();
    forgetOfflineTrip("t2");
    expect(localStorage.getItem(second)).toBeNull();
    localStorage.setItem(first, '{"day":200}');
    await fetchSession(async () => json({ user: { id: "new" } }));
    expect(localStorage.getItem(first)).toBeNull();
  });

  it("очистка выбранной поездки сохраняет билеты без согласия на их удаление, черновики и очередь", async () => {
    saveOfflineUser({ id: "me" });
    syncTicketTrips("me", ["t1","t2"].map(id => ({ id, members: [{userId: "me"}] })));
    const grant = ticketGrant("me", "t1");
    const draft = draftKey("journal", "t1", "me");
    writeDraft(draft, {text: "черновик"});
    expect(queueExpense(spend)).toBe(true);
    saveOfflineCopy("info", "t2", ["другая поездка"]);
    saveOfflineCopy("info", "t1", ["адрес"]);
    saveOfflineCopy("checklist", "t1", ["виза"]);
    const value = JSON.stringify({userId:"me", tripId:"t1"});
    localStorage.setItem("tt_offline_mobile_owner", "me");
    localStorage.setItem("tt_offline_mobile_pack_t1", value);
    localStorage.setItem("tt_offline_pack_t1", value);
    localStorage.setItem("tt_offline_seen_t1", "[]");
    const review = reviewTripCopies("me","t1");
    expect(review.labels).toHaveLength(5);
    await review.clear();
    expect(reviewTripCopies("me", "t1").labels).toEqual([]);
    expect(readOfflineCopy("info","t2")).toEqual(["другая поездка"]);
    expect(readDraft(draft)).toEqual({text:"черновик"});
    expect(pendingExpenses("me", "t1")).toHaveLength(1);
    expect(ticketGrant("me","t1")).toBe(grant);
  });

  it("отдельное подтверждение билетов сбрасывает допуск одной поездки, изменение списка требует нового согласия", async () => {
    saveOfflineUser({ id: "me" });
    syncTicketTrips("me", ["t1","t2"].map(id => ({ id, members: [{userId: "me"}] })));
    const old = reviewTripCopies("me", "t1");
    const second = ticketGrant("me","t2");
    localStorage.setItem(ticketChangeKey("me","t1"), "new");
    const purge = vi.fn(async () => {});
    await expect(old.clear(purge)).rejects.toThrow("изменились");
    expect(purge).not.toHaveBeenCalled();
    expect(ticketGrant("me","t1")).toBe(old.grant);
    await reviewTripCopies("me", "t1").clear(purge);
    expect(purge).toHaveBeenCalledOnce();
    expect(ticketGrant("me","t1")).toBeTruthy();
    expect(ticketGrant("me","t1")).not.toBe(old.grant);
    expect(ticketGrant("me","t2")).toBe(second);
  });

  it("не очищает чужой план и отменяет устаревшее подтверждение после изменения данных, аккаунта или членства", async () => {
    saveOfflineUser({ id: "me" });
    syncTicketTrips("me", [{id: "t1", members: [{userId: "me"}]}]);
    localStorage.setItem("tt_offline_pack_t1", JSON.stringify({userId:"other",tripId:"t1"}));
    saveOfflineCopy("info", "t1", ["старый адрес"]);
    const old = reviewTripCopies("me", "t1");
    expect(old.labels).toEqual(["Справка"]);
    saveOfflineCopy("info", "t1", ["новый адрес"]);
    await expect(old.clear()).rejects.toThrow("изменились");
    const beforeRevoke = reviewTripCopies("me", "t1");
    syncTicketTrips("me", []);
    await expect(beforeRevoke.clear()).rejects.toThrow("изменились");
    const own = reviewTripCopies("me","t1");
    saveOfflineUser({id:"other"});
    expect(() => reviewTripCopies("me","t1")).toThrow("аккаунт");
    await expect(own.clear()).rejects.toThrow("изменились");
    expect(readOfflineCopy("info","t1")).toEqual(["новый адрес"]);
    expect(localStorage.getItem("tt_offline_pack_t1")).not.toBeNull();
  });

  it("ответ справки, начатый до очистки, не воссоздаёт копию", async () => {
    saveOfflineUser({ id: "me" });
    saveOfflineCopy("info", "t1", ["адрес"]);
    const pending = fetchWithOfflineCopy("info","t1",async () => json(["новее"]),parse);
    await reviewTripCopies("me","t1").clear();
    await pending;
    expect(readOfflineCopy("info","t1")).toBeNull();
  });

  it("перед выходом считает записи всех поездок текущего аккаунта, включая отклонённые", () => {
    saveOfflineUser({ id: "me2" });
    expect(queueExpense({ ...spend, paidById: "me2" })).toBe(true);
    saveOfflineUser({ id: "me" });
    expect(queueExpense(spend)).toBe(true);
    expect(queueExpense({ ...spend, tripId: "t2" })).toBe(true);
    const key = Object.keys(localStorage).find(k => k.startsWith('tt_offline_expenses_["me","t1"]'))!;
    localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key)!), issue: "day" }));
    expect(pendingExpenseCount("me")).toBe(2);
    expect(pendingExpenseCount("me2")).toBe(0);
    forgetOfflineTrip("t2");
    expect(pendingExpenseCount("me")).toBe(1);
    clearOfflineData();
    expect(pendingExpenseCount("me")).toBe(0);
  });

  it("отзыв доступа удаляет сравнение только нужной поездки", () => {
    localStorage.setItem("tt_offline_seen_t1", "one");
    localStorage.setItem("tt_offline_seen_t2", "two");
    forgetOfflineTrip("t1");
    expect(localStorage.getItem("tt_offline_seen_t1")).toBeNull();
    expect(localStorage.getItem("tt_offline_seen_t2")).toBe("two");
    clearOfflineData();
    expect(localStorage.getItem("tt_offline_seen_t2")).toBeNull();
  });

  it("отзыв в полном режиме удаляет и копию той же поездки в мобильном клиенте", () => {
    localStorage.setItem("tt_offline_mobile_pack_t1", "one");
    localStorage.setItem("tt_offline_mobile_pack_t2", "two");
    forgetOfflineTrip("t1");
    expect(localStorage.getItem("tt_offline_mobile_pack_t1")).toBeNull();
    expect(localStorage.getItem("tt_offline_mobile_pack_t2")).toBe("two");
    clearOfflineData();
    expect(localStorage.getItem("tt_offline_mobile_pack_t2")).toBeNull();
  });

  it("трату видит только плательщик в своей поездке, выход и отзыв очищают очередь", () => {
    saveOfflineUser({ id: "me" });
    expect(queueExpense({ ...spend, paidById: "other" })).toBe(false);
    expect(queueExpense({ ...spend, category: "settlement" })).toBe(false);
    expect(queueExpense(spend)).toBe(true);
    expect(queueExpense({ ...spend, tripId: "t2" })).toBe(true);
    expect(pendingExpenses("me", "t1")).toHaveLength(1);
    expect(pendingExpenses("other", "t1")).toHaveLength(0);
    forgetOfflineTrip("t1");
    expect(pendingExpenses("me", "t1")).toHaveLength(0);
    expect(pendingExpenses("me", "t2")).toHaveLength(1);
    clearOfflineData();
    saveOfflineUser({ id: "me" });
    expect(pendingExpenses("me", "t2")).toHaveLength(0);
  });

  it("при сбое повторы идут с тем же идентификатором и курсом", async () => {
    saveOfflineUser({ id: "me" });
    expect(queueExpense(spend)).toBe(true);
    const requests: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      if (url === "/api/currency") return json({ rates: { EUR: requests.length ? 1 : 2 } });
      requests.push(String(init.body));
      if (requests.length === 1) throw new Error("offline");
      return json({ id: "saved", ...spend });
    });
    expect(await uploadExpenses("me", "t1")).toBe(0);
    expect(pendingExpenses("me", "t1")).toHaveLength(1);
    await Promise.all([uploadExpenses("me", "t1"), uploadExpenses("me", "t1")]);
    expect(requests).toHaveLength(2);
    expect(requests[0]).toBe(requests[1]);
    expect(JSON.parse(requests[1]).amount).toBe(10);
    expect(pendingExpenses("me", "t1")).toHaveLength(0);
  });

  it("отказ курсов не задерживает платежи в USD или с уже известной суммой", async () => {
    saveOfflineUser({ id: "me" });
    for (const data of [spend, { ...spend, originalCurrency: "CNY" }, { ...spend, originalCurrency: "USD" }, { ...spend, amount: 25 }]) {
      expect(queueExpense(data)).toBe(true);
    }
    const call = vi.fn(async (url: string) => {
      if (url === "/api/currency") throw new Error("Сбой курсов");
      return json({ id: "saved", ...spend });
    });
    vi.stubGlobal("fetch", call);
    expect(await uploadExpenses("me", "t1")).toBe(2);
    expect(call.mock.calls.filter(([url]) => url === "/api/currency")).toHaveLength(1);
    const left = pendingExpenses("me", "t1");
    expect(left.map(e => e.issue)).toEqual(["rate","rate"]);
    expect(cancelRejectedExpense("me","t1",left[0].offlineId)).toBe(false);
  });

  it("не отправляет ноль и слишком большие суммы, можно убрать только один ошибочный элемент", async () => {
    saveOfflineUser({ id: "me" });
    expect(queueExpense({ ...spend, amount: 1_000_001 })).toBe(false);
    expect(queueExpense({ ...spend, originalAmount: 0.01, originalCurrency: "CNY" })).toBe(true);
    expect(queueExpense({ ...spend, originalAmount: 1_000_000 })).toBe(true);
    const call = vi.fn(async () => json({rates:{EUR:0.9,CNY:6.7}}));
    vi.stubGlobal("fetch", call);
    expect(await uploadExpenses("me", "t1")).toBe(0);
    expect(await uploadExpenses("me", "t1")).toBe(0);
    expect(call).toHaveBeenCalledTimes(1);
    const left = pendingExpenses("me", "t1");
    expect(left.map(e => e.issue)).toEqual(["amount","amount"]);
    expect(cancelRejectedExpense("someone","t1",left[0].offlineId)).toBe(false);
    expect(cancelRejectedExpense("me","t1",left[0].offlineId)).toBe(true);
    expect(pendingExpenses("me","t1")).toEqual([left[1]]);
  });

  it.each(["members", "day"])("отказ сервера %s не отправляется повторно", async issue => {
    saveOfflineUser({ id: "me" });
    expect(queueExpense({ ...spend, amount: 25 })).toBe(true);
    const call = vi.fn(async () => Response.json({offlineIssue:issue},{status:400}));
    vi.stubGlobal("fetch",call);
    await uploadExpenses("me", "t1");
    await uploadExpenses("me", "t1");
    expect(call).toHaveBeenCalledTimes(1);
    const row = pendingExpenses("me","t1")[0];
    expect(row.issue).toBe(issue);
    expect(cancelRejectedExpense("me","t1",row.offlineId)).toBe(true);
  });

  it.each([400,401,403,409,503])("не предлагает отменить запись с непроверенным статусом %i", async status => {
    saveOfflineUser({ id: "me" });
    expect(queueExpense({ ...spend, amount: 25 })).toBe(true);
    vi.stubGlobal("fetch",async () => Response.json({error:"error"},{status}));
    await uploadExpenses("me", "t1");
    const row = pendingExpenses("me","t1")[0];
    expect(row.issue).toBe(status === 409 ? "conflict" : "pending");
    expect(cancelRejectedExpense("me","t1",row.offlineId)).toBe(false);
  });

  it("во время получения курса другая вкладка успела зафиксировать сумму", async () => {
    saveOfflineUser({ id: "me" });
    expect(queueExpense(spend)).toBe(true);
    const lock = vi.fn((_key: string, run: () => Promise<number>) => run());
    vi.stubGlobal("navigator", { locks: { request: lock } });
    const body: number[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      if (url === "/api/currency") {
        const key = Object.keys(localStorage).find(k => k.startsWith("tt_offline_expenses_"))!;
        const row = JSON.parse(localStorage.getItem(key)!);
        localStorage.setItem(key, JSON.stringify({ ...row, amount: 20.25 }));
        return json({rates: { EUR: 0.9 }});
      }
      body.push(JSON.parse(String(init.body)).amount);
      return json({ id: "ok", ...spend });
    });
    await Promise.all([uploadExpenses("me", "t1"), uploadExpenses("me", "t1")]);
    expect(lock).toHaveBeenCalledTimes(1);
    expect(body).toEqual([20.25]);
  });

  it("отзыв во время запроса не возвращает отвергнутую запись в хранилище", async () => {
    saveOfflineUser({ id: "me" });
    expect(queueExpense({ ...spend, amount: 25 })).toBe(true);
    vi.stubGlobal("fetch",async () => {
      forgetOfflineTrip("t1");
      return Response.json({offlineIssue:"day"},{status:400});
    });
    await uploadExpenses("me", "t1");
    expect(pendingExpenses("me","t1")).toHaveLength(0);
  });

  it("свежий ответ сохраняется и читается без сети", async () => {
    await expect(fetchWithOfflineCopy("info", "t1", async () => json(["110"]), parse)).resolves.toEqual(["110"]);
    const load = async () => Promise.reject(new TypeError("Failed to fetch"));
    await expect(fetchWithOfflineCopy("info", "t1", load, parse)).resolves.toEqual(["110"]);
  });

  it("у каждой поездки своя копия", () => {
    saveOfflineCopy("info", "t1", ["a"]);
    expect(readOfflineCopy("info", "t2")).toBeNull();
    expect(readOfflineCopy("checklist", "t1")).toBeNull();
  });

  it("сетевой сбой без копии остаётся ошибкой", async () => {
    await expect(fetchWithOfflineCopy("info", "t1", () => Promise.reject(new Error("сеть")), parse)).rejects.toThrow("сеть");
  });

  it.each([401, 403, 404])("после %i не оставляет копий закрытой поездки", async (status) => {
    saveOfflineCopy("info", "t1", ["старое"]);
    saveOfflineCopy("checklist", "t1", ["список"]);
    saveOfflineCopy("info", "t2", ["другое"]);
    await expect(fetchWithOfflineCopy("info", "t1", async () => new Response("{}", { status }), parse))
      .rejects.toMatchObject({ status });
    expect(readOfflineCopy("info", "t1")).toBeNull();
    expect(readOfflineCopy("checklist", "t1")).toBeNull();
    expect(readOfflineCopy("info", "t2")).toEqual(["другое"]);
  });

  it("при временной ошибке сохраняет копию, не выдавая её за свежую", async () => {
    saveOfflineCopy("info", "t1", ["старое"]);
    await expect(fetchWithOfflineCopy("info", "t1", async () => new Response("{}", {status: 503}), parse)).rejects.toThrow();
    expect(readOfflineCopy("info", "t1")).toEqual(["старое"]);
  });

  it("при сбое сети использует копию, а без копии предлагает повтор", async () => {
    const offline = () => Promise.reject(new Error("нет сети"));
    await expect(fetchSession(offline)).rejects.toThrow("нет сети");
    await fetchSession(async () => json({ user: { id: "one" } }));
    await expect(fetchSession(offline)).resolves.toEqual({ user: { id: "one" } });
  });

  it.each([() => new Response(null, { status: 503 }), () => json({}), () => new Response("<html>")])(
    "не принимает сбой сервера за вход или выход и сохраняет справку",
    async (response) => {
      saveOfflineUser({ id: "one" });
      saveOfflineCopy("info", "a", ["112"]);
      await expect(fetchSession(async () => response())).rejects.toThrow();
      expect(readOfflineUser()).toEqual({ id: "one" });
      expect(readOfflineCopy("info", "a")).toEqual(["112"]);
    },
  );

  it("при смене аккаунта и подтверждённом выходе очищает прежние данные", async () => {
    saveOfflineUser({ id: "one" });
    saveOfflineCopy("info", "a", ["112"]);
    await fetchSession(async () => json({ user: { id: "two" } }));
    expect(readOfflineCopy("info", "a")).toBeNull();
    expect(readOfflineUser()).toEqual({ id: "two" });
    await fetchSession(async () => json({ user: null }));
    expect(readOfflineUser()).toBeNull();
  });

  it("выход стирает всё своё и не трогает чужие ключи", () => {
    localStorage.setItem("triptrek-current-trip", "t1");
    saveOfflineCopy("info", "t1", ["a"]);
    saveOfflineUser({ id: "u1" });
    clearOfflineData();
    expect(readOfflineCopy("info", "t1")).toBeNull();
    expect(readOfflineUser()).toBeNull();
    expect(localStorage.getItem("triptrek-current-trip")).toBe("t1");
  });

  describe("копия маршрута в дорогу", () => {
    const load = () => saveTravelPack("t1", "u1", new AbortController().signal);
    const raw = () => travelPackSource("t1", "u1");
    const place = { name: "Башня", address: "Набережная 12", timeOfDay: "evening", notes: "скрыто" };
    const responses = [
      { meta: { title: "Тур", currency: "EUR" }, days: [{ dayNumber: 4, date: "2026-04-04", city: "Рим", title: "План", places: [place, { ...place, name: "Замок", timeOfDay: "morning" }] }] },
      [{ name: "Отель", checkIn: "2026-04-04", checkOut: "2026-04-05", address: "Мира 3", bookingRef: "скрыто", phone: "скрыто" }],
      [{ ru: "Спасибо", cn: "Grazie", audio: "скрыто" }],
    ];
    const mock = (...rows: unknown[]) => vi.stubGlobal("fetch", vi.fn(async () => {
      const row = rows.shift();
      return row instanceof Response ? row : json(row);
    }));
    beforeEach(() => {
      saveOfflineUser({ id: "u1" });
      mock(...responses);
    });

    it("собирает все разделы, оставляет адреса, убирает бронь, заметки и контакты", async () => {
      await load();
      expect(raw()).not.toContain("скрыто");
      const pack = parseTravelPack(raw(), "t1", "u1");
      expect(pack?.days[0].dayNumber).toBe(4);
      expect(pack?.days[0].places.map(p => p.name)).toEqual(["Замок", "Башня"]);
      expect(pack?.currency).toBe("EUR");
      expect(pack?.canEdit).toBe(false);
      expect(pack?.stays[0].address).toBe("Мира 3");
      expect(pack?.phrases[0].cn).toBe("Grazie");
      expect(parseTravelPack(raw(), "t2", "u1")).toBeNull();
      expect(parseTravelPack(raw(), "t1", "u2")).toBeNull();
      expect(parseTravelPack("{", "t1", "u1")).toBeNull();
    });

    it("без путей сохраняет прежний формат веб- и мобильной копии", async () => {
      await load();
      expect(JSON.parse(raw()!)).not.toHaveProperty("walks");
      const pack = parseTravelPack(raw(), "t1", "u1");
      expect(pack).not.toBeNull();
      expect(pack).not.toHaveProperty("walks");
      const empty = JSON.stringify({ ...JSON.parse(raw()!), walks: [] });
      expect(parseTravelPack(empty, "t1", "u1")).toEqual(pack);
    });

    it("убирает копию после полного подтверждённого списка без этой поездки", async () => {
      await load();
      syncTicketTrips("u2", []);
      syncTicketTrips("u1", [{ id: "another", members: [] }]);
      expect(raw()).toBeTruthy();
      syncTicketTrips("u1", []);
      expect(raw()).toBeNull();
    });

    it("при ручной очистке в другом окне устаревший запрос не вернёт копию", async () => {
      await load();
      mock(...responses);
      const request = load();
      localStorage.removeItem("tt_offline_pack_t1");
      await expect(request).rejects.toThrow("другой вкладке");
      expect(raw()).toBeNull();
    });

    it("путь сохраняется с тем же планом, переживает его обновление и очищается вместе с ним", async () => {
      const points = [{lat: 48, lng: 11}, {lat: 48.01, lng: 11}];
      const data = { meta: { title: "Тур", currency: "EUR" }, days: [{
        dayNumber: 3, date: "2026-04-04", city: "Мюнхен", title: "", places: points.map((p, i) => ({...p, name: "Пункт " + i}))
      }] };
      const walk: DayWalk = { dayNumber: 3, points, route: {
        path: points, legs: [{meters: 1500, seconds: 1200, startIndex: 0, endIndex: 1}],
        steps: [], source: "Valhalla", meters: 1500, seconds: 1200,
      }};
      mock(data, [], []);
      const saved = await saveTravelPack("t1", "u1", new AbortController().signal, true, walk);
      expect(saved?.image).toContain("data:image/webp");
      mock(data, [], []);
      await load();
      const pack = parseTravelPack(raw(), "t1", "u1");
      expect(pack?.walks).toEqual([saved]);
      mock(...responses);
      await expect(saveTravelPack("t1", "u1", new AbortController().signal, true, walk)).rejects.toThrow("План дня изменился");
      expect(parseTravelPack(raw(), "t1", "u1")?.walks).toEqual([saved]);
      await reviewTripCopies("u1", "t1").clear();
      expect(raw()).toBeNull();
    });

    it("показывает другие поездки владельца по свежести, даже если у активной нет копии", async () => {
      await load();
      const source = JSON.parse(raw()!);
      const earlier = { tripId: "t2", title: "Вена", saved: "2026-03-01T10:00:00Z" };
      const later = { tripId: "t3", title: "Берлин", saved: "2026-03-02T10:00:00Z" };
      for (const entry of [earlier, later]) {
        localStorage.setItem("tt_offline_pack_" + entry.tripId, JSON.stringify({ ...source, ...entry }));
      }
      expect(otherSavedTrips("u1", "t1")).toEqual([later, earlier]);
      forgetOfflineTrip("t1");
      expect(otherSavedTrips("u1", "t1")).toEqual([later, earlier]);
      forgetOfflineTrip("t3");
      expect(otherSavedTrips("u1", "t1")).toEqual([earlier]);
      clearOfflineData();
      expect(otherSavedTrips("u1", "t1")).toEqual([]);
    });

    it("прячет чужие, переименованные и повреждённые копии, включая их заголовки", async () => {
      await load();
      const source = JSON.parse(raw()!);
      localStorage.setItem("tt_offline_pack_x", raw()!);
      localStorage.setItem("tt_offline_pack_y", JSON.stringify({ ...source, tripId: "y", userId: "u2" }));
      localStorage.setItem("tt_offline_pack_z", JSON.stringify({ ...source, tripId: "z", days: null }));
      expect(otherSavedTrips("u1", "t1")).toEqual([]);
      expect(otherSavedTrips("u2", "t1")).toEqual([]);
      saveOfflineUser({ id: "u2" });
      expect(otherSavedTrips("u1", "x")).toEqual([]);
      vi.stubGlobal("localStorage", undefined);
      expect(otherSavedTrips("u2", "x")).toEqual([]);
    });

    it("сбой одного запроса, неверный ответ или нехватка памяти оставляют последнюю полную копию", async () => {
      await load();
      const saved = raw();
      for (const failed of [new Response("", {status: 503}), {}, [{ name: "Отель", checkIn: "сбой" }]]) {
        mock(responses[0], failed, responses[2]);
        await expect(load()).rejects.toThrow();
        expect(raw()).toEqual(saved);
      }
      mock(...responses);
      vi.spyOn(localStorage, "setItem").mockImplementation(() => { throw new Error("quota"); });
      await expect(load()).rejects.toThrow("свободное место");
      expect(raw()).toEqual(saved);
    });

    it.each([401,403,404])("отзыв доступа %i убирает сохранённую поездку и расходы из очереди", async status => {
      await load();
      const key = 'tt_offline_expenses_["u1","t1"]:item-1';
      localStorage.setItem(key, "[]");
      mock(responses[0], responses[1], new Response(null, {status}));
      await expect(load()).rejects.toThrow();
      expect(raw()).toBeNull();
      expect(localStorage.getItem(key)).toBeNull();
    });

    it("старый ответ после исключения, выхода и смены аккаунта не восстанавливает копию", async () => {
      for (const reset of [() => forgetOfflineTrip("t1"), clearOfflineData, () => saveOfflineUser({id:"u2"})]) {
        saveOfflineUser({ id: "u1" });
        mock(...responses);
        const pending = load();
        reset();
        await expect(pending).rejects.toThrow();
        expect(raw()).toBeNull();
      }
    });
  });

  it("битая запись не роняет приложение", () => {
    localStorage.setItem("tt_offline_user", "{не json");
    expect(readOfflineUser()).toBeNull();
  });
});
