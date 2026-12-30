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

  it("гость не видит скрытых фото и путей хранилища, предыдущий адрес отозван сразу после замены", async () => {
    const { tripId, users: [owner] } = await create(["owner"]);
    const day = await db.day.create({ data: { tripId, dayNumber: 1, date: new Date(), city: "Порту", cityKey: "porto", title: "Порту" } });
    const visible = await db.photo.create({ data: { tripId, dayId: day.id, url: "/uploads/test-a.jpg" } });
    const hidden = await db.photo.create({ data: { tripId, dayId: day.id, url: "/uploads/test-b.jpg", hiddenFromPublic: true } });
    const set = (patch: object) => share.POST(req(owner, tripId, "POST", { tripId, enabled: true, ...patch }));
    const { token } = await (await set({ allowDownload: false })).json();
    const params = Promise.resolve({ token });
    const guest = new NextRequest("http://localhost/p/" + token + "/photos");
    const response = await (await photos.GET(guest, { params })).json();
    expect(response.photos.map((p: { id: string }) => p.id)).toEqual([visible.id]);
    expect(JSON.stringify(response)).not.toContain("/uploads/");
    expect((await image.GET(guest, { params: Promise.resolve({ token, photoId: hidden.id }) })).status).toBe(404);
    expect((await zip.GET(guest, { params })).status).toBe(403);
    expect((await photos.HEAD(guest, { params })).headers.get("X-Photos-Count")).toBe("1");
    await set({ rotate: true });
    expect((await photos.GET(guest, { params })).status).toBe(404);
    expect((await photos.HEAD(guest, { params })).status).toBe(404);
    expect((await zip.GET(guest, { params })).status).toBe(404);
  });
});
