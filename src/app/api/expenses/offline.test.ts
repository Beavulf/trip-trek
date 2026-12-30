import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const api = vi.hoisted(() => ({
  findFirst: vi.fn(), create: vi.fn(), findDay: vi.fn(), members: vi.fn(), publish: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ db: {
  expense: { findFirst: api.findFirst, create: api.create },
  tripMember: { findMany: api.members },
  day: { findFirst: api.findDay },
  trip: { findUnique: async () => ({ currency: "USD" }) },
} }));
vi.mock("@/lib/api-auth", () => ({ requireTripEditor: async () => ({ user: { id: "buyer" } }) }));
vi.mock("@/lib/ws-bus", () => ({ publish: api.publish }));

const offlineId = "12345678-4321-4321-4321-abcdef123456";
const data = {
  tripId: "trip", paidById: "buyer", dayId: "day", splitWith: ["friend"],
  category: "other", amount: 12.75, description: "Метро",
};
const saved = {
  ...data, id: "accepted", splitWith: "friend", excludeSelf: false,
  settlementKey: "offline:buyer:" + offlineId, originalAmount: null, originalCurrency: null,
};
const send = (patch: Record<string, unknown> = {}) => POST(new NextRequest("http://localhost/api/expenses", {
  method: "POST", body: JSON.stringify({ ...data, offlineId, ...patch }),
}));

describe("отложенная отправка траты", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    api.findFirst.mockResolvedValue(null);
    api.findDay.mockResolvedValue({ id: "day" });
    api.members.mockResolvedValue([{userId:"buyer"},{userId:"friend"}]);
    api.create.mockResolvedValue(saved);
  });

  it("при потере ответа подтверждает ту же трату, даже если друг успел выйти", async () => {
    expect((await send()).status).toBe(200);
    api.findFirst.mockResolvedValue(saved);
    api.members.mockResolvedValue([{ userId: "buyer" }]);
    expect(await (await send()).json()).toEqual(saved);
    expect(api.create).toHaveBeenCalledTimes(1);
    expect(api.publish).toHaveBeenCalledTimes(1);
  });

  it("повтор после удаления дня учитывает обнуление связи в базе", async () => {
    api.findFirst.mockResolvedValue({ ...saved, dayId: null });
    expect((await send()).status).toBe(409);
    api.findDay.mockResolvedValue(null);
    expect((await send()).status).toBe(200);
    expect(api.create).not.toHaveBeenCalled();
  });

  it("два окна получили одну и ту же запись при конфликте уникального ключа", async () => {
    api.findFirst.mockResolvedValueOnce(null).mockResolvedValue(saved);
    api.create.mockRejectedValue({ code: "P2002" });
    expect(await (await send()).json()).toEqual(saved);
    expect(api.publish).not.toHaveBeenCalled();
  });

  it("различает изменение тела, отказ по участнику и отказ по дню", async () => {
    api.findFirst.mockResolvedValueOnce(saved);
    expect((await send({amount:20})).status).toBe(409);
    api.members.mockResolvedValue([{userId:"buyer"}]);
    expect(await (await send()).json()).toMatchObject({offlineIssue:"members"});
    api.findDay.mockResolvedValue(null);
    expect(await (await send()).json()).toMatchObject({offlineIssue:"day"});
    expect(api.create).not.toHaveBeenCalled();
  });

  it("чужой плательщик не может подтвердить или получить трату", async () => {
    expect((await send({paidById:"friend"})).status).toBe(400);
    expect(api.findFirst).not.toHaveBeenCalled();
  });
});
