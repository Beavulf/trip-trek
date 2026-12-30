import { NextRequest, NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const api = vi.hoisted(() => ({
  guard: vi.fn(), lock: vi.fn(), publish: vi.fn(),
  tx: { expense: { findMany: vi.fn(), createMany: vi.fn(), count: vi.fn() }, day: { findFirst: vi.fn() } },
}));
vi.mock("@/lib/api-auth", () => ({ requireTripEditor: api.guard }));
vi.mock("@/lib/trip-members", () => ({ withTripMembers: api.lock }));
vi.mock("@/lib/ws-bus", () => ({ publish: api.publish }));

const members = [
  { role: "owner", userId: "author" }, { role: "member", userId: "friend" }, { role: "viewer", userId: "guest" },
];
const receipt = {
  tripId: "trip", userId: "author", paidById: "friend", dayId: "day", receiptId: "73507953-ce7f-4fa2-bbf3-606caab32733",
  category: "food", currency: "USD", totalCents: 300, totalUsdCents: 300,
  items: [{ name: "А", cents: 100, people: ["author"] }, { name: "Б", cents: 200, people: ["author", "friend"] }],
};
const send = (patch: Record<string, unknown> = {}) => POST(new NextRequest("https://example.test/api/expenses/receipt", {
  method: "POST", body: JSON.stringify({ ...receipt, ...patch }),
}));

describe("POST /api/expenses/receipt", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    api.guard.mockResolvedValue({ user: { id: "author", name: "Автор" }, response: null });
    api.lock.mockImplementation((_id, run) => run(api.tx, members));
    api.tx.expense.findMany.mockResolvedValue([]);
    api.tx.expense.count.mockResolvedValue(0);
    api.tx.day.findFirst.mockResolvedValue({ id: "day" });
  });
  it("записывает все позиции одним запросом, повтор после потери ответа не дублирует траты и событие", async () => {
    expect(await (await send()).json()).toEqual({ saved: 2, repeated: false });
    const rows = api.tx.expense.createMany.mock.calls[0][0].data;
    expect(rows[0]).toMatchObject({ tripId: "trip", paidById: "friend", splitWith: "author", excludeSelf: true, amount: 1 });
    expect(rows[1]).toMatchObject({ splitWith: "author", excludeSelf: false, amount: 2 });
    api.tx.expense.findMany.mockResolvedValue(rows);
    expect(await (await send()).json()).toEqual({ saved: 2, repeated: true });
    expect((await send({ category: "other" })).status).toBe(409);
    api.tx.expense.findMany.mockResolvedValue(rows.slice(1));
    expect((await send()).status).toBe(409);
    expect(api.tx.expense.createMany).toHaveBeenCalledOnce();
    expect(api.publish).toHaveBeenCalledOnce();
  });
  it("при смене аккаунта и отзыве прав не пишет даже при прежнем успешном ответе гарда", async () => {
    expect((await send({ userId: "friend" })).status).toBe(403);
    api.guard.mockResolvedValueOnce({ response: NextResponse.json({}, { status: 403 }) });
    expect((await send()).status).toBe(403);
    api.lock.mockImplementationOnce((_id, run) => run(api.tx, members.slice(1)));
    expect((await send()).status).toBe(403);
    expect(api.tx.expense.createMany).not.toHaveBeenCalled();
  });
  it("полностью отклоняет чек со зрителем, чужим участником, чужим днём или неверным итогом", async () => {
    for (const id of ["guest", "outside"]) {
      expect((await send({ paidById: id })).status).toBe(400);
      expect((await send({ items: [receipt.items[0], { ...receipt.items[1], people: [id] }] })).status).toBe(400);
    }
    expect((await send({ totalCents: 301, totalUsdCents: 301 })).status).toBe(400);
    api.tx.day.findFirst.mockResolvedValueOnce(null);
    expect((await send({ dayId: "foreign" })).status).toBe(400);
    expect(api.tx.day.findFirst).toHaveBeenLastCalledWith({ where: { tripId: "trip", id: "foreign" }, select: { id: true } });
    expect(api.tx.expense.createMany).not.toHaveBeenCalled();
    expect(api.publish).not.toHaveBeenCalled();
  });
});
