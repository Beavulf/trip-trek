import { NextRequest, NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PATCH } from "./route";

const { auth, publish, findUnique, update } = vi.hoisted(() => ({
  auth: vi.fn(), publish: vi.fn(), findUnique: vi.fn(), update: vi.fn(),
}));
vi.mock("@/lib/api-auth", () => ({ requireTripEditor: auth }));
vi.mock("@/lib/ws-bus", () => ({ publish }));
vi.mock("@/lib/db", () => ({
  db: { place: { findUnique, update }, user: { findUnique: async () => ({ name: "Автор" }) } },
}));

const patch = (body: object) => PATCH(
  new NextRequest("http://localhost/api/places/p", { method: "PATCH", body: JSON.stringify(body) }),
  { params: Promise.resolve({ id: "p" }) },
);

beforeEach(() => {
  vi.resetAllMocks();
  auth.mockResolvedValue({ user: { id: "u" } });
  const row: Record<string, unknown> = { id: "p", tripId: "t", name: "Музей", notes: null };
  findUnique.mockImplementation(async () => ({ ...row }));
  update.mockImplementation(async ({ where, data }) => {
    if (Object.keys(where).some((k) => row[k] !== where[k])) throw { code: "P2025" };
    return { ...Object.assign(row, data) };
  });
});

describe("PATCH места при параллельных правках", () => {
  it("только один из двух авторов меняет заметку, второй получает текущий текст без повтора WS", async () => {
    const results = await Promise.all(["Первая", "Вторая"].map((notes) => patch({ notes, expected: { notes: null } })));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const saved = await results.find((r) => r.ok)!.json();
    const conflict = await results.find((r) => r.status === 409)!.json();
    expect(conflict.current).toEqual(saved);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith({ where: { id: "p", tripId: "t", notes: null }, data: { notes: saved.notes } });
    expect((await patch({ notes: "Общее", expected: { notes: saved.notes } })).status).toBe(200);
  });

  it("разрешает независимые изменения и прежние запросы без expected", async () => {
    expect((await patch({ name: "Парк", expected: { name: "Музей" } })).status).toBe(200);
    expect(await (await patch({ notes: "Открыт", expected: { notes: null } })).json())
      .toMatchObject({ name: "Парк", notes: "Открыт" });
    expect((await patch({ rating: 5 })).status).toBe(200);
    expect(publish).toHaveBeenCalledTimes(3);
  });

  it("не пропускает условия Prisma, посторонние и пропущенные поля, половину координат", async () => {
    for (const expected of [null, {}, { name: null }, { notes: null, id: "p" }, { notes: { not: "текст" } }]) {
      expect((await patch({ notes: "Новое", expected })).status).toBe(400);
    }
    expect((await patch({ lat: 1, expected: { lat: 2 } })).status).toBe(400);
    expect(update).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });

  it("если запись удалена перед UPDATE, отвечает 404 без публикации", async () => {
    findUnique.mockResolvedValueOnce({ tripId: "t" }).mockResolvedValueOnce(null);
    update.mockRejectedValueOnce({ code: "P2025" });
    expect((await patch({ notes: "Новое", expected: { notes: null } })).status).toBe(404);
    expect(publish).not.toHaveBeenCalled();
  });

  it("не раскрывает текущую версию зрителю", async () => {
    auth.mockResolvedValueOnce({ response: NextResponse.json({}, { status: 403 }) });
    expect((await patch({ name: "Парк", expected: { name: "Иное" } })).status).toBe(403);
    expect(update).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });
});
