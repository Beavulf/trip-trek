import { describe, expect, it } from "vitest";
import { photoSelection, runBulk } from "./photo-bulk";

describe("массовые действия после фильтра и смены роли", () => {
  const selected = new Set(["mine", "friend", "filtered-out"]);
  const visible = [
    { id: "mine", userId: "me", isFavorite: true, hiddenFromPublic: true },
    { id: "friend", userId: "other", isFavorite: false, hiddenFromPublic: false },
  ];

  it("выбранные вне фильтра не удаляются, участник меняет видимость только своих фото", () => {
    expect(photoSelection(visible, selected, "member", "me")).toEqual({
      ids: ["mine", "friend"], editableIds: ["mine"], allFavorite: false, allHidden: true,
    });
    expect(photoSelection(visible, selected, "owner", "me").editableIds).toEqual(["mine", "friend"]);
  });
  it.each(["viewer", null])("роль %s не может изменять фото", (role) => {
    expect(photoSelection(visible, selected, role, "me")).toMatchObject({ ids: [], editableIds: [] });
  });
});

describe("runBulk", () => {
  it("делит на успешные и упавшие", async () => {
    const r = await runBulk(["a", "b", "c"], async (id) => {
      if (id === "b") throw new Error("403");
    });
    expect(r.done).toEqual(["a", "c"]);
    expect(r.failed).toEqual(["b"]);
  });

  it("держит не больше limit параллельных задач", async () => {
    let inFlight = 0;
    let peak = 0;
    await runBulk(["1", "2", "3", "4", "5"], async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight -= 1;
    }, 2);
    expect(peak).toBe(2);
  });

  it("пустой список — пустой результат", async () => {
    expect(await runBulk([], async () => {})).toEqual({ done: [], failed: [] });
  });
});
