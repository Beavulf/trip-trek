import { NextRequest, NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PATCH } from "./route";
import { restoredTiming } from "./input";

const { auth, publish, transaction, query, update } = vi.hoisted(() => ({
  auth: vi.fn(), publish: vi.fn(), transaction: vi.fn(), query: vi.fn(), update: vi.fn(),
}));
vi.mock("@/lib/api-auth", () => ({ requireTripEditor: auth }));
vi.mock("@/lib/ws-bus", () => ({ publish }));
vi.mock("@/lib/db", () => ({ db: { $transaction: transaction } }));

const empty = { startMinute: null, durationMin: null, travelMin: null, fixed: false };
const timing = { startMinute: 0, durationMin: 45, travelMin: 0, fixed: true };
const old = { id: "p", order: 0, timeOfDay: null, status: "planned" };
const first = { ...old, ...empty };
const second = { ...first, id: "q", order: 1 };
const changed = { id: "p", ...timing };
const patch = (body: object = {}) => PATCH(new NextRequest("http://localhost/api/places/schedule", {
  method: "PATCH",
  body: JSON.stringify({ tripId: "t", dayId: "d", expected: [first, second], changes: [changed], ...body }),
}));

beforeEach(() => {
  vi.resetAllMocks();
  auth.mockResolvedValue({ user: { id: "u" } });
  transaction.mockImplementation((run) => run({ $queryRaw: query, place: { update } }));
  query.mockImplementation(async (sql: TemplateStringsArray) =>
    sql.join("").includes('FROM "Day"') ? [{ role: "member" }] : [first, second],
  );
});

describe("Сохранение расписания дня", () => {
  it("сверяет старую копию без времени по id независимо от порядка массива", async () => {
    const result = await patch({ expected: [second, old] });
    expect(await result.json()).toEqual({ ok: true });
    expect(update).toHaveBeenCalledExactlyOnceWith({ where: { id: "p", dayId: "d", tripId: "t" }, data: timing });
    expect(publish).toHaveBeenCalledExactlyOnceWith("t", "place:updated", { dayId: "d" }, "u");
  });

  it("публикует только одно событие на две точки и не публикует при отсутствии изменений", async () => {
    expect((await patch({ changes: [changed, { ...changed, id: "q" }] })).status).toBe(200);
    expect(update).toHaveBeenCalledTimes(2);
    expect((await patch({ changes: [{ ...empty, id: "p" }] })).status).toBe(200);
    expect(update).toHaveBeenCalledTimes(2);
    expect(publish).toHaveBeenCalledTimes(1);
  });

  it("при отмене не перезаписывает правки участника, сделанные после сохранения", async () => {
    const undo = { expected: [{ ...first, ...timing }, second], changes: [{ ...empty, id: "p" }] };
    query.mockResolvedValueOnce([{ role: "owner" }]).mockResolvedValueOnce([{ ...first, ...timing, durationMin: 30 }, second]);
    expect((await patch(undo)).status).toBe(409);
    expect(update).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
    query.mockResolvedValueOnce([{ role: "owner" }]).mockResolvedValueOnce(undo.expected);
    expect((await patch(undo)).status).toBe(200);
    expect(update).toHaveBeenCalledWith({ where: { id: "p", dayId: "d", tripId: "t" }, data: empty });
  });

  it("отклоняет изменения состава дня, порядка, слота, статуса и расписания соседей до первой записи", async () => {
    for (const expected of [
      [first], [first, second, { ...second, id: "other" }],
      ...[{ id: "other" }, { order: 3 }, { status: "visited" }, { timeOfDay: "evening" },
        { startMinute: 0 }, { durationMin: 1 }, { travelMin: 0 }].map((delta) => [first, { ...second, ...delta }]),
    ]) {
      expect((await patch({ expected })).status).toBe(409);
    }
    expect(update).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });

  it("отклоняет неполные строки, дубликаты, лишние поля и неверное время", async () => {
    for (const invalid of [
      { expected: [first, first] }, { changes: [changed, changed] }, { changes: [] },
      { changes: [{ id: "p", fixed: false }] },
      ...[{ id: "outside" }, { order: 3 }, { startMinute: null }, { startMinute: 1440 },
        { durationMin: 0 }, { durationMin: 1441 }, { travelMin: -1 }, { travelMin: 1.5 },
        { fixed: "false" }].map((delta) => ({ changes: [{ ...changed, ...delta }] })),
    ]) {
      expect((await patch(invalid)).status).toBe(400);
    }
    expect(transaction).not.toHaveBeenCalled();
  });

  it("проверяет доступ до записи и после ожидания блокировки", async () => {
    auth.mockResolvedValueOnce({ response: NextResponse.json({}, { status: 403 }) });
    expect((await patch()).status).toBe(403);
    expect(transaction).not.toHaveBeenCalled();
    query.mockResolvedValueOnce([{ role: "viewer" }]).mockResolvedValueOnce([]);
    expect((await patch()).status).toBe(403);
    expect((await patch()).status).toBe(404);
    expect(update).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });

  it("при взаимной блокировке просит пересмотреть расписание без публикации", async () => {
    transaction.mockRejectedValueOnce({ code: "P2034" }).mockRejectedValueOnce({ meta: { code: "40P01" } });
    expect((await patch()).status).toBe(409);
    expect((await patch()).status).toBe(409);
    expect(publish).not.toHaveBeenCalled();
  });

  it("восстанавливает из POST только поля расписания с теми же проверками, что у PATCH", () => {
    expect(restoredTiming.parse({ id: "p", name: "Парк" })).toEqual(empty);
    expect(restoredTiming.parse({ ...changed, order: 2 })).toEqual(timing);
    expect(restoredTiming.safeParse({ fixed: true }).success).toBe(false);
    expect(restoredTiming.safeParse({ startMinute: 1440 }).success).toBe(false);
  });
});
