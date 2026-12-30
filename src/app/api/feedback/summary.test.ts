import { NextRequest, NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET as adminStats } from "../admin/stats/route";
import { GET as mine } from "./mine/route";

const fake = vi.hoisted(() => ({
  requireUser: vi.fn(), requireAdmin: vi.fn(), count: vi.fn(), findMany: vi.fn(),
}));
vi.mock("@/lib/api-auth", () => ({ requireUser: fake.requireUser, requireAdmin: fake.requireAdmin }));
// Любая попытка собрать полную сводку или предпросмотр вместо счётчика провалит тест.
vi.mock("@/lib/db", () => ({ db: { feedback: { count: fake.count, findMany: fake.findMany } } }));

const adminBadge = () => adminStats(new NextRequest("http://localhost/api/admin/stats?summary=feedback"));
const userBadge = () => mine(new NextRequest("http://localhost/api/feedback/mine?summary=1"));

beforeEach(() => {
  vi.resetAllMocks();
  fake.requireAdmin.mockResolvedValue({ user: { id: "admin" }, response: null });
  fake.requireUser.mockResolvedValue({ user: { id: "author" }, response: null });
});

describe("Счётчики обратной связи в шапке", () => {
  it("соблюдает отказы доступа до запроса к обращениям", async () => {
    fake.requireAdmin.mockResolvedValueOnce({ response: NextResponse.json({}, { status: 403 }) });
    fake.requireUser.mockResolvedValueOnce({ response: NextResponse.json({}, { status: 401 }) });
    expect((await adminBadge()).status).toBe(403);
    expect((await userBadge()).status).toBe(401);
    expect(fake.count).not.toHaveBeenCalled();
    expect(fake.findMany).not.toHaveBeenCalled();
  });

  it("администратору отдаёт только число новых обращений", async () => {
    fake.count.mockResolvedValue(3);
    expect(await (await adminBadge()).json()).toEqual({ feedback: { new: 3 } });
    expect(fake.count).toHaveBeenCalledExactlyOnceWith({ where: { status: "new" } });
    expect(fake.findMany).not.toHaveBeenCalled();
  });

  it("берёт только даты из последних 30 своих обращений и учитывает строго более свежие ответы", async () => {
    const messages = [{ createdAt: new Date(5000) }];
    fake.findMany.mockResolvedValue([
      { userSeenAt: null, messages: [] },
      { userSeenAt: null, messages },
      { userSeenAt: new Date(4999), messages },
      { userSeenAt: new Date(5000), messages },
      { userSeenAt: new Date(5001), messages },
    ]);
    expect(await (await userBadge()).json()).toEqual({ unread: 2 });
    expect(fake.findMany).toHaveBeenCalledExactlyOnceWith({
      where: { userId: "author" },
      orderBy: { lastActivityAt: "desc" },
      take: 30,
      select: {
        userSeenAt: true,
        messages: {
          where: { author: "admin" },
          orderBy: { createdAt: "desc" },
          take: 1,
          select: { createdAt: true },
        },
      },
    });
  });
});
