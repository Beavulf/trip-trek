import { keyToStoredDate, toDateKey } from "./lodging";
import { validLocation } from "./map-location";
import { flatRoutePlaces } from "./route-threads";
import type { Day, JournalEntry, Photo, Place } from "./types";

type Dot = { x: number; y: number };
const dots = Symbol("route");

// Сохраняем только поля просмотра. В частности, не отдаём карточкам
// участников, заметки к месту, адреса, EXIF и координаты исходных объектов.
export type MemoryChapter = Pick<Day, "id" | "dayNumber" | "date" | "city" | "title"> & {
  places: Pick<Place, "id" | "name">[];
  photos: Pick<Photo, "id" | "url" | "thumbUrl" | "caption" | "isFavorite">[];
  journals: Pick<JournalEntry, "id" | "content" | "mood">[];
  anniversary: boolean;
  [dots]?: Dot[];
};

function saved(row: { id: string; pending?: boolean }) {
  return !!row.id && !row.pending && !/^(?:tmp|temp|local|pending|optimistic)(?:[-_:]|$)/i.test(row.id);
}

// Сервер кладёт фото прямо в /uploads/. Вложенные каталоги принадлежат
// другим разделам. Ссылки с параметрами, внешние адреса и blob: не подходят.
export function photoUrl(value: unknown): value is string {
  return typeof value === "string" && value.startsWith("/uploads/") &&
    /^(?!food-|avatar-|feedback-)[a-z0-9_-]+\.(?:jpe?g|png|webp)$/i.test(value.slice(9));
}

function byDay<T extends { id: string; dayId: string }>(rows: T[], date: (row: T) => string) {
  const grouped = new Map<string, T[]>();
  const seen = new Set<string>();
  for (const row of rows) {
    if (!saved(row) || seen.has(row.id)) continue;
    seen.add(row.id);
    const bucket = grouped.get(row.dayId) ?? [];
    bucket.push(row);
    grouped.set(row.dayId, bucket);
  }
  for (const bucket of grouped.values()) {
    bucket.sort((a, b) => Date.parse(date(a)) - Date.parse(date(b)) || a.id.localeCompare(b.id));
  }
  return grouped;
}

export function buildMemories(days: Day[], photos: Photo[], journals: JournalEntry[], today: string): MemoryChapter[] {
  // При слиянии страниц или ответов даже одна скрытая версия исключает кадр.
  const hidden = photos.filter(p => p.hiddenFromPublic);
  const hiddenIds = new Set(hidden.map(p => p.id));
  const hiddenUrls = new Set(hidden.flatMap(p => [p.url, p.thumbUrl]));
  const frames = byDay(photos.filter(p => !hiddenIds.has(p.id) && photoUrl(p.url) && !hiddenUrls.has(p.url)), p => p.takenAt);
  const entries = byDay(journals.filter(j => j.content?.trim()), j => j.createdAt);
  const chapters: MemoryChapter[] = [];
  const path: { lat: number; lng: number; chapter: number }[] = [];
  const previous = keyToStoredDate(today) ? String(Number(today.slice(0, 4)) - 1) + today.slice(4) : "";

  for (const day of [...days].sort((a, b) => a.dayNumber - b.dayNumber)) {
    const visited = flatRoutePlaces([day]).filter(p => p.status === "visited" && saved(p));
    const pictures = frames.get(day.id) ?? [];
    const notes = entries.get(day.id) ?? [];
    if (!visited.length && !pictures.length && !notes.length) continue;

    for (const place of visited) {
      if (!validLocation(place) || (!place.lat && !place.lng)) continue;
      // Берём ближайшее представление долготы, чтобы переход через 180°
      // не тянул короткий отрезок через весь мир.
      const last = path[path.length - 1];
      const lng = last ? place.lng + 360 * Math.round((last.lng - place.lng) / 360) : place.lng;
      path.push({ lat: place.lat, lng, chapter: chapters.length });
    }
    const date = toDateKey(day.date);
    chapters.push({
      id: day.id, dayNumber: day.dayNumber, date, city: day.city, title: day.title,
      anniversary: date === previous && !!keyToStoredDate(date),
      places: visited.map(({ id, name }) => ({ id, name })),
      photos: pictures.map(({ id, url, thumbUrl, caption, isFavorite }) => ({
        id, url, thumbUrl: photoUrl(thumbUrl) && !hiddenUrls.has(thumbUrl) ? thumbUrl : null, caption, isFavorite,
      })),
      journals: notes.map(({ id, content, mood }) => ({ id, content: content.trim(), mood })),
    });
  }

  if (!path.length) return chapters;
  let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity;
  for (const { lat, lng } of path) {
    west = Math.min(west, lng); east = Math.max(east, lng);
    south = Math.min(south, lat); north = Math.max(north, lat);
  }
  // Схема 320×104 с отступом 10. Поправка по средней широте и один
  // масштаб для обеих осей сохраняют пропорции коротких городских маршрутов.
  const middle = (north + south) / 2;
  const factor = Math.abs(middle) === 90 ? 0 : Math.cos(middle * Math.PI / 180);
  const scale = Math.max((east - west) * factor / 300, (north - south) / 84) || 1;
  for (const { lat, lng, chapter } of path) {
    const points = chapters[chapter][dots] ??= [];
    points.push({
      x: Math.round(160 + (lng - west - (east - west) / 2) * factor / scale),
      y: Math.round(52 + (north - lat - (north - south) / 2) / scale),
    });
  }
  return chapters;
}

/** Номер главы с нуля. На выходе только целые пиксели, без GPS. */
export function routeTrace(chapters: readonly MemoryChapter[]): (Dot & { chapter: number })[] {
  return chapters.flatMap((item, chapter) => (item[dots] ?? []).map(({ x, y }) => ({ x, y, chapter })));
}
