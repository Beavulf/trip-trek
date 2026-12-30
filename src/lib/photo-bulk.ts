import type { Photo } from "./types";

/** Панель действий и отправляемые запросы относятся к одной и той же выборке.
 * Фильтр мог скрыть часть отмеченных кадров, роль — смениться после долгого тапа. */
export function photoSelection(
  filtered: readonly Pick<Photo, "id" | "userId" | "isFavorite" | "hiddenFromPublic">[],
  selected: ReadonlySet<string>,
  role: string | null | undefined,
  userId: string,
) {
  const visible = role && role !== "viewer" && userId ? filtered.filter((p) => selected.has(p.id)) : [];
  const editable = role === "owner" ? visible : visible.filter((p) => p.userId === userId);
  return {
    ids: visible.map((p) => p.id),
    editableIds: editable.map((p) => p.id),
    allFavorite: visible.length > 0 && visible.every((p) => p.isFavorite),
    allHidden: editable.length > 0 && editable.every((p) => p.hiddenFromPublic),
  };
}

// Пачка мутаций галереи: ограниченная параллельность (сотни последовательных
// запросов медленно, неограниченных — шквал), итог делится на сделанные/упавшие.
export interface BulkResult {
  done: string[];
  failed: string[];
}

export async function runBulk(
  ids: string[],
  worker: (id: string) => Promise<unknown>,
  limit = 4,
): Promise<BulkResult> {
  const done: string[] = [];
  const failed: string[] = [];
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, ids.length) }, async () => {
    while (cursor < ids.length) {
      const id = ids[cursor++];
      try {
        await worker(id);
        done.push(id);
      } catch {
        failed.push(id);
      }
    }
  });
  await Promise.all(runners);
  return { done, failed };
}
