import { describe, expect, it } from "vitest";
import { canDeleteIdea, changeIdea, deleteIdea, newIdea } from "./trip-ideas";

const ids = { tripId: "t", id: "i" };
const point = { ...ids, dayId: "d", lat: 0, lng: 12 };

describe("Идеи для поездки", () => {
  it("нормализует текст для сравнения и сохраняет регистр названия", () => {
    expect(newIdea({ tripId: "t", text: "  Музеи\u0306   Рима\n", comment: "  В пятницу " }))
      .toMatchObject({ text: "Музей Рима", key: "text:музей рима", comment: "В пятницу", url: null });
  });

  it("узнаёт одну ссылку под разными названиями и не выдаёт параметры в названии", () => {
    const url = "https://museum.example/?ticket=123";
    expect(newIdea({ tripId: "t", text: "https://MUSEUM.example:443?ticket=123" }))
      .toMatchObject({ text: "museum.example", url, key: "url:" + url });
    expect(newIdea({ tripId: "t", text: "Музей", url })).toMatchObject({ text: "Музей", key: "url:" + url });
  });

  it.each(["javascript:evil", "http://museum.example", "//museum.example", "https://u:p@museum.example",
    "https://", "https://museum.example\\@other", "https://a.example/ bad"])("отклоняет недопустимую ссылку %s", url => {
    expect(newIdea({ tripId: "t", text: "Музей", url })).toHaveProperty("error");
  });

  it("отклоняет пустые идеи, подмену автора, превышение длины и ссылку внутри названия", () => {
    for (const data of [{}, { text: " " }, { text: "x", authorId: "u" }, { text: "x".repeat(201) },
      { text: "x", comment: "x".repeat(1001) }, { text: "Музей https://museum.example/?token=secret" }]) {
      expect(newIdea({ tripId: "t", ...data })).toHaveProperty("error");
    }
  });

  it("различает снятие голоса и добавление с точкой, смешанные действия недопустимы", () => {
    expect(changeIdea({ ...ids, voted: false })).toMatchObject({ kind: "vote", voted: false });
    expect(changeIdea({ ...point, address: "  Центр " })).toMatchObject({ kind: "plan", address: "Центр" });
    for (const data of [{ ...ids, voted: 1 }, { ...point, voted: true }, { ...point, lng: 0 },
      { ...point, lat: -91 }, { ...point, lng: 181 }, { ...point, lat: "2" }, { ...point, lat: NaN }]) {
      expect(changeIdea(data)).toHaveProperty("error");
    }
  });

  it("проверяет право удаления и требует оба идентификатора", () => {
    expect(deleteIdea({ id: "i" })).toHaveProperty("error");
    expect(deleteIdea(ids)).toMatchObject({ kind: "remove" });
    expect(canDeleteIdea("member", "u", "u")).toBe(true);
    expect(canDeleteIdea("member", "u", "v")).toBe(false);
    expect(canDeleteIdea("owner", "u", null)).toBe(true);
    expect(canDeleteIdea("viewer", "u", "u")).toBe(false);
  });
});
