"use client";

import type { ReactNode } from "react";
import { useTabState } from "./tab-memory";

export type ListGroup<T> = { key: string; items: T[] };

// Сначала группируем ВСЕ результаты. Новые категории, которых ещё нет
// в справочнике клиента, остаются в конце в порядке первого появления.
export function orderedGroups<T>(items: T[], keys: string[], keyOf: (item: T) => string): ListGroup<T>[] {
  const groups = new Map<string, T[]>(keys.map((key) => [key, []]));
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return Array.from(groups, ([key, rows]) => ({ key, items: rows })).filter((g) => g.items.length > 0);
}

export function visibleGroups<T>(groups: ListGroup<T>[], limit: number) {
  const visible: (ListGroup<T> & { count: number })[] = [];
  let total = 0;
  for (const { key, items } of groups) {
    if (total < limit) {
      visible.push({ key, count: items.length, items: items.slice(0, limit - total) });
    }
    total += items.length;
  }
  return { visible, remaining: Math.max(0, total - limit) };
}

const PAGE = 24;

/** Лимит общий для всех групп. Смена фильтра сбрасывает лимит,
 * а фоновое обновление данных сохраняет уже открытые страницы. */
export function GroupedList<T>({ groups, children, filterKey }: {
  filterKey: string;
  groups: ListGroup<T>[];
  children: (group: ListGroup<T> & { count: number }) => ReactNode;
}) {
  const [page, setPage] = useTabState("page", { filterKey, count: PAGE });
  const limit = page.filterKey === filterKey ? page.count : PAGE;
  if (page.filterKey !== filterKey) setPage({ filterKey, count: PAGE });
  const { visible, remaining } = visibleGroups(groups, limit);
  return (
    <>
      {visible.map(children)}
      {remaining > 0 && (
        <button
          type="button"
          onClick={() => setPage((p) => ({ filterKey, count: p.count + PAGE }))}
          className="flex w-full min-h-11 items-center justify-center rounded-xl border border-border px-3 text-sm font-medium hover:bg-accent"
        >
          Показать ещё {Math.min(PAGE, remaining)} из {remaining}
        </button>
      )}
    </>
  );
}
