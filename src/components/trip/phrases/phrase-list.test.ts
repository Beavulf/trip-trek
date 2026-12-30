import { describe, expect, it } from "vitest";
import { phraseList } from "./phrase-list";
import { visibleGroups } from "../grouped-list";

describe("Разговорник", () => {
  const base = { langFilter: "all", favOnly: false, category: "all", query: "" };
  const rows = Array.from({ length: 1000 }, (_, i) => ({
    id: String(i), ru: "Адрес " + i, cn: "Address " + i, order: i,
    category: i === 999 ? "new" : i % 2 ? "food" : "basics",
    language: i % 3 ? "en" : "zh", pinyin: i === 999 ? "nǐ hǎo" : "", favorite: i % 9 === 0,
  }));

  it("порядок листания совпадает с видимыми группами и включает новые категории", () => {
    const { filtered, groups, counts } = phraseList(rows, base);
    expect(filtered).toHaveLength(1000);
    expect(counts.get("all")).toBe(1000);
    expect(counts.get("food")).toBe(499);
    expect(filtered.slice(499, 501)).toEqual([rows[998], rows[1]]);
    expect(filtered.at(-1)).toBe(rows[999]);
    expect(visibleGroups(groups, 504).visible.flatMap((g) => g.items)).toEqual(filtered.slice(0, 504));
    const after = phraseList([rows[998], ...rows.slice(0, 998)], base);
    expect(after.filtered.findIndex((p) => p.id === "998")).toBe(0);
    expect(after.filtered.findIndex((p) => p.id === "999")).toBe(-1);
  });

  it("поиск за пределами первой страницы учитывает язык и избранное, проверяет все разделы", () => {
    const search = { ...base, langFilter: "zh", favOnly: true, category: "food" };
    for (const query of [" NI HAO ", "Адрес 999", "address 999"]) {
      expect(phraseList(rows, { ...search, query }).filtered).toEqual([rows[999]]);
    }
    expect(phraseList(rows, { ...search, langFilter: "en", query: "ni hao" }).filtered).toEqual([]);
    expect(phraseList(rows, { ...search, query: "Адрес 996" }).filtered).toEqual([]);
    const reset = phraseList(rows, search);
    expect(reset.filtered).toEqual(rows.filter((p) => p.favorite && p.language === "zh" && p.category === "food"));
    expect(reset.counts.get("all")).toEqual(rows.filter((p) => p.favorite && p.language === "zh").length);
  });
});
