import type { Day } from "@/lib/types";
import { clockLabel } from "@/lib/day-schedule";
import { timeLabel } from "@/lib/time-of-day";

// В снимке нет названий, адресов, координат, заметок или содержимого броней.
// Отпечаток нужен только для сравнения версий отображаемого места.
function stamp(text: string) {
  let n = 0;
  for (let i = 0; i < text.length; i++) n = (Math.imul(n, 31) + text.charCodeAt(i)) | 0;
  return n;
}
type Entry = { id: string; day: number; slot: string; location: number; date: number };
export function snapshot(days: Day[]): Entry[] {
  return days.flatMap(day => day.places.map(place => ({
    id: place.id, day: day.dayNumber, date: stamp(day.date.slice(0, 10)),
    slot: place.startMinute != null ? clockLabel(place.startMinute) : timeLabel(place.timeOfDay) || "",
    location: stamp(JSON.stringify([place.name, place.address, place.lat, place.lng])),
  })));
}
export function readSnapshot(raw: string | null): Entry[] | null {
  try {
    if (!raw) return null;
    const items = JSON.parse(raw);
    return Array.isArray(items) && items.every(p => p && typeof p.id === "string" &&
      typeof p.slot === "string" && Number.isInteger(p.day) && Number.isInteger(p.date) &&
      Number.isInteger(p.location)) ? items : null;
  } catch { return null; }
}

export function changedStops(previous: Entry[], now: Entry[], days: Day[]) {
  const prior = new Map(previous.map(p => [p.id, p]));
  const names = new Map(days.flatMap(d => d.places.map(p => [p.id, p.name] as const)));
  const changes: {id: string; day: number | null; label: string}[] = [];
  for (const p of now) {
    const old = prior.get(p.id);
    prior.delete(p.id);
    const reason = !old ? "Добавили место" : old.day !== p.day ? "Перенесли с дня " + old.day
      : old.date !== p.date ? "Изменилась дата" : p.slot !== old.slot ? (old.slot || "Без времени") + " → " + (p.slot || "Без времени")
      : old.location !== p.location ? "Изменили место" : "";
    if (reason) changes.push({id:p.id, day:p.day, label:reason + " · " + names.get(p.id)});
  }
  for (const old of prior.values()) {
    const day = days.some(d => d.dayNumber === old.day) ? old.day : null;
    changes.push({id:old.id, day, label:day ? "Убрали место из плана" : "Убрали место из дня " + old.day});
  }
  return changes;
}
