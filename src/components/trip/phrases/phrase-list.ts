import type { Phrase } from "@/hooks/trip/use-phrases";
import { orderedGroups } from "../grouped-list";
import { BROWSE_CATEGORIES } from "./constants";
import { stripDiacritics } from "./shared";

const categoryOrder = BROWSE_CATEGORIES.map((c) => c.key);

/** Фильтры и полноэкранный просмотр работают по всей выборке, независимо от числа карточек в DOM. */
export function phraseList(
  phrases: Phrase[],
  { category, query, langFilter, favOnly }: { category: string; query: string; langFilter: string; favOnly: boolean }
) {
  const term = stripDiacritics(query.trim());
  const grouped = !term && category === "all";
  const counts = new Map<string, number>();
  const matches: Phrase[] = [];
  let total = 0;
  for (const p of phrases) {
    if (langFilter !== "all" && (p.language || "") !== langFilter) continue;
    if (favOnly && !p.favorite) continue;
    total++;
    counts.set(p.category, (counts.get(p.category) ?? 0) + 1);
    if (term) {
      if (![p.ru, p.cn, p.pinyin].some((s) => stripDiacritics(s).includes(term))) continue;
    } else if (category !== "all" && p.category !== category) continue;
    matches.push(p);
  }
  counts.set("all", total);
  const groups = grouped
    ? orderedGroups(matches, categoryOrder, (p) => p.category)
    : [{ key: "all", items: matches }];
  // Порядок свайпов совпадает с видимым списком, в том числе на границах разделов.
  return { counts, groups, grouped, filtered: grouped ? groups.flatMap((g) => g.items) : matches };
}
