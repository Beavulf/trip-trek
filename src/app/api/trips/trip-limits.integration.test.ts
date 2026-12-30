// Отдельный Postgres после миграций, без переопределённых лимитов (как у trip-dates.integration.test.ts).
// SPLIT_TEST_DATABASE_URL=postgresql://… bunx vitest run src/app/api/trips/trip-limits.integration.test.ts
import { randomBytes } from "node:crypto";
import jwt from "jsonwebtoken";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { publish } from "@/lib/ws-bus";

vi.mock("@/lib/ws-bus", () => ({ publish: vi.fn() }));

const database = process.env.SPLIT_TEST_DATABASE_URL;

describe.skipIf(!database)("Лимиты поездок на Postgres", () => {
  let db: typeof import("@/lib/db").db;
  let limits: typeof import("../limits/route");
  let trips: typeof import("./route");
  let join: typeof import("./join/route");
  let template: typeof import("./from-template/route");
  let upload: typeof import("../trip/import/route");
  let config: typeof import("@/lib/app-config");
  const secret = randomBytes(32).toString("hex");
  const userIds: string[] = [];

  beforeAll(async () => {
    process.env.DATABASE_URL = database!;
    process.env.NEXTAUTH_SECRET = secret;
    ({ db } = await import("@/lib/db"));
    limits = await import("../limits/route");
    trips = await import("./route");
    join = await import("./join/route");
    template = await import("./from-template/route");
    upload = await import("../trip/import/route");
    config = await import("@/lib/app-config");
  });

  afterAll(async () => {
    // Удаляем только поездки, созданные владельцами из текущего прогона.
    await db?.trip.deleteMany({ where: { members: { some: { userId: { in: userIds }, role: "owner" } } } });
    await db?.user.deleteMany({ where: { id: { in: userIds } } });
    await db?.$disconnect();
  });

  async function account(plan = "free", planExpiry: Date | null = null) {
    const user = await db.user.create({
      data: { name: "Проверка", email: `${randomBytes(12).toString("hex")}@limits.test`, password: "x", plan, planExpiry },
      select: { id: true, name: true, email: true },
    });
    userIds.push(user.id);
    return {
      id: user.id,
      request(path: string, method: string, data?: unknown) {
        return new NextRequest("http://localhost/api/" + path, {
          method,
          headers: {
            cookie: "next-auth.session-token=" + jwt.sign(user, secret, { expiresIn: "1h" }),
            "content-type": "application/json",
          },
          body: JSON.stringify(data),
        });
      },
    };
  }

  it("возвращает актуальные условия подключения и лимиты без платёжных обещаний", async () => {
    const owner = await account();
    const res = await limits.GET(owner.request("limits", "GET"));
    expect(res.status).toBe(200);
    const settings = await db.appSettings.findUnique({ where: { id: "app" }, select: { selfUpgradeEnabled: true } });
    expect(await res.json()).toMatchObject({
      isPremium: false, selfUpgradeEnabled: settings?.selfUpgradeEnabled ?? false,
      limits: await config.getPlanLimits(), usage: { trips: 0 },
    });
  });

  const fields = { title: "Турин", startDate: "2027-01-15", totalDays: 2, totalBudget: 0 };

  it("четыре пути создания делят последнее свободное место", async () => {
    const { id, request } = await account();
    const responses = await Promise.all([
      limits.POST(request("limits", "POST", fields)),
      trips.POST(request("trips", "POST", fields)),
      template.POST(request("trips/from-template", "POST", { templateId: "japan-tokyo" })),
      upload.POST(request("trip/import", "POST", { trip: fields, days: [] })),
    ]);
    expect(responses.map((r) => r.status).sort()).toEqual([200, 403, 403, 403]);
    for (const response of responses.filter((r) => r.status === 403)) {
      expect(await response.json()).toMatchObject({ upgrade: true });
    }
    expect(await db.tripMember.count({ where: { userId: id, role: "owner" } })).toBe(1);
  });

  it("откат освобождает место для импорта, истёкший Premium учитывается как free", async () => {
    const { id, request } = await account("premium", new Date("2020-01-01"));
    await expect(config.tripCreateGate(id, async (tx) => {
      await tx.trip.create({
        data: {
          title: "Незавершённый импорт",
          startDate: new Date(),
          members: { create: { userId: id, role: "owner", displayName: "Проверка" } },
        },
      });
      throw new Error("Прервано");
    })).rejects.toThrow("Прервано");
    expect(await db.tripMember.count({ where: { userId: id } })).toBe(0);
    const imported = await upload.POST(request("trip/import", "POST", { trip: fields, days: [] }));
    expect(imported.status).toBe(200);
    expect(await imported.json()).toMatchObject({ ok: true, title: fields.title });
    const blocked = await limits.POST(request("limits", "POST", fields));
    expect(blocked.status).toBe(403);
    expect(await blocked.json()).toMatchObject({ current: 1, max: 1, upgrade: true });
  });

  it("действующий Premium не ограничивает создание", async () => {
    const { id, request } = await account("premium", new Date(Date.now() + 86_400_000));
    const results = await Promise.all([limits.POST(request("limits", "POST", fields)), trips.POST(request("trips", "POST", fields))]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    expect(await db.tripMember.count({ where: { userId: id, role: "owner" } })).toBe(2);
  });

  async function oneFreePlace() {
    const { maxMembers } = await config.getPlanLimits();
    const members: { userId: string; role: string; displayName: string }[] = [];
    for (let n = 0; n < maxMembers - 1; n++) {
      const { id } = await account();
      members.push({ userId: id, role: n === 0 ? "owner" : "member", displayName: "Попутчик" });
    }
    const trip = await db.trip.create({
      data: { title: "На выходные", startDate: new Date(), members: { create: members } },
      select: { id: true, inviteCode: true },
    });
    vi.mocked(publish).mockClear();
    return { ...trip, maxMembers };
  }

  it("при двух одновременных вступлениях последнее место получает один человек", async () => {
    const { id, inviteCode, maxMembers } = await oneFreePlace();
    const applicants = [await account(), await account()];
    const responses = await Promise.all(applicants.map(({ request }) =>
      join.POST(request("trips/join?code=" + inviteCode, "POST", {}))
    ));
    expect(responses.map((r) => r.status).sort()).toEqual([200, 403]);
    const rejected = responses.find((r) => r.status === 403)!;
    expect(await rejected.json()).toMatchObject({ upgrade: true, current: maxMembers, max: maxMembers });
    expect(await db.tripMember.count({ where: { tripId: id } })).toBe(maxMembers);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledWith(id, "member:joined", expect.objectContaining({ tripId: id }));
  });

  it("два запроса одного человека дают одно членство и одно уведомление даже на последнем месте", async () => {
    const { id, inviteCode } = await oneFreePlace();
    const applicant = await account();
    const responses = await Promise.all([inviteCode, inviteCode.toUpperCase()].map((code) =>
      join.POST(applicant.request("trips/join?code=" + code, "POST", { displayName: "Наташа" }))
    ));
    expect(responses.map((r) => r.status)).toEqual([200, 200]);
    const memberships = await db.tripMember.findMany({ where: { tripId: id, userId: applicant.id } });
    expect(memberships).toHaveLength(1);
    expect(await Promise.all(responses.map((r) => r.json()))).toEqual(expect.arrayContaining([
      { tripId: id, alreadyMember: true },
      { tripId: id, memberId: memberships[0].id },
    ]));
    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledWith(id, "member:joined", { tripId: id, displayName: "Наташа" });
  });

  it("приглашение зависит от владельца, зритель не занимает место", async () => {
    const owner = await account();
    const guest = await account("premium");
    const viewer = await account();
    const freeMember = await account();
    const { maxMembers } = await config.getPlanLimits();
    const trip = await db.trip.create({
      data: {
        title: "Группа",
        startDate: new Date(),
        members: { create: [
          { userId: owner.id, role: "owner", displayName: "Владелец" },
          { userId: guest.id, role: "member", displayName: "Друг" },
          { userId: freeMember.id, role: "member", displayName: "Участник" },
          { userId: viewer.id, role: "viewer", displayName: "Зритель" },
        ] },
      },
    });
    const check = (actor: typeof guest) => limits.PATCH(actor.request("limits", "PATCH", { tripId: trip.id }));
    const preview = await check(guest);
    expect(await preview.json()).toMatchObject({ canInvite: true, current: 3, max: maxMembers });
    const usage = await limits.GET(owner.request("limits", "GET"));
    expect((await usage.json()).trips).toEqual([{ tripId: trip.id, memberCount: 3, maxMembers, canInvite: true }]);
    for (let n = 3; n < maxMembers; n++) {
      const { id } = await account();
      await db.tripMember.create({ data: { tripId: trip.id, userId: id, displayName: "Участник" } });
    }
    const full = await check(guest);
    expect(full.status).toBe(403);
    expect(await full.json()).toMatchObject({ canInvite: false, current: maxMembers, max: maxMembers });
    await db.user.update({ where: { id: owner.id }, data: { plan: "premium" } });
    const unlimited = await check(freeMember);
    expect(await unlimited.json()).toMatchObject({ canInvite: true, current: maxMembers, max: null });
  });
});
