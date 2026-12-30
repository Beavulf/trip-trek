import { NextRequest, NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET, DELETE } from "./route";

const { auth, device } = vi.hoisted(() => ({
  auth: vi.fn(),
  device: { findFirst: vi.fn(), findUnique: vi.fn(), deleteMany: vi.fn() },
}));
vi.mock("@/lib/api-auth", () => ({ requireUser: auth }));
vi.mock("@/lib/db", () => ({ db: { pushSubscription: device } }));

const endpoint = "https://push.example.test/device";
function request(method = "GET", id = endpoint, query = "") {
  return new NextRequest("https://local.test/api/push/subscribe" + query,
    { method, headers: id ? { "X-Push-Endpoint": id } : {} });
}

beforeEach(() => {
  vi.resetAllMocks();
  auth.mockResolvedValue({ user: { id: "alice" }, response: null });
});

describe("Серверная проверка подписки устройства", () => {
  it("требует авторизацию для чтения и отписки", async () => {
    auth.mockResolvedValue({ user: null, response: NextResponse.json({}, { status: 401 }) });
    expect((await GET(request())).status).toBe(401);
    expect((await DELETE(request("DELETE"))).status).toBe(401);
    expect(device.findFirst).not.toHaveBeenCalled();
    expect(device.deleteMany).not.toHaveBeenCalled();
  });
  it("возвращает только состояние для владельца и этого устройства", async () => {
    device.findFirst.mockResolvedValueOnce({ id: "1" }).mockResolvedValueOnce(null);
    const own = await GET(request());
    expect(await own.json()).toEqual({ subscribed: true });
    expect(own.headers.get("cache-control")).toContain("no-store");
    expect(device.findFirst).toHaveBeenCalledWith({ where: { userId: "alice", endpoint }, select: { id: true } });
    expect(await (await GET(request())).json()).toEqual({ subscribed: false });
  });
  it("без указания устройства не задевает все адреса", async () => {
    expect((await DELETE(request("DELETE", ""))).status).toBe(400);
    expect((await GET(request("GET", ""))).status).toBe(400);
    expect(device.deleteMany).not.toHaveBeenCalled();
  });
  it("удаляет только собственный адрес, даже если в URL остался all=1", async () => {
    device.deleteMany.mockResolvedValue({ count: 1 });
    expect((await DELETE(request("DELETE", endpoint, "?all=1"))).status).toBe(200);
    expect(device.deleteMany).toHaveBeenCalledExactlyOnceWith({ where: { userId: "alice", endpoint } });
  });
  it("возвращает 403 при чужой подписке и допускает повтор на уже удалённой", async () => {
    device.deleteMany.mockResolvedValue({ count: 0 });
    device.findUnique.mockResolvedValueOnce({ userId: "bob" }).mockResolvedValueOnce(null);
    expect((await DELETE(request("DELETE"))).status).toBe(403);
    expect((await DELETE(request("DELETE"))).status).toBe(200);
  });
  it("не объявляет отключение успешным при отказе базы", async () => {
    device.deleteMany.mockRejectedValue(new Error("offline"));
    expect((await DELETE(request("DELETE"))).status).toBe(503);
  });
});
