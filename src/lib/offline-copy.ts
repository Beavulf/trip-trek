// Копия данных на устройстве для работы без сети. Сервис-воркер запросы к API не кэширует намеренно
// (нужны свежие данные), а экстренный номер нужен как раз там, где интернета нет. Поэтому чек-лист,
// справку и вошедшего пользователя храним здесь. Это копия для чтения: правки всё равно идут на сервер.

import { lookKey } from "./trip-look";

const PREFIX = "tt_offline_";
const USER_KEY = `${PREFIX}user`;
const TICKET_PREFIX = PREFIX + "tickets_";
const WALK_PREFIX = PREFIX + "walk_";
export const walkDistanceKey = (user: string, trip: string) => WALK_PREFIX + JSON.stringify([user, trip]);
const ticketKey = (user: string, trip: string) => TICKET_PREFIX + JSON.stringify([user, trip]);
export const ticketChangeKey = (user: string, trip: string) => PREFIX + "ticket_change_" + JSON.stringify([user, trip]);

// Вложенный идентификатор владельца проверяется и при чтении, и перед записью.
export const seenStopsKey = (tripId: string) => `${PREFIX}seen_${tripId}`;
export const travelPackKey = (tripId: string) => `${PREFIX}pack_${tripId}`;
export const OFFLINE_UPDATE = "triptrek:offline-update";
let generation = 0;
export const offlineGeneration = () => generation;

export function notifyOfflineChange() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(OFFLINE_UPDATE));
}

export type OfflineKind = "checklist" | "info";

const copyKey = (kind: OfflineKind, tripId: string) => `${PREFIX}${kind}_${tripId}`;

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null; // доступ к localStorage сам может бросить (заблокирован в настройках браузера)
  }
}

function write(key: string, value: unknown) {
  try {
    storage()?.setItem(key, JSON.stringify(value));
  } catch {
    // переполнено или запрещено: копии не будет, онлайн это ничего не ломает
  }
}

function read<T>(key: string): T | null {
  try {
    const raw = storage()?.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export const saveOfflineCopy = (kind: OfflineKind, tripId: string, data: unknown) => write(copyKey(kind, tripId), data);

export const readOfflineCopy = <T>(kind: OfflineKind, tripId: string) => read<T>(copyKey(kind, tripId));

export const saveOfflineUser = (user: unknown) => write(USER_KEY, user);

export const readOfflineUser = <T>() => read<T>(USER_KEY);

// Выход и повторное вступление даже того же человека создают новый допуск.
// Старые файлы закрываются синхронно, до завершения очистки IndexedDB.
export function ticketGrant(user: string, trip: string): string | null {
  if (!user || !trip || readOfflineUser<{ id: string }>()?.id !== user) return null;
  const token = read<unknown>(ticketKey(user, trip));
  return typeof token === "string" && token ? token : null;
}

// Ручная очистка в профиле принципиально отличается от отзыва доступа.
// Только перечисленные копии, без очередей фото и трат, черновиков и настроек.
// Содержимое снимков остаётся в замыкании на время подтверждения.
export function reviewTripCopies(user: string, trip: string) {
  const s = storage();
  const current = () => !!user && !!trip && readOfflineUser<{ id: string }>()?.id === user;
  if (!s || !current()) throw new Error("Проверьте аккаунт и доступ к хранилищу.");
  const grant = ticketGrant(user, trip);
  const version = s.getItem(ticketChangeKey(user, trip));
  const items = () => {
    const records: { key: string; label: string; value: string }[] = [];
    const add = (key: string, label: string, checkOwner = false) => {
      const value = s.getItem(key);
      if (value === null) return;
      if (checkOwner) {
        try {
          const pack = JSON.parse(value);
          if (pack?.userId !== user || pack?.tripId !== trip) return;
        } catch { return; }
      }
      records.push({ key, label, value });
    };
    add(travelPackKey(trip), "План «В дорогу»", true);
    if (s.getItem(PREFIX + "mobile_owner") === user) {
      add(PREFIX + "mobile_pack_" + trip, "План приложения", true);
    }
    add(copyKey("info", trip), "Справка");
    add(copyKey("checklist", trip), "Чек-лист");
    add(seenStopsKey(trip), "Сравнение маршрута");
    add(walkDistanceKey(user, trip), "Личный километраж");
    return records;
  };
  const reviewed = items();
  return {
    labels: reviewed.map(item => item.label),
    grant,
    version,
    async clear(purgeTickets?: () => Promise<void>) {
      const fresh = current() ? items() : [];
      if (!current() || fresh.length !== reviewed.length ||
          reviewed.some(({key, value}, i) => fresh[i].key !== key || fresh[i].value !== value) ||
          grant !== ticketGrant(user, trip) || (purgeTickets &&
            (!grant || version !== s.getItem(ticketChangeKey(user, trip))))) {
        throw new Error("Данные изменились. Проверьте список копий ещё раз.");
      }
      generation++;
      try {
        if (purgeTickets) {
          // Новый допуск оставляет возможность сохранить следующий билет.
          // Запоздалое добавление из другой вкладки не вернёт старые файлы.
          const token = crypto.getRandomValues(new Uint32Array(4)).join("-");
          s.setItem(ticketKey(user, trip), JSON.stringify(token));
          s.removeItem(ticketChangeKey(user, trip));
        }
        for (const { key } of reviewed) s.removeItem(key);
      } finally {
        notifyOfflineChange();
      }
      // Профиль уже загрузил код для списка билетов. Повторный import()
      // после отключения сети может запросить недоступный чанк.
      if (purgeTickets) await purgeTickets();
    },
  };
}

function cleanTickets() {
  return import("./local-tickets").then(m => m.purgeClosedTickets()).catch(() => {
    // Удаление повторится при следующем открытии БД. Допуски уже отозваны.
  });
}

/** Учитываем только полный подтверждённый список именно этого пользователя. */
export function syncTicketTrips(user: string, rows: { id: string; members: { userId?: string }[] }[]) {
  const s = storage();
  if (!s || !user || readOfflineUser<{ id: string }>()?.id !== user || !Array.isArray(rows) ||
      rows.some(row => typeof row?.id !== "string" || !row.id || !Array.isArray(row.members) ||
        !row.members.some(member => member?.userId === user))) return;
  let changed = false;
  try {
    const active = new Set(rows.map(row => ticketKey(user, row.id)));
    const walks = new Set(rows.map(row => walkDistanceKey(user, row.id)));
    const packs = new Set(rows.map(row => travelPackKey(row.id)));
    for (const key of Object.keys(s)) {
      // Пропущенное событие WS не должно оставлять старый план в каталоге
      // других поездок после подключения и полной сверки членства.
      if (key.startsWith(travelPackKey("")) && !packs.has(key) && read<{userId: string}>(key)?.userId === user) {
        s.removeItem(key);
        changed = true;
      }
      // Прогулки очищаем и в случае, если допуск билетов уже исчез.
      if (key.startsWith(WALK_PREFIX) && !walks.has(key)) {
        s.removeItem(key);
        changed = true;
      }
      if (!key.startsWith(TICKET_PREFIX) || active.has(key)) continue;
      s.removeItem(key);
      s.removeItem(PREFIX + "ticket_change_" + key.slice(TICKET_PREFIX.length));
      changed = true;
    }
    if (changed) void cleanTickets();
    for (const key of active) {
      if (s.getItem(key)) continue;
      const token = crypto.getRandomValues(new Uint32Array(4)).join("-");
      s.setItem(key, JSON.stringify(token));
      changed = true;
    }
  } catch { /* Недоступное хранилище не мешает загрузке поездок. */ }
  if (changed) notifyOfflineChange();
}

/** Копия выручает без сети. Сбой сервера не подтверждает ни вход, ни выход. */
export async function fetchSession<T extends { id: string }>(load: () => Promise<Response>): Promise<{ user: T | null }> {
  let response: Response;
  try {
    response = await load();
  } catch (error) {
    const user = readOfflineUser<T>();
    if (user?.id) return { user };
    throw error;
  }
  if (response.status === 401 || response.status === 403) {
    await clearOfflineData();
    return { user: null };
  }
  if (!response.ok) throw new Error("Сессия недоступна");
  const body = await response.json();
  if (body?.user === null) {
    await clearOfflineData();
    return { user: null };
  }
  if (typeof body?.user?.id !== "string" || !body.user.id) throw new Error("Некорректный ответ сервера");
  const previous = readOfflineUser<T>();
  if (previous && previous.id !== body.user.id) await clearOfflineData();
  saveOfflineUser(body.user);
  return { user: body.user };
}

/** Отозванная поездка не должна вернуться при следующей потере сети. */
export function forgetOfflineTrip(tripId: string) {
  try {
    generation++;
    const owner = readOfflineUser<{ id: string }>()?.id;
    const cache = storage();
    if (owner && cache) {
      cache.removeItem(lookKey(owner, tripId));
      cache.removeItem(walkDistanceKey(owner, tripId));
      const key = ticketKey(owner, tripId);
      if (cache.getItem(key)) {
        cache.removeItem(key);
        cache.removeItem(ticketChangeKey(owner, tripId));
        void cleanTickets();
      }
      const prefix = `${PREFIX}expenses_${JSON.stringify([owner, tripId])}`;
      for (const key of Object.keys(cache)) {
        if (key === prefix || key.startsWith(`${prefix}:`)) cache.removeItem(key);
      }
    }
    storage()?.removeItem(seenStopsKey(tripId));
    storage()?.removeItem(travelPackKey(tripId));
    storage()?.removeItem(`${PREFIX}mobile_pack_${tripId}`);
    storage()?.removeItem(copyKey("info", tripId));
    storage()?.removeItem(copyKey("checklist", tripId));
  } catch {
    // Браузер может запретить доступ к хранилищу.
  } finally {
    notifyOfflineChange();
  }
}

/** Сервер сказал, что сессии нет, или человек вышел: на устройстве не остаётся ни его данных, ни входа */
export async function clearOfflineData() {
  generation++;
  const s = storage();
  if (!s) return;
  let tickets = false;
  try {
    for (const key of Object.keys(s)) {
      if (key.startsWith(TICKET_PREFIX)) tickets = true;
      if (key.startsWith(PREFIX)) s.removeItem(key);
    }
  } catch {
    // запрещено: копии всё равно не читаются
  } finally {
    notifyOfflineChange();
  }
  if (tickets) await cleanTickets();
}

/**
 * Запрос с запасным вариантом. Только сетевой сбой уходит в копию: ответ сервера с ошибкой (нет прав,
 * поездка удалена) показывать поверх устаревшей копии нельзя.
 */
export async function fetchWithOfflineCopy<T>(kind: OfflineKind, tripId: string, load: () => Promise<Response>, parse: (r: Response) => Promise<T>): Promise<T> {
  const started = generation;
  const user = readOfflineUser<{ id: string }>()?.id;
  const sameUser = () => readOfflineUser<{ id: string }>()?.id === user;
  let response: Response;
  try {
    response = await load();
  } catch (e) {
    const copy = sameUser() ? readOfflineCopy<T>(kind, tripId) : null;
    if (copy !== null) return copy;
    throw e;
  }
  if ([401, 403, 404].includes(response.status)) {
    if (sameUser()) forgetOfflineTrip(tripId);
    throw Object.assign(new Error(`Нет доступа к поездке (${response.status})`), { status: response.status });
  }
  if (!response.ok) throw new Error("Не удалось обновить данные поездки");
  const data = await parse(response);
  if (started === generation && sameUser()) saveOfflineCopy(kind, tripId, data);
  return data;
}
