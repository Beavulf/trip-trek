import { describe, expect, it } from "vitest";
import { buildMemories, routeTrace } from "./memories";
import type { Day, JournalEntry, Photo, Place } from "./types";

const today = "2028-03-01";
const place = (id: string, lat = 51.123456, lng = 12.654321, props: Partial<Place> = {}) => ({
  id, name: "Парк", lat, lng, timeOfDay: null, status: "visited", notes: "private", ...props,
} as Place);
const day = (dayNumber: number, places: Place[] = [], date = "2027-03-01T00:00:00.000Z"): Day => ({
  id: "d" + dayNumber, dayNumber, date, city: "Город", title: "Прогулка", places, photos: [],
  cityKey: "test", summary: null, accentColor: null,
});
const photo = (id: string, props: Partial<Photo> = {}) => ({
  id, dayId: "d1", url: "/uploads/" + id + ".jpg", thumbUrl: null, takenAt: "2027-03-01T17:00:00Z",
  caption: null, isFavorite: false, address: "private", userId: "private", ...props,
} as Photo);
const entry = (id: string, content = "  На набережной  ") => ({
  id, dayId: "d2", createdAt: "2027-03-01T13:00:00Z", content, mood: "😊", userId: "private",
} as JournalEntry);

describe("Воспоминания по дням", () => {
  it("оставляет непустые главы и упорядочивает дни, места и снимки без изменения исходников", () => {
    const days = [
      day(4, [place("evening", 2, 2, { timeOfDay: "evening" }), place("morning", 1, 1, { timeOfDay: "morning" })]),
      day(2), day(1), day(3, [place("todo", 1, 2, { status: "planned" }), place("now", 3, 5, { status: "current" })]),
    ];
    const photos = [photo("late"), photo("early", { takenAt: "2027-03-01T08:00:00Z" }), photo("late"), photo("other", { dayId: "d5" })];
    const result = buildMemories(days, photos, [entry("j"), entry("tmp-1"), entry("blank","  ")], today);
    expect(result.map(item => item.dayNumber)).toEqual([1, 2, 4]);
    expect(result[0].photos.map(p => p.id)).toEqual(["early", "late"]);
    expect(result[1].journals).toEqual([{ id: "j", content: "На набережной", mood: "😊" }]);
    expect(result[2].places.map(p => p.id)).toEqual(["morning", "evening"]);
    expect(days[0].places[0].id).toBe("evening");
    expect(photos[0].id).toBe("late");
    expect(routeTrace(result).map(p => p.chapter)).toEqual([2, 2]);
    expect(JSON.stringify(result)).not.toContain("private");
  });

  it("сверяет календарный год и точную дату, без сдвига високосного дня", () => {
    const days = ["2027-03-01T00:00:00Z", "2027-03-02", "2026-03-01", "2028-03-01", "2024-02-29", "2027-02-29"]
      .map((date, index) => day(index + 1, [place("p" + index)], date));
    const chapters = buildMemories(days, [], [], today);
    expect(chapters[0].date).toBe("2027-03-01");
    expect(chapters.map(c => c.anniversary)).toEqual([true, false, false, false, false, false]);
    for (const date of ["2025-02-28", "2025-03-01", "2028-02-29", "не дата"]) {
      expect(buildMemories(days, [], [], date).some(c => c.anniversary)).toBe(false);
    }
  });

  it("исключает скрытые и локальные кадры, чужие адреса и подозрительные миниатюры", () => {
    const bad = ["blob:local", "data:image/jpeg;base64,abc", "https://x.test/file.jpg", "//x.test/a.jpg",
      "/uploads/../a.jpg", "/uploads/a.jpg?token=1", "/uploads/%2e.jpg", "/uploads/feedback/a.jpg",
      "/uploads/file.svg", "/uploads/avatars/a.jpg", "/uploads/food-a.jpg", "/uploads/a.jpg#private"];
    const hidden = photo("secret", { hiddenFromPublic: true, thumbUrl: "/uploads/s-thumb.jpg" });
    const photos = [...bad.map((url,i) => photo("bad" + i, { url })), hidden, photo("secret"), photo("dup", { url: hidden.url }),
      photo("pending-1"), photo("local-2"), photo("tmp-3"), { ...photo("a"), pending: true }];
    expect(buildMemories([day(1)], photos, [], today)).toEqual([]);
    const safe = buildMemories([day(1)], [
      hidden, photo("a", { thumbUrl: "https://x.test/file.jpg" }), photo("b", { thumbUrl: hidden.thumbUrl }),
      photo("c", { thumbUrl: "/uploads/c-thumb.jpg" }),
    ], [], today);
    expect(safe[0].photos.map(p => p.thumbUrl)).toEqual([null, null, "/uploads/c-thumb.jpg"]);
  });
});

describe("Схема пройденного маршрута", () => {
  it("центрирует единственную точку и отбрасывает неверные координаты без потери названий", () => {
    const points = [place("zero", 0, 0), place("bad", NaN, 33), place("outside", 92, 0), place("real")];
    const chapters = buildMemories([day(1, points)], [], [], today);
    expect(chapters[0].places).toHaveLength(4);
    expect(routeTrace(chapters)).toEqual([{ x: 160, y: 52, chapter: 0 }]);
    expect(routeTrace([])).toEqual([]);
    expect(JSON.stringify(chapters)).not.toMatch(/51\.123456|12\.654321|lat|lng/);
  });

  it("проходит через линию перемены дат коротким путём и сохраняет поля полотна", () => {
    const chapters = buildMemories([day(1, [place("a", 0, 179), place("b", 0, -180)]), day(2, [place("c", 0, -179)])], [], [], today);
    expect(routeTrace(chapters)).toEqual([
      { x: 10, y: 52, chapter: 0 }, { x: 160, y: 52, chapter: 0 }, { x: 310, y: 52, chapter: 1 },
    ]);
  });

  it("рисует север сверху и учитывает сужение параллелей на высокой широте", () => {
    const chapters = buildMemories([day(1, [place("a", 59, 0), place("b", 61, 2)])], [], [], today);
    expect(routeTrace(chapters)).toEqual([{ x: 139, y: 94, chapter: 0 }, { x: 181, y: 10, chapter: 0 }]);
    const poles = buildMemories([day(1, [place("a", 90, 0), place("b", 90, 120)])], [], [], today);
    expect(routeTrace(poles).every(p => p.x === 160 && p.y === 52)).toBe(true);
  });
});
