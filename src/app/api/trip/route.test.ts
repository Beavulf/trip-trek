import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";
import { GET } from "./route";

const places = vi.hoisted(() => ({ count: vi.fn(), groupBy: vi.fn() }));
vi.mock("@/lib/api-auth", () => ({
  requireTripMember: async () => ({ user: { id: "me" }, membership: { role: "member" } }),
}));
vi.mock("@/lib/db", () => ({
  db: {
    trip: { findUnique: async () => ({ id: "trip", startDate: new Date(0), totalDays: 2, totalBudget: 0 }) },
    tripMember: { findMany: async () => [] },
    day: { findMany: async () => [{ id: "a", _count: { places: 3 } }, { id: "b", _count: { places: 2 } }] },
    place: places,
    expense: { findMany: async () => [], aggregate: async () => ({ _sum: { amount: null } }) },
    photo: { count: async () => 0 },
    journalEntry: { count: async () => 0 },
  },
}));

describe("Сводка посещений", () => {
  it.each([
    { visited: {}, total: 0, progress: 0 },
    { visited: { a: 2, b: 1 }, total: 3, progress: 60 },
    // У дня и места разные внешние ключи. Для общего итога важен tripId места.
    { visited: { a: 1, missing: 1 }, total: 2, progress: 40 },
  ])("возвращает $total посещений без повторного подсчёта", async ({ visited, total, progress }) => {
    places.count.mockClear().mockResolvedValue(5);
    places.groupBy.mockClear().mockResolvedValue(
      Object.entries(visited).map(([dayId, count]) => ({ dayId, _count: { _all: count } })),
    );
    const result = await GET(new NextRequest("http://localhost/api/trip?tripId=trip"));
    expect(await result.json()).toMatchObject({
      totalPlaces: 5, visitedPlaces: total, placeProgress: progress,
      days: [{ placesCount: 3, visitedCount: visited.a ?? 0 }, { placesCount: 2, visitedCount: visited.b ?? 0 }],
    });
    expect(places.count).toHaveBeenCalledExactlyOnceWith({ where: { tripId: "trip" } });
    expect(places.groupBy).toHaveBeenCalledExactlyOnceWith({
      by: ["dayId"], _count: { _all: true }, where: { tripId: "trip", status: "visited" },
    });
  });
});
