import {
  forgetOfflineTrip, notifyOfflineChange, offlineGeneration, readOfflineUser, ticketGrant, travelPackKey,
} from "./offline-copy";
import { matchWalk, projectWalk, readWalks, updateWalks, type DayWalk, type OfflineWalk } from "./offline-walk";
import { timeSortRank } from "./time-of-day";
import { validLocation } from "./map-location";
import { resolveCityCoords } from "./city-coords";
import { amapSearchUrl, directionsUrl, googleSearchUrl, searchInChina, type RouteDayPoints } from "./place-links";

// В данных старых мест 0,0 означает, что точку на карте не выбирали.
function coordinates({ lat, lng }: { lat?: unknown; lng?: unknown }) {
  if (typeof lat !== "number" || typeof lng !== "number" || (!lat && !lng)) return null;
  return validLocation({ lat, lng }) ? { lat, lng } : null;
}

function text(value: unknown): string {
  if (typeof value !== "string") throw new Error("Не удалось прочитать данные поездки");
  return value;
}

function date(value: unknown) {
  if (!Number.isFinite(Date.parse(text(value)))) throw new Error("Не удалось прочитать дату");
  return text(value);
}

function list(value: unknown) {
  if (!Array.isArray(value)) throw new Error("Список недоступен");
  return value as Record<string, unknown>[];
}

// Снимки до появления расписания и встроенный пример содержат только timeOfDay.
function savedTiming(place: Record<string, unknown>): { startMinute?: number | null; fixed?: boolean | null } {
  const start = place.startMinute;
  if (typeof start !== "number" || !Number.isInteger(start) || start < 0 || start >= 1440) {
    return { startMinute: null, fixed: null };
  }
  return { startMinute: start, fixed: place.fixed === true };
}

// Явный список полей. Не сохраняем брони, ссылки, контакты, заметки и цены.
// Повторяем разбор и при чтении, чтобы повреждённая запись не сломала «Инфо».
function project(days: unknown, stays: unknown, phrases: unknown) {
  return {
    days: list(days).map((d, index) => ({
      dayNumber: Number.isSafeInteger(d.dayNumber) && Number(d.dayNumber) > 0 ? Number(d.dayNumber) : index + 1,
      date: date(d.date), city: text(d.city), title: text(d.title),
      ...(typeof d.cityKey === "string" && d.cityKey ? { cityKey: d.cityKey } : {}),
      places: list(d.places).map(p => ({
        name: text(p.name), address: text(p.address ?? ""), timeOfDay: text(p.timeOfDay ?? ""),
        ...savedTiming(p),
        lat: Number.isFinite(p.lat) ? Number(p.lat) : null,
        lng: Number.isFinite(p.lng) ? Number(p.lng) : null,
      })).sort((a,b) => timeSortRank(a.timeOfDay) - timeSortRank(b.timeOfDay)),
    })),
    stays: list(stays).map(s => ({
      name: text(s.name), nameLocal: text(s.nameLocal ?? ""), address: text(s.address ?? ""),
      city: text(s.city ?? ""), checkIn: date(s.checkIn), checkOut: date(s.checkOut),
      ...coordinates(s),
      checkInTime: text(s.checkInTime ?? ""), checkOutTime: text(s.checkOutTime ?? ""),
    })),
    phrases: list(phrases).map(p => ({
      ru: text(p.ru), cn: text(p.cn), pinyin: text(p.pinyin ?? ""), language: text(p.language ?? ""),
    })),
  };
}

export { project as projectTravelPack };

export type TravelPack = ReturnType<typeof project> & {
  saved: string; title: string; canEdit: boolean; currency: string; walks?: OfflineWalk[];
};

// Сутки с момента сохранения, независимо от местной полуночи и перехода на летнее время.
export function travelPackReviewAt(saved: string) {
  return Date.parse(saved) + 24 * 60 * 60 * 1000;
}

// Сравниваем только то, что попадёт в копию. Счётчики, заметки и статусы
// посещения не требуют обновления. Старый кэш не отменяет свежее сохранение.
export function travelRouteChanged(pack: TravelPack, route: {
  meta: { title: string; currency: string }; days: unknown;
} | undefined, updatedAt: number) {
  if (!route || !(updatedAt > Date.parse(pack.saved))) return false;
  try {
    const days = project(route.days, [], []).days;
    return pack.title !== route.meta.title || pack.currency !== route.meta.currency ||
      JSON.stringify(days) !== JSON.stringify(pack.days);
  } catch {
    return false;
  }
}

type Destination = TravelPack["days"][number]["places"][number] | TravelPack["stays"][number];
export interface TravelDestination {
  display: string;
  copy: string;
  kind: "адрес" | "координаты" | "название";
  url: string;
}

// Открытая копия может принадлежать другой поездке. Страну для поиска
// определяем по её маршруту, без обращения к активной поездке или к сети.
export function travelDestinations(days: TravelPack["days"]) {
  let route: RouteDayPoints[] | undefined;
  const cities = new Map<string, boolean>();
  function search(city: string, query: string) {
    route ??= days.map(d => {
      const center = d.cityKey && resolveCityCoords(d.cityKey);
      return {
        city: d.city.trim(), cityKey: center && coordinates(center) ? d.cityKey : undefined,
        places: d.places.flatMap(p => coordinates(p) ?? []),
      };
    });
    if (!cities.has(city)) cities.set(city, searchInChina(city, route));
    const url = cities.get(city) ? amapSearchUrl : googleSearchUrl;
    return url([city, query].filter(Boolean).join(" "));
  }
  return (item: Destination, city: string): TravelDestination => {
    const point = coordinates(item);
    const name = ("nameLocal" in item && item.nameLocal.trim()) || item.name.trim();
    const address = item.address.trim();
    const location = point ? `${point.lat}, ${point.lng}` : "";
    const copy = address || location || name;
    const url = point ? directionsUrl({ ...point, name: name || location })
      : copy ? search(city.trim(), copy) : "";
    return {
      display: address || location, copy, url,
      kind: address ? "адрес" : location ? "координаты" : "название",
    };
  };
}

export function travelPackSource(tripId: string, userId: string) {
  try {
    if (!userId || readOfflineUser<{ id: string }>()?.id !== userId) return null;
    return localStorage.getItem(travelPackKey(tripId));
  } catch {
    return null;
  }
}

export function parseTravelPack(raw: string | null, tripId: string, userId: string): TravelPack | null {
  if (!raw) return null;
  try {
    const row = JSON.parse(raw);
    if (row.userId !== userId || row.tripId !== tripId) return null;
    const data = project(row.days, row.stays, row.phrases);
    // У старых и мобильных копий без пеших путей прежняя форма объекта.
    const walks = readWalks(row.walks, data.days);
    return {
      canEdit: row.canEdit === true, currency: text(row.currency), saved: date(row.saved), title: text(row.title),
      ...data, ...(walks.length ? { walks } : {}),
    };
  } catch {
    return null;
  }
}

export type SavedTrip = { tripId: string; title: string; saved: string };

// Каталог строится из самих снимков. Отзыв доступа, выход и обновление
// в другом окне не оставляют отдельного списка с названиями старых поездок.
export function otherSavedTrips(userId: string, activeTripId: string): SavedTrip[] {
  if (!userId || readOfflineUser<{ id: string }>()?.id !== userId) return [];
  const prefix = travelPackKey("");
  const trips: SavedTrip[] = [];
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(prefix)) continue;
      const tripId = key.slice(prefix.length);
      if (!tripId || tripId === activeTripId) continue;
      const pack = parseTravelPack(localStorage.getItem(key), tripId, userId);
      if (pack) trips.push({ tripId, title: pack.title, saved: pack.saved });
    }
  } catch {
    return [];
  }
  return trips.sort((a, b) => Date.parse(b.saved) - Date.parse(a.saved));
}

export async function saveTravelPack(tripId: string, userId: string, signal: AbortSignal, canEdit = false, walk?: DayWalk | null) {
  const started = offlineGeneration();
  const previous = travelPackSource(tripId, userId);
  const grant = ticketGrant(userId, tripId);
  const valid = () => userId && tripId && !signal.aborted && started === offlineGeneration()
    && readOfflineUser<{ id: string }>()?.id === userId && grant === ticketGrant(userId, tripId);
  if (!valid()) throw new Error("Проверьте доступ к хранилищу и войдите снова");

  const requests = ["route", "lodgings", "phrases"].map(async path => {
    const response = await fetch(`/api/${path}?tripId=${encodeURIComponent(tripId)}`, { cache: "no-store", signal });
    if ([401,403,404].includes(response.status)) {
      if (valid()) forgetOfflineTrip(tripId);
      throw new Error("Поездка недоступна");
    }
    if (!response.ok) throw new Error("Сервис временно недоступен");
    return response.json();
  });

  // Все три ответа принадлежат одной версии копии. При ошибке любого оставляем прежнюю.
  const [route, stays, phrases] = await Promise.all(requests);
  const pack = {
    userId, tripId, canEdit, currency: text(route.meta.currency), saved: new Date().toISOString(), title: text(route.meta.title),
    ...project(route.days, stays, phrases),
  };
  const check = () => {
    if (!valid()) throw new Error("Проверьте доступ к поездке");
    // В другом окне могли обновить или очистить эту же копию.
    if (previous !== travelPackSource(tripId, userId)) throw new Error("Копия изменилась в другой вкладке. Попробуйте ещё раз.");
  };
  check();
  let addition: OfflineWalk | undefined;
  if (walk) {
    const day = matchWalk(pack.days, walk);
    if (!day) throw new Error("План дня изменился. Обновите маршрут и постройте путь ещё раз.");
    // Отказ картографического слоя не блокирует загрузку адресов и схемы.
    // Код отрисовки нужен только при явном сохранении дневного пути.
    const image = await import("./offline-streets")
      .then(module => module.renderOfflineStreets(walk.route, walk.points, signal))
      .catch(() => null);
    check();
    addition = projectWalk(day, walk, pack.saved, image);
  }
  const walks = parseTravelPack(previous, tripId, userId)?.walks ?? [];
  function write(w: OfflineWalk | undefined) {
    const kept = updateWalks(walks, pack.days, w);
    try {
      localStorage.setItem(travelPackKey(tripId), JSON.stringify(kept.length ? { ...pack, walks: kept } : pack));
    } catch {
      throw new Error("Проверьте свободное место и доступ к хранилищу");
    }
  }
  try { write(addition); } catch (error) {
    if (!addition?.image) throw error;
    // Нельзя жертвовать уже сохранёнными днями ради одной картинки.
    addition = { ...addition, image: undefined };
    write(addition);
  }
  notifyOfflineChange();
  return addition;
}
