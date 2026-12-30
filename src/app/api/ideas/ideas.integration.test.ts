// Только на отдельном PostgreSQL с тестовыми миграциями, как trip-calendar.integration.test.ts.
import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const database = process.env.SPLIT_TEST_DATABASE_URL;
const publish = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ws-bus", () => ({ publish }));

describe.skipIf(!database)("Идеи поездки (Postgres)", () => {
  let db: typeof import("@/lib/db").db;
  let api: typeof import("./route");
  const secret = randomUUID();
  const roles = ["owner", "member", "member", "viewer"];
  const users = roles.map(() => randomUUID());
  const tripId = randomUUID();
  const otherTrip = randomUUID();
  const dayId = randomUUID();
  const otherDay = randomUUID();
  const point = { tripId, dayId, lat: 41.9, lng: 12.5, address: "Площадь" };

  beforeAll(async () => {
    process.env.DATABASE_URL = database!;
    process.env.NEXTAUTH_SECRET = secret;
    ({ db } = await import("@/lib/db"));
    api = await import("./route");
    await db.user.createMany({ data: users.map(id => ({
      id, email: id + "@ideas.test", name: "Профиль", password: "x",
    })) });
    for (const id of [tripId, otherTrip]) {
      await db.trip.create({ data: {
        id, title: "Тест идей", destination: "Рим", startDate: new Date(), creationSource: "blank",
        members: { create: users.slice(0, id === tripId ? 4 : 1).map((userId, index) => ({
          userId, role: roles[index], displayName: "Автор " + index,
        })) },
        days: { create: {
          id: id === tripId ? dayId : otherDay,
          dayNumber: 1, date: new Date(), city: "Рим", cityKey: "rome", title: "Центр",
        } },
      } });
    }
  });
  afterAll(async () => {
    if (!db) return;
    await db.trip.deleteMany({ where: { id: { in: [tripId, otherTrip] } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await db.$disconnect();
  });
  const request = (index: number, method: keyof typeof api, data: Record<string, unknown>) => {
    const url = new URL("http://localhost/api/ideas");
    const query = method === "GET" || method === "DELETE";
    if (query) for (const [k,v] of Object.entries(data)) url.searchParams.set(k, String(v));
    const cookie = "next-auth.session-token=" + jwt.sign({ id: users[index] }, secret);
    return api[method](new NextRequest(url, {
      method, headers: { cookie, "content-type": "application/json" }, body: query ? undefined : JSON.stringify(data),
    }));
  };

  it("два соавтора не дублируют идею, голос или перенос, зритель только читает", async () => {
    const draft = { tripId, text: "Музей", url: "https://museum.example/?pass=private", comment: "Личный комментарий" };
    const created = await Promise.all([request(1, "POST", draft), request(1, "POST", draft)]);
    expect(created.map(r => r.status).sort()).toEqual([201, 409]);
    const { id } = await created.find(r => r.status === 201)!.json();
    const idea = { tripId, id };
    expect((await request(3, "POST", draft)).status).toBe(403);
    expect((await request(3, "PATCH", { ...idea, voted: true })).status).toBe(403);
    expect((await request(3, "PATCH", { ...point, id })).status).toBe(403);
    expect((await request(3, "DELETE", idea)).status).toBe(403);
    expect((await request(2, "DELETE", idea)).status).toBe(403);
    expect((await request(0, "DELETE", { tripId: otherTrip, id })).status).toBe(404);
    expect((await request(1, "GET", { tripId: otherTrip })).status).toBe(403);
    expect((await request(1, "PATCH", { ...point, dayId: otherDay, id })).status).toBe(400);
    await Promise.all([1, 1, 2].map(i => request(i, "PATCH", { ...idea, voted: true })));
    const rows = await (await request(3, "GET", { tripId })).json();
    expect(rows).toEqual([{
      id, text: draft.text, url: draft.url, comment: draft.comment, authorName: "Автор 1",
      canDelete: false, voted: false, votes: 2, placeId: null, dayId: null,
    }]);
    expect(await (await request(1, "GET", { tripId })).json())
      .toMatchObject([{ voted: true, canDelete: true }]);
    const results = await Promise.all([1, 2].map(async i => (await request(i, "PATCH", { ...point, id })).json()));
    expect(results[0].placeId).toBe(results[1].placeId);
    expect(results.filter(x => x.firstUserPlaceAdded)).toHaveLength(1);
    expect(results.filter(x => x.alreadyPlanned)).toHaveLength(1);
    expect(publish.mock.calls.filter(call => call[1] === "place:created")).toHaveLength(1);
    expect(JSON.stringify(publish.mock.calls)).not.toContain("private");
    expect((await request(1, "DELETE", idea)).status).toBe(200);
    expect((await request(1, "PATCH", { ...point, id })).status).toBe(404);
    expect(await db.ideaVote.count({ where: { ideaId: id } })).toBe(0);
    expect(await db.place.findMany({ where: { tripId }, select: { name: true, address: true } }))
      .toEqual([{ name: draft.text, address: point.address }]);
  });
});
