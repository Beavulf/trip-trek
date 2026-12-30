import { describe, expect, it } from "vitest";
import { orderedGroups, visibleGroups } from "./grouped-list";

describe("Постраничный список по группам", () => {
  const rows = Array.from({ length: 1000 }, (_, id) => ({
    id,
    city: id % 50 === 0 ? "Киото" : id % 2 ? "Нара" : "Осака",
  }));
  const group = (items: typeof rows) => orderedGroups(items, ["Токио", "Киото", "Осака"], (row) => row.city);

  it("соблюдает порядок маршрута и общий лимит, включая границу двух городов", () => {
    const groups = group(rows);
    expect(groups.map((g) => g.key)).toEqual(["Киото", "Осака", "Нара"]);
    const first = visibleGroups(groups, 24);
    expect(first.remaining).toBe(976);
    expect(first.visible.map((g) => [g.key, g.items.length, g.count])).toEqual([
      ["Киото", 20, 20], ["Осака", 4, 480],
    ]);
    const second = visibleGroups(groups, 48);
    expect(second.visible[1].items).toHaveLength(28);
    expect(second.visible[1].items.slice(0, 4)).toEqual(first.visible[1].items);
    const last = visibleGroups(groups, 1008);
    expect(last.remaining).toBe(0);
    expect(last.visible.flatMap((g) => g.items).sort((a, b) => a.id - b.id)).toEqual(rows);
  });

  it("учитывает вставки, удаления и смену результатов поиска без пустых секций", () => {
    const inserted = { id: 1001, city: "Киото" };
    const next = [inserted, ...rows.slice(1)];
    const { visible, remaining } = visibleGroups(group(next), 48);
    expect(visible[0].items[0]).toBe(inserted);
    expect(visible.flatMap((g) => g.items)).not.toContain(rows[0]);
    expect(remaining).toBe(952);
    expect(visibleGroups(group([rows[999]]), 24).visible[0].items).toEqual([rows[999]]);
    expect(visibleGroups(group([]), 24)).toEqual({ visible: [], remaining: 0 });
  });
});
