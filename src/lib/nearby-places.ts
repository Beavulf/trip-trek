// Контракт поиска в выбранной точке. Доступен и клиенту, и серверу.
export type NearbyCategory = "all" | "food" | "sight" | "park" | "shopping" | "transport" | "useful" | "health";

export interface NearbyPlace {
  /** Тип и id объекта OpenStreetMap, например way/123. Для OpenFreeMap — ofm/… */
  id: string;
  group: Exclude<NearbyCategory, "all">;
  /** Исходное значение тега OSM, например cafe. Его использует и старый список «Рядом». */
  category: string;
  label: string;
  emoji: string;
  name: string;
  localName: string | null;
  address: string | null;
  cuisine: string | null;
  lat: number;
  lng: number;
  /** Явный основной вход на контуре OSM. Центр и расстояние остаются прежними. */
  entrance?: { lat: number; lng: number };
  /** По прямой от выбранной точки, в метрах. */
  distance: number;
  openingHours: string | null;
  website: string | null;
  sourceUrl: string;
}

export interface NearbyResult {
  places: NearbyPlace[];
  source: string;
  /** Источник временно недоступен. Сведения из предыдущего успешного запроса. */
  stale: boolean;
  /** Источник ограничил число объектов или не охвачена часть района. */
  partial?: boolean;
}
