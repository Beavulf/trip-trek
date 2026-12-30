// Только изолированный Postgres после миграций (SPLIT_TEST_DATABASE_URL).
import { randomBytes } from "node:crypto";
import jwt from "jsonwebtoken";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/ws-bus", () => ({ publish: vi.fn(), evictUserFromTrip: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifyUser: vi.fn() }));

const database = process.env.SPLIT_TEST_DATABASE_URL;

describe.skipIf(!database)("Поездка, чат и публичная ссылка на Postgres", () => {
  const secret = randomBytes(32).toString("hex");
  const accounts: string[] = [];
  const trips: string[] = [];
  let db: typeof import("@/lib/db").db;
  let members: typeof import("./[id]/route");
  let budget: typeof import("../trips/[tripId]/members/[memberId]/route");
  let board: typeof import("../board/route");
  let share: typeof import("../trip/share/route");
  let photos: typeof import("../../p/[token]/photos/route");
  let zip: typeof import("../../p/[token]/photos.zip/route");
  let image: typeof import("../../p/[token]/image/[photoId]/route");
  let limits: typeof import("@/lib/app-config");

  beforeAll(async () => {
    process.env.DATABASE_URL = database!;
    process.env.NEXTAUTH_SECRET = secret;
    ({ db } = await import("@/lib/db"));
    members = await import("./[id]/route");
    budget = await import("../trips/[tripId]/members/[memberId]/route");
    board = await import("../board/route");
    share = await import("../trip/share/route");
    photos = await import("../../p/[token]/photos/route");
    zip = await import("../../p/[token]/photos.zip/route");
    image = await import("../../p/[token]/image/[photoId]/route");
    limits = await import("@/lib/app-config");
  });

  afterAll(async () => {
    await db?.trip.deleteMany({ where: { id: { in: trips } } });
    await db?.user.deleteMany({ where: { id: { in: accounts } } });
    await db?.$disconnect();
  });

  function req(userId: string, tripId: string, method: string, body?: unknown) {
    return new NextRequest("http://localhost/api/test?tripId=" + tripId, {
      method,
      headers: {
        cookie: "next-auth.session-token=" + jwt.sign({ id: userId, name: "Тест", email: "fixture@example.test" }, secret, { expiresIn: "1h" }),
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
  }

  async function create(roles: string[]) {
    const list: { role: string; displayName: string; userId: string }[] = [];
    for (const role of roles) {
      const { id } = await db.user.create({
        data: { name: role, email: randomBytes(12).toString("hex") + "@sharing.test", password: "x" },
      });
      accounts.push(id);
      list.push({ role, displayName: role, userId: id });
    }
    const { id } = await db.trip.create({
      data: { title: "Тестовая поездка", startDate: new Date(), members: { create: list } },
    });
    trips.push(id);
    return {
      tripId: id,
      users: list.map((m) => m.userId),
      patch: (actor: string, target: string, data: object) =>
        members.PATCH(req(actor, id, "PATCH", data), { params: Promise.resolve({ id: target }) }),
    };
  }

  it("обновление по userId проверяет реального владельца записи, оба варианта PATCH блокируют зрителя", async () => {
    const { tripId, users: [owner, editor, viewer], patch } = await create(["owner", "member", "viewer"]);
    expect((await patch(editor, owner, { budget: 4 })).status).toBe(403);
    expect((await patch(editor, editor, { budget: 4 })).status).toBe(200);
    expect((await patch(viewer, viewer, { budget: 4 })).status).toBe(403);
    expect((await budget.PATCH(req(viewer, tripId, "PATCH", { budget: 4 }), { params: Promise.resolve({ tripId, memberId: viewer }) })).status).toBe(403);
    expect((await board.GET(req(viewer, tripId, "GET"))).status).toBe(200);
    expect((await board.POST(req(viewer, tripId, "POST", { tripId, content: "Текст" }))).status).toBe(403);
    expect((await share.GET(req(viewer, tripId, "GET"))).status).toBe(403);
    expect((await share.POST(req(editor, tripId, "POST", { tripId, enabled: true }))).status).toBe(403);
  });

  it("закрытые настройки приглашений не попадают в список, детали и ответ бюджета", async () => {
    const { tripId, users: [owner, editor, viewer], patch } = await create(["owner", "member", "viewer"]);
    const tripsApi = await import("../trips/route");
    const detailApi = await import("../trips/[tripId]/route");
    const tripApi = await import("../trip/route");
    const budget = await import("../trip/budget/route");
    const getCode = async () => (await db.trip.findUniqueOrThrow({ where: { id: tripId } })).inviteCode;
    const update = (id: string, data: object) => tripApi.PATCH(req(id, tripId, "PATCH", data));
    const list = async (id: string) => (await (await tripsApi.GET(req(id, tripId, "GET"))).json())[0];
    await share.POST(req(owner, tripId, "POST", { tripId, enabled: true }));
    const first = await getCode();
    expect((await list(editor)).inviteCode).toBe(first);
    const viewerTrip = await list(viewer);
    expect(viewerTrip.inviteCode).toBeNull();
    expect(viewerTrip).not.toHaveProperty("shareToken");
    const detail = await detailApi.GET(req(viewer, tripId, "GET"), { params: Promise.resolve({ tripId }) });
    const data = await detail.json();
    expect(data).not.toHaveProperty("shareToken");
    expect(data).not.toHaveProperty("inviteCode");
    expect((await update(editor, { rotateInvite: true })).status).toBe(403);
    expect((await update(owner, { allowMemberInvites: false })).status).toBe(200);
    const locked = await getCode();
    expect(locked).not.toBe(first);
    expect((await list(editor)).inviteCode).toBeNull();
    const result = await budget.PATCH(req(editor, tripId, "PATCH", { tripId, totalBudget: 10 }));
    expect(result.status).toBe(200);
    const change = await result.json();
    expect(change).not.toHaveProperty("shareToken");
    expect(change).not.toHaveProperty("inviteCode");
    await update(owner, { rotateInvite: true });
    const rotated = await getCode();
    expect(rotated).not.toBe(locked);
    await update(owner, { allowMemberInvites: true });
    expect((await patch(owner, editor, { role: "viewer" })).status).toBe(200);
    expect(await getCode()).not.toBe(rotated);
  });

  it("нельзя понизить себя и оставить поездку без владельца, при двух передачах побеждает одна", async () => {
    const { tripId, users: [owner, a, b], patch } = await create(["owner", "member", "member"]);
    expect((await patch(owner, owner, { role: "member" })).status).toBe(400);
    const results = await Promise.all([a, b].map((id) => patch(owner, id, { role: "owner" })));
    expect(results.map((r) => r.status).sort()).toEqual([200, 403]);
    expect(await db.tripMember.count({ where: { tripId, role: "owner" } })).toBe(1);
  });

  it("два зрителя не могут занять одно последнее место", async () => {
    const { maxMembers } = await limits.getPlanLimits();
    const { tripId, users: [owner, a, b], patch } = await create(["owner", "viewer", "viewer", ...Array(maxMembers - 2).fill("member")]);
    const results = await Promise.all([a, b].map((id) => patch(owner, id, { role: "member" })));
    expect(results.map((r) => r.status).sort()).toEqual([200, 403]);
    expect(await db.tripMember.count({ where: { tripId, role: { not: "viewer" } } })).toBe(maxMembers);
  });

  it("в чате остаётся самое свежее сообщение и обе одновременные реакции", async () => {
    const { tripId, users: [owner, editor] } = await create(["owner", "member"]);
    await db.boardMessage.createMany({
      data: Array.from({ length: 1000 }, (_, i) => ({ tripId, content: String(i), createdAt: new Date(2020, 0, 1) })),
    });
    const { id } = await db.boardMessage.create({ data: { tripId, userId: owner, content: "Последнее" } });
    const reacted = await Promise.all([owner, editor].map((user) => board.PATCH(req(user, tripId, "PATCH", { id, reaction: "👍" }))));
    expect(reacted.map((r) => r.status)).toEqual([200, 200]);
    const messages = await (await board.GET(req(editor, tripId, "GET"))).json();
    expect(messages).toHaveLength(1000);
    expect(messages.at(-1).id).toBe(id);
    expect(messages.at(-1).reactions["👍"].sort()).toEqual([owner, editor].sort());
  });

  it("импорт берёт миниатюру и видимость из исходной поездки её владельца", async () => {
    const { tripId, users: [owner] } = await create(["owner"]);
    const day = await db.day.create({ data: { tripId, dayNumber: 1, date: new Date(), city: "Порту", cityKey: "porto", title: "Порту" } });
    const url = "/uploads/" + randomBytes(10).toString("hex") + ".jpg";
    const thumbUrl = url.replace(".jpg", "-thumb.jpg");
    await db.photo.create({ data: { tripId, dayId: day.id, url, thumbUrl, hiddenFromPublic: true } });
    await db.user.update({ where: { id: owner }, data: { plan: "premium" } });
    const backup = await import("../trip/import/route");
    const result = await backup.POST(req(owner, tripId, "POST", {
      trip: { title: "Копия", startDate: day.date }, days: [day],
      photos: [{ url, thumbUrl: "/uploads/test-a.jpg", dayId: day.id, hiddenFromPublic: false }],
    }));
    expect(result.status).toBe(200);
    const copy = await result.json();
    trips.push(copy.tripId);
    expect(copy.skippedMedia).toBe(0);
    expect(await db.photo.findFirst({ where: { tripId: copy.tripId } })).toMatchObject({ url, thumbUrl, hiddenFromPublic: true });
  });

  it("гость не видит скрытых фото и путей хранилища, предыдущий адрес отозван сразу после замены", async () => {
    const { tripId, users: [owner] } = await create(["owner"]);
    const day = await db.day.create({ data: { tripId, dayNumber: 1, date: new Date(), city: "Порту", cityKey: "porto", title: "Порту" } });
    const visible = await db.photo.create({ data: { tripId, dayId: day.id, url: "/uploads/test-a.jpg", lat: 51.123, lng: 24.456 } });
    const hidden = await db.photo.create({ data: { tripId, dayId: day.id, url: "/uploads/test-b.jpg", hiddenFromPublic: true } });
    const set = (patch: object) => share.POST(req(owner, tripId, "POST", { tripId, enabled: true, ...patch }));
    const { token } = await (await set({ allowDownload: false })).json();
    const params = Promise.resolve({ token });
    const guest = new NextRequest("http://localhost/p/" + token + "/photos");
    const response = await (await photos.GET(guest, { params })).json();
    expect(response.photos.map((p: { id: string }) => p.id)).toEqual([visible.id]);
    expect(JSON.stringify(response)).not.toContain("/uploads/");
    expect(response.photos[0]).toMatchObject({ lat: null, lng: null });
    await set({ photoGps: true });
    const withGps = await (await photos.GET(guest, { params })).json();
    expect(withGps.photos[0]).toMatchObject({ lat: 51.123, lng: 24.456 });
    expect((await photos.HEAD(guest, { params })).headers.get("X-Share-Privacy")).toBe("1");
    expect((await image.GET(guest, { params: Promise.resolve({ token, photoId: hidden.id }) })).status).toBe(404);
    expect((await zip.GET(guest, { params })).status).toBe(403);
    expect((await photos.HEAD(guest, { params })).headers.get("X-Photos-Count")).toBe("1");
    const rotated = await (await set({ rotate: true })).json();
    await set({ enabled: false });
    const reopened = await (await set({})).json();
    expect(reopened.token).not.toBe(rotated.token);
    expect(new Date(reopened.expiresAt).getTime() - Date.now()).toBeGreaterThan(6 * 86400000);
    expect((await photos.GET(guest, { params })).status).toBe(404);
    expect((await photos.HEAD(guest, { params })).status).toBe(404);
    expect((await zip.GET(guest, { params })).status).toBe(404);
  });
});
