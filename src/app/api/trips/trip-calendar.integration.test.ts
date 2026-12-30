// PostgreSQL с миграциями, тот же изолированный стенд, что у trip-dates.integration.test.ts.
import { randomBytes } from "node:crypto";
import jwt from "jsonwebtoken";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildInitialDays, dayDateFor, dayEndFor, MAX_INITIAL_DAYS } from "@/lib/trip-days";

const database = process.env.SPLIT_TEST_DATABASE_URL;

describe.skipIf(!database)("безопасное сокращение поездки (Postgres)", () => {
  let db: typeof import("@/lib/db").db;
  let dates: typeof import("../trip/dates/route");
  let days: typeof import("../days/route");
  let userId: string;
  let cookie: string;
  const tripIds: string[] = [];

  beforeAll(async () => {
    process.env.DATABASE_URL = database!;
    const secret = randomBytes(32).toString("hex");
    process.env.NEXTAUTH_SECRET = secret;
    ({ db } = await import("@/lib/db"));
    dates = await import("../trip/dates/route");
    days = await import("../days/route");
    const user = await db.user.create({
      data: { email: `calendar-${randomBytes(8).toString("hex")}@calendar.test`, name: "Даты", password: "x" },
    });
    userId = user.id;
    cookie = `next-auth.session-token=${jwt.sign({ id: user.id, name: user.name, email: user.email }, secret, { expiresIn: "1h" })}`;
  });

  afterAll(async () => {
    if (tripIds.length) await db.trip.deleteMany({ where: { id: { in: tripIds } } });
    if (userId) await db.user.delete({ where: { id: userId } });
    await db?.$disconnect();
  });

  const fixture = async (count = 3) => {
    const startDate = new Date("2028-02-28");
    const initial = buildInitialDays(startDate, count, "Рим");
    // Маршруты длиннее лимита начальной формы можно собрать вручную.
    for (let n = initial.length + 1; n <= count; n++) {
      initial.push({ ...initial[0], dayNumber: n, date: dayDateFor(startDate, n), title: `День ${n}` });
    }
    const trip = await db.trip.create({
      data: {
        title: "Тест дат", destination: "Рим", creationSource: "blank", startDate,
        totalDays: count, endDate: dayEndFor(startDate, count), days: { create: initial },
        members: { create: { userId, displayName: "Владелец", role: "owner" } },
      },
      include: { days: { orderBy: { dayNumber: "asc" } } },
    });
    tripIds.push(trip.id);
    return trip;
  };
  const snapshot = (id: string) => db.trip.findUniqueOrThrow({
    where: { id },
    include: { days: { orderBy: { dayNumber: "asc" }, include: { photos: true, places: true, expenses: true, journals: true } } },
  });
  const request = (path: string, method: string, body?: unknown) => new NextRequest(`http://localhost/api/${path}`, {
    method, headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body),
  });
  const patch = (tripId: string, range: { startDate?: string; endDate?: string }) =>
    dates.PATCH(request("trip/dates", "PATCH", { tripId, ...range }));

  it.each(["фото", "записи дневника", "траты", "места", "заметки", "город", "название"])(
    "сохраняет весь календарь, если за новой границей есть %s", async (kind) => {
      const { id: tripId, days: route } = await fixture();
      const dayId = route[1].id;
      if (kind === "фото") await db.photo.create({ data: { tripId, dayId, url: "/test.jpg" } });
      if (kind === "записи дневника") await db.journalEntry.create({ data: { tripId, dayId, content: "Текст" } });
      if (kind === "траты") await db.expense.create({
        data: { tripId, dayId, paidById: userId, description: "Такси", category: "transport", amount: 10 },
      });
      if (kind === "места") await db.place.create({
        data: { tripId, dayId, name: "Площадь", category: "sight", lat: 1, lng: 1 },
      });
      if (kind === "заметки") await db.day.update({ where: { id: dayId }, data: { summary: "Не забыть билеты" } });
      if (kind === "город") await db.day.update({ where: { id: dayId }, data: { city: "Венеция" } });
      if (kind === "название") await db.day.update({ where: { id: dayId }, data: { title: "Встреча" } });
      const before = await snapshot(tripId);
      const result = await patch(tripId, { startDate: "2028-05-01", endDate: "2028-05-01" });
      expect(result.status).toBe(409);
      const { error } = await result.json();
      expect(error).toMatch(/№2.*2 мая 2028.*или более позднюю дату/);
      expect(error).not.toContain("..");
      expect(await snapshot(tripId)).toEqual(before);
    },
  );

  it("убирает только пустые дни из начальной формы и редактора, сохраняя первый день и его фото", async () => {
    const { id, days: route } = await fixture();
    const photo = await db.photo.create({ data: { tripId: id, dayId: route[0].id, url: "/kept.jpg" } });
    expect((await patch(id, { endDate: "2028-03-03" })).status).toBe(200);
    expect((await patch(id, { startDate: "2028-02-29", endDate: "2028-02-29" })).status).toBe(200);
    const saved = await snapshot(id);
    expect(saved.totalDays).toBe(1);
    expect(saved.endDate?.toISOString()).toBe("2028-02-29T23:59:59.999Z");
    expect(saved.days).toHaveLength(1);
    expect(saved.days[0]).toMatchObject({ id: route[0].id, date: new Date("2028-02-29"), photos: [photo] });
  });

  it("после удаления первого дня меняет только стандартные названия и позволяет сократить хвост", async () => {
    const { id, days: route } = await fixture();
    await db.day.update({ where: { id: route[1].id }, data: { title: "Театр" } });
    expect((await days.DELETE(request(`days?id=${route[0].id}`, "DELETE"))).status).toBe(200);
    expect((await snapshot(id)).days.map((d) => d.title)).toEqual(["Театр", "День 2"]);
    expect((await patch(id, { endDate: "2028-02-28" })).status).toBe(200);
    expect((await snapshot(id)).days.map((d) => d.title)).toEqual(["Театр"]);
  });

  it("проверяет номер дня даже в маршруте с пропусками", async () => {
    const { id, days: route } = await fixture();
    await db.day.update({ where: { id: route[2].id }, data: { dayNumber: 5, title: "Экскурсия" } });
    const before = await snapshot(id);
    expect((await patch(id, { endDate: "2028-03-01" })).status).toBe(409);
    expect(await snapshot(id)).toEqual(before);
  });

  it("отклоняет неверные и чрезмерные диапазоны, позволяет перенести длинный маршрут", async () => {
    const { id } = await fixture(MAX_INITIAL_DAYS + 2);
    const before = await snapshot(id);
    for (const endDate of ["2028-02-30", "2028-02-27", "9999-12-31"]) {
      expect((await patch(id, { endDate })).status).toBe(400);
    }
    expect(await snapshot(id)).toEqual(before);
    expect((await patch(id, { startDate: "2028-03-01" })).status).toBe(200);
    const after = await snapshot(id);
    expect(after.days.map((d) => d.id)).toEqual(before.days.map((d) => d.id));
    expect(after.days.at(-1)?.date).toEqual(dayDateFor(after.startDate, after.totalDays));
    expect(after.endDate).toEqual(dayEndFor(after.startDate, after.totalDays));
  });

  it("одновременные добавление, перенос и сокращение не оставляют дни вне календаря", async () => {
    const { id } = await fixture();
    const [saved, added] = await Promise.all([
      patch(id, { startDate: "2028-06-01", endDate: "2028-06-02" }),
      days.POST(request("days", "POST", { tripId: id, title: "Экскурсия" })),
    ]);
    expect([200, 409]).toContain(saved.status);
    expect(added.status).toBe(200);
    const trip = await snapshot(id);
    expect(trip.days.at(-1)?.title).toBe("Экскурсия");
    expect(trip.totalDays).toBe(saved.status === 200 ? 3 : 4);
    expect(trip.days).toHaveLength(trip.totalDays);
    expect(trip.endDate).toEqual(dayEndFor(trip.startDate, trip.totalDays));
    trip.days.forEach((day, i) => {
      expect(day.dayNumber).toBe(i + 1);
      expect(day.date).toEqual(dayDateFor(trip.startDate, i + 1));
    });
    const removed = await days.DELETE(request(`days?id=${trip.days[0].id}`, "DELETE"));
    expect(removed.status).toBe(200);
    const shorter = await snapshot(id);
    expect(shorter.totalDays).toBe(trip.totalDays - 1);
    expect(shorter.days.at(-1)?.dayNumber).toBe(shorter.totalDays);
    expect(shorter.endDate).toEqual(dayEndFor(shorter.startDate, shorter.totalDays));
  });
});
