import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HEAD, POST } from "./route";

const fake = vi.hoisted(() => ({
  editor: vi.fn(), place: vi.fn(), duplicate: vi.fn(), count: vi.fn(), locked: vi.fn(),
  write: vi.fn(), discard: vi.fn(), put: vi.fn(), publish: vi.fn(),
}));
vi.mock("@/lib/db", () => ({
  db: {
    day: { findFirst: async () => ({ id: "day" }) },
    place: { findFirst: fake.place },
    photo: { findFirst: fake.duplicate, count: fake.count },
    $transaction: (fn: (tx: unknown) => unknown) => fn({ $queryRaw: fake.locked, photo: { create: fake.write } }),
  },
}));
vi.mock("@/lib/api-auth", () => ({
  requireUser: async () => ({ user: { id: "me" } }),
  requireTripEditor: fake.editor,
}));
vi.mock("@/lib/ws-bus", () => ({ publish: fake.publish }));
vi.mock("@/lib/storage", () => ({ MAX_BYTES: { photo: 20 * 1024 * 1024 }, put: fake.put, remove: fake.discard }));
vi.mock("@/lib/disk-space", () => ({ diskLevel: () => "ok", readDiskSpaceCached: async () => null }));
vi.mock("@/lib/storage/root", () => ({ UPLOADS_ROOT: () => "" }));
vi.mock("@/lib/rate-limit", () => ({ limit: () => ({ ok: true }) }));
vi.mock("@/lib/photo-limits", () => ({ photoQuotaError: () => null }));

function request(method = "POST", userId = "me") {
  const body = new FormData();
  body.set("tripId", "trip");
  body.set("dayId", "day");
  body.set("placeId", "garden");
  body.set("file", new Blob(["test"]), "test.jpg");
  return new NextRequest("http://localhost/api/photos?tripId=trip", {
    method, headers: { "X-Upload-User": userId }, body: method === "HEAD" ? undefined : body,
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  fake.editor.mockResolvedValue({ user: { id: "me" } });
  fake.place.mockResolvedValue({ id: "garden" });
  fake.count.mockResolvedValue(0);
  fake.locked.mockResolvedValue([{ id: "row" }]);
  fake.put.mockResolvedValue({ url: "/photo.jpg", thumbUrl: "/thumb.jpg" });
  fake.discard.mockResolvedValue(undefined);
  fake.write.mockResolvedValue({ id: "photo" });
});

describe("загрузка фото к месту", () => {
  it("другая сессия не может продолжить очередь, даже если доступ к поездке есть у обоих", async () => {
    expect((await HEAD(request("HEAD", "other"))).status).toBe(401);
    expect((await POST(request("POST", "other"))).status).toBe(401);
    expect(fake.put).not.toHaveBeenCalled();
  });

  it("проверяет роль на обоих шагах", async () => {
    expect((await HEAD(request("HEAD"))).status).toBe(204);
    fake.editor.mockResolvedValue({ response: new Response(null, { status: 403 }) });
    expect((await HEAD(request("HEAD"))).status).toBe(403);
    expect((await POST(request())).status).toBe(403);
    expect(fake.put).not.toHaveBeenCalled();
  });

  it("не принимает место другого дня или поездки", async () => {
    fake.place.mockResolvedValue(null);
    expect((await POST(request())).status).toBe(400);
    expect(fake.place).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "garden", tripId: "trip", dayId: "day" } }));
    expect(fake.put).not.toHaveBeenCalled();
  });

  it("перепроверяет роль и место после записи файла, убирает лишние файлы без уведомления", async () => {
    fake.locked.mockResolvedValueOnce([]);
    expect((await POST(request())).status).toBe(403);
    fake.locked.mockResolvedValueOnce([{ id: "me" }]).mockResolvedValueOnce([]);
    expect((await POST(request())).status).toBe(400);
    expect(fake.write).not.toHaveBeenCalled();
    expect(fake.publish).not.toHaveBeenCalled();
    expect(fake.discard).toHaveBeenCalledTimes(4);
  });

  it("повтор без клиентского хеша узнаётся до проверки квоты, чужое место не присваивается", async () => {
    expect((await POST(request())).status).toBe(200);
    const saved = fake.write.mock.calls[0][0].data;
    expect(saved).toMatchObject({ placeId: "garden", dayId: "day", tripId: "trip", userId: "me" });
    expect(saved.contentHash).toMatch(/^[a-f0-9]{64}$/);
    fake.duplicate.mockResolvedValue({ id: "photo", placeId: "garden" });
    const retry = await POST(request());
    expect(retry.status).toBe(409);
    expect((await retry.json()).duplicateOf).toBe("photo");
    expect(fake.duplicate.mock.calls[1][0].where.contentHash).toBe(saved.contentHash);
    fake.duplicate.mockResolvedValue({ id: "photo", placeId: "other" });
    expect((await POST(request())).status).toBe(422);
    expect(fake.count).toHaveBeenCalledOnce();
    expect(fake.put).toHaveBeenCalledOnce();
    expect(fake.publish).toHaveBeenCalledOnce();
  });
});
