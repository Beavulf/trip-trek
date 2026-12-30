import { parseTravelPack, projectTravelPack, type TravelPack } from "../../src/lib/travel-pack";

export type { TravelPack };
type Entry = { id: string; title: string; saved: string | null };
type Library = {
  mode: "online" | "guest" | "offline" | "error"; trips: Entry[];
  temporary?: boolean; confirmed?: Set<string>;
};

const prefix = "tt_offline_mobile_";
const ownerKey = prefix + "owner";
const copies = prefix + "pack_";
const denied = "Поездка недоступна. Обновите список поездок.";
const storageError = "Проверьте свободное место и доступ к хранилищу.";

// У каждого разрешения срок жизни до следующего открытия библиотеки.
// Поздний ответ или старая кнопка сохранения не могут записать чужой снимок.
let revision = 0;
let listCheckedAt = 0;
let owner = "";
let persisted = false;
const grants = new Map<string, object>();
const sources = new WeakMap<TravelPack, object>();

function storedOwner() {
  try { return localStorage.getItem(ownerKey) ?? ""; } catch { return ""; }
}

function keys() {
  try { return Object.keys(localStorage).filter(key => key.startsWith(copies)); }
  catch { return []; }
}

function clear() {
  grants.clear();
  owner = "";
  persisted = false;
  try {
    localStorage.removeItem(ownerKey);
    for (const key of keys()) localStorage.removeItem(key);
  } catch { /* Хранилище недоступно, разрешения в памяти уже отозваны. */ }
}

function grant(id: string) {
  if (!owner || (persisted && storedOwner() !== owner)) return;
  return grants.get(id);
}

export function ownerId(): string {
  return persisted && storedOwner() !== owner ? "" : owner;
}

// Полный режим сначала читает Zustand, а при холодном запуске ещё и старый ключ.
// Нельзя увести человека в другую поездку с фильтрами и днём из прошлой сессии.
export function prepareFullTrip(id: string, dayNumber?: number): boolean {
  if (!id || id === "default-trip" || !grant(id)) return false;
  const legacy = "triptrek-current-trip";
  const key = "triptrek-store";
  const next = JSON.stringify({
    version: 0,
    state: {
      activeTab: "itinerary", currentTripId: id, currentUserId: owner,
      selectedDay: dayNumber && Number.isSafeInteger(dayNumber) && dayNumber > 0 ? dayNumber : null,
      mapCityFilter: null, mapOnlyChill: false, mapOnlyUnvisited: false,
    },
  });
  try {
    const previous = localStorage.getItem(legacy);
    localStorage.setItem(legacy, id);
    if (localStorage.getItem(legacy) !== id) return false;
    try {
      localStorage.setItem(key, next);
      if (localStorage.getItem(key) === next) return true;
    } catch { /* setItem при нехватке места оставляет прежнее значение. */ }
    if (previous === null) localStorage.removeItem(legacy);
    else localStorage.setItem(legacy, previous);
  } catch { /* При недоступном хранилище оставляем открытым встроенный режим. */ }
  return false;
}

function stored(id: string) {
  if (!id || !owner || !persisted || storedOwner() !== owner) return null;
  try {
    const pack = parseTravelPack(localStorage.getItem(copies + id), id, owner);
    return pack && { ...pack, canEdit: false };
  } catch { return null; }
}

export function readCopy(id: string): TravelPack | null {
  return grant(id) ? stored(id) : null;
}

// Вернуться к списку можно без нового запроса, пока подтверждение права на
// каждую строку ещё действует. Выйти из аккаунта могли и в другом окне.
export function returnList(previous: Library, current: string, user: string): Library | undefined {
  if (previous.mode === "online" && Date.now() - listCheckedAt > 60_000) return;
  if (!user || ownerId() !== user || !grant(current) || previous.trips.some(row => !grant(row.id))) return;
  const saved = readCopy(current)?.saved ?? null;
  const trips = previous.trips.flatMap(row => {
    if (row.id !== current) return [row];
    if (!saved && previous.mode === "offline") return [];
    return [{ ...row, saved }];
  });
  return { ...previous, trips };
}

export function removeCopy(id: string): void {
  if (!grant(id)) return;
  grants.set(id, {});
  if (!persisted) return;
  try { localStorage.removeItem(copies + id); }
  catch { throw new Error(storageError); }
}

export function storeCopy(id: string, pack: TravelPack): void {
  const token = grant(id);
  if (!token || sources.get(pack) !== token) throw new Error(denied);
  if (!persisted) throw new Error(storageError);
  const clean = {
    userId: owner, tripId: id, title: pack.title, currency: pack.currency,
    saved: pack.saved, canEdit: false, ...projectTravelPack(pack.days, pack.stays, pack.phrases),
  };
  try { localStorage.setItem(copies + id, JSON.stringify(clean)); }
  catch { throw new Error(storageError); }
}

function offline(): Library {
  const trips: Entry[] = [];
  if (persisted && storedOwner() === owner) {
    for (const key of keys()) {
      const id = key.slice(copies.length);
      const pack = stored(id);
      if (!pack) continue;
      trips.push({ id, title: pack.title, saved: pack.saved });
      grants.set(id, {});
    }
  }
  trips.sort((a,b) => (b.saved ?? "").localeCompare(a.saved ?? ""));
  return { mode: "offline", trips };
}

function check(request: number, signal: AbortSignal) {
  // Соседнее окно могло уже очистить хранилище при выходе или записать
  // данные нового пользователя. Старый ответ не вправе их заменить.
  if (signal.aborted || revision !== request || storedOwner() !== (persisted ? owner : "")) {
    throw new DOMException("Запрос отменён", "AbortError");
  }
}

async function get(path: string, signal: AbortSignal) {
  return fetch("/api/" + path, { signal, cache: "no-store", credentials: "same-origin", redirect: "error" });
}

function guest(): Library {
  clear();
  return { mode: "guest", trips: [] };
}

export async function library(signal: AbortSignal): Promise<Library> {
  const request = ++revision;
  grants.clear();
  owner = storedOwner();
  persisted = !!owner;
  check(request, signal);
  if (typeof navigator !== "undefined" && navigator.onLine === false) return offline();

  const failed: Library = { mode: "error", trips: [] };
  let confirmed: Set<string> | undefined;
  let validForOwner = () => true;
  const purgeRevoked = () => {
    if (!persisted || !confirmed) return;
    for (const key of keys()) {
      if (!confirmed.has(key.slice(copies.length))) localStorage.removeItem(key);
    }
  };
  const fallback = (networkError = false): Library => {
    // Список мог ответить даже при зависшей проверке сессии. Исключённую
    // поездку нельзя снова показывать по старой локальной копии.
    if (!validForOwner()) return failed;
    purgeRevoked();
    const saved = offline();
    const result = saved.trips.length || networkError ? saved : { ...failed, temporary: true };
    return confirmed ? { ...result, confirmed } : result;
  };
  // Общий предел для проверки сессии, списка и чтения тел ответов.
  // Сигнал внешней отмены и истечение срока различаем даже в старых WebView.
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal.addEventListener("abort", cancel, { once: true });
  const timeout = setTimeout(cancel, 6000);
  const stopped = new Promise<never>((_, reject) => {
    controller.signal.addEventListener("abort", () => reject(new DOMException("Запрос отменён", "AbortError")), { once: true });
  });
  // Запросы независимы. При сетевом сбое ждём результата второго запроса:
  // его 401/403 важнее запасной копии. Отказ прерывает ожидание сразу.
  const forbidden = Symbol("forbidden");
  const network = Symbol("network");
  const unavailable = Symbol("unavailable");
  const read = async (path: string) => {
    const response = await get(path, controller.signal).catch(() => null);
    if (!response) return network;
    if (response.status === 401 || response.status === 403) throw forbidden;
    if (response.status >= 500) return unavailable;
    if (!response.ok) throw new Error(denied);
    return response.json();
  };
  try {
    const session = read("auth/custom-session").then(body => {
      if (controller.signal.aborted) return unavailable;
      check(request, signal);
      if (body === network || body === unavailable) return body;
      if (body?.user === null) throw forbidden;
      const id = body?.user?.id;
      if (typeof id !== "string" || !id) throw new Error(denied);
      // Не ждём списка для удаления копий прежнего аккаунта.
      if (id !== owner) {
        clear();
        owner = id;
        try {
          localStorage.setItem(ownerKey, owner);
          persisted = true;
        } catch { /* Чтение с сервера остаётся доступным. */ }
      }
      return id;
    });
    const list = read("trips").then(rows => {
      if (rows === unavailable || rows === network) return rows;
      if (!Array.isArray(rows) || rows.some(row => typeof row?.id !== "string" || !row.id ||
        typeof row.title !== "string")) throw new Error(denied);
      confirmed = new Set(rows.map(row => row.id));
      validForOwner = () => rows.every(row => !Array.isArray(row.members) ||
        row.members.some((member: { userId: string }) => member?.userId === owner));
      return rows;
    });
    const [user, rows] = await Promise.race([Promise.all([session, list]), stopped]);
    check(request, signal);
    if (user === unavailable || rows === unavailable) return fallback();
    if (user === network || rows === network) return fallback(true);
    if (!Array.isArray(rows) || !validForOwner()) return failed;

    const trips = rows.map(row => {
      grants.set(row.id, {});
      return { id: row.id, title: row.title, saved: stored(row.id)?.saved ?? null };
    });
    // Только подтверждённый полный список может отозвать отдельные поездки.
    purgeRevoked();
    listCheckedAt = Date.now();
    return { mode: "online", trips };
  } catch (error) {
    check(request, signal);
    grants.clear();
    if (error === forbidden) return guest();
    if (controller.signal.aborted) return fallback();
    return failed;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", cancel);
    controller.abort();
  }
}

export class TemporaryTripError extends Error {
  constructor() { super("Не удалось обновить поездку. Попробуйте ещё раз."); }
}

export async function loadTrip(id: string, signal: AbortSignal): Promise<TravelPack> {
  const request = revision;
  const token = grant(id);
  check(request, signal);
  if (!token) throw new Error(denied);
  const parts = await Promise.all(["route", "lodgings", "phrases"].map(async path => {
    const response = await get(path + "?tripId=" + encodeURIComponent(id), signal).catch(() => null);
    check(request, signal);
    // Временная ошибка одной части не скрывает отзыв доступа в соседней.
    if (!response || response.status >= 500) return undefined;
    if (response.status === 401 && grant(id)) clear();
    if (grant(id) !== token) throw new Error(denied);
    if (response.status === 403 || response.status === 404) {
      removeCopy(id);
      grants.delete(id);
      throw new Error(denied);
    }
    if (!response.ok) throw new Error("Не удалось загрузить поездку. Попробуйте ещё раз.");
    return response.json();
  }));
  check(request, signal);
  if (grant(id) !== token) throw new Error(denied);
  if (parts.includes(undefined)) throw new TemporaryTripError();
  const [route, stays, phrases] = parts;
  if (typeof route?.meta?.currency !== "string" || typeof route.meta.title !== "string" ||
      [stays, phrases].some(rows => !Array.isArray(rows) || rows.some(row => row.tripId && row.tripId !== id))) {
    throw new Error("Не удалось прочитать данные поездки.");
  }
  const pack = {
    saved: new Date().toISOString(), title: route.meta.title, currency: route.meta.currency,
    canEdit: false, ...projectTravelPack(route.days, stays, phrases),
  };
  sources.set(pack, token);
  return pack;
}
