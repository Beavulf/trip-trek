import { localTodayKey } from "@/lib/lodging";

export type EventType = "place" | "photo" | "expense" | "journal" | "lodging" | "member";
type EventData = { type: EventType; timestamp: string; amount?: number };
type Dated<T> = { event: T; key: string; time: number };
const emptyCounts = (): Record<EventType, number> => ({
  place: 0, photo: 0, expense: 0, journal: 0, lodging: 0, member: 0,
});

/** Разбираем дату один раз на событие, включая локальный день для группировки. */
export function indexTimeline<T extends EventData>(rows: T[], todayKey: string) {
  const events: Dated<T>[] = [];
  const stats = emptyCounts();
  let todayCount = 0;
  for (const event of rows) {
    const date = new Date(event.timestamp);
    const time = date.getTime();
    if (!Number.isFinite(time)) continue;
    const key = localTodayKey(date);
    events.push({ event, key, time });
    stats[event.type]++;
    if (key === todayKey) todayCount++;
  }
  events.sort((a, b) => b.time - a.time);
  return { events, stats, todayCount };
}

export type TimelineDay<T> = {
  key: string;
  events: T[];
  count: number;
  counts: Record<EventType, number>;
  spent: number;
};

/** Срез применяется после фильтра. Итоги неполного дня включают и скрытые строки. */
export function timelineDays<T extends EventData>(events: Dated<T>[], filter: EventType | "all", limit: number) {
  const days = new Map<string, TimelineDay<T>>();
  let total = 0;
  for (const { event, key } of events) {
    if (filter !== "all" && event.type !== filter) continue;
    total++;
    let day = days.get(key);
    if (!day) {
      if (total > limit) continue;
      day = { key, count: 0, counts: emptyCounts(), spent: 0, events: [] };
      days.set(key, day);
    }
    if (total <= limit) day.events.push(event);
    day.count++;
    day.counts[event.type]++;
    if (event.type === "expense") day.spent += event.amount ?? 0;
  }
  return { groups: Array.from(days.values()), remaining: Math.max(0, total - limit) };
}
