import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireTripEditor, requireTripMember } from "@/lib/api-auth";
import { claimFirstUserPlaceAdded } from "@/lib/trip-activation";
import { canDeleteIdea, changeIdea, deleteIdea, newIdea } from "@/lib/trip-ideas";
import { withTripMembers } from "@/lib/trip-members";
import { publish } from "@/lib/ws-bus";

const invalidTrip = () => NextResponse.json({ error: "Выберите поездку." }, { status: 400 });
const validId = (id: unknown): id is string =>
  typeof id === "string" && !!id && id.length <= 128 && !id.includes("\0") && id === id.trim();

export async function GET(req: NextRequest) {
  const tripId = req.nextUrl.searchParams.get("tripId");
  if (!validId(tripId)) return invalidTrip();
  const { user, membership, response } = await requireTripMember(req, tripId);
  if (response) return response;
  const [ideas, members] = await Promise.all([
    db.tripIdea.findMany({
      where: { tripId, trip: { members: { some: { id: membership.id } } } },
      orderBy: [{ votes: { _count: "desc" } }, { createdAt: "desc" }, { id: "asc" }],
      select: {
        id: true, text: true, url: true, comment: true, authorId: true, placeId: true,
        place: { select: { dayId: true } },
        _count: { select: { votes: true } },
        votes: { where: { memberId: membership.id }, select: { memberId: true } },
      },
    }),
    db.tripMember.findMany({ where: { tripId }, select: { userId: true, displayName: true } }),
  ]);
  const names = new Map(members.map(member => [member.userId, member.displayName]));
  return NextResponse.json(ideas.map(idea => ({
    id: idea.id, text: idea.text, url: idea.url, comment: idea.comment,
    authorName: names.get(idea.authorId ?? "") || "Бывший участник",
    votes: idea._count.votes, voted: idea.votes.length > 0,
    canDelete: canDeleteIdea(membership.role, user.id, idea.authorId),
    placeId: idea.placeId, dayId: idea.place?.dayId ?? null,
  })), { headers: { "Cache-Control": "private, no-store" } });
}

type Change = {
  body: Record<string, unknown>; status?: number; changed?: boolean;
  place?: { placeName: string; userName: string };
};
const problem = (status: number, error: string): Change => ({ status, body: { error } });

async function mutate(req: NextRequest, parse: typeof newIdea | typeof changeIdea | typeof deleteIdea) {
  const input = parse === deleteIdea
    ? Object.fromEntries(req.nextUrl.searchParams)
    : await req.json().catch(() => null);
  if (!validId(input?.tripId)) return invalidTrip();
  const tripId: string = input.tripId;
  const { user, response } = await requireTripEditor(req, tripId);
  if (response) return response;
  const action = parse(input);
  if ("error" in action) return NextResponse.json({ error: action.error }, { status: 400 });

  // Тот же замок Trip используют смена роли и удаление дня. После ожидания
  // перепроверяем роль, принадлежность идеи и актуальный результат переноса.
  const result = await withTripMembers<Change>(tripId, async (tx, members) => {
    const me = members.find(member => member.userId === user.id);
    if (!me || (me.role !== "owner" && me.role !== "member")) {
      return problem(403, "Вам больше недоступно изменение идей.");
    }
    if (action.kind === "add") {
      const { text, url, comment } = action;
      // Длинная ссылка в UTF-8 может не поместиться в индекс PostgreSQL.
      const dedupeKey = createHash("sha256").update(action.key).digest("hex");
      const duplicate = await tx.tripIdea.findUnique({
        where: { tripId_dedupeKey: { tripId, dedupeKey } }, select: { id: true },
      });
      if (duplicate) return problem(409, "Эта идея уже есть в поездке.");
      const body = await tx.tripIdea.create({
        data: { tripId, authorId: user.id, text, url, comment, dedupeKey }, select: { id: true },
      });
      return { status: 201, body, changed: true };
    }

    const { id } = action;
    const idea = await tx.tripIdea.findFirst({
      where: { id, tripId },
      select: { authorId: true, text: true, placeId: true, place: { select: { dayId: true } } },
    });
    if (!idea) return problem(404, "Идея уже удалена или недоступна.");
    if (action.kind === "remove") {
      if (!canDeleteIdea(me.role, user.id, idea.authorId)) {
        return problem(403, "Удалить идею может её автор или владелец поездки.");
      }
      await tx.tripIdea.delete({ where: { id } });
      return { body: { ok: true }, changed: true };
    }
    if (action.kind === "vote") {
      const key = { ideaId: id, memberId: me.id };
      const { count } = action.voted
        ? await tx.ideaVote.createMany({ data: [key], skipDuplicates: true })
        : await tx.ideaVote.deleteMany({ where: key });
      return { body: { id, voted: action.voted }, changed: count > 0 };
    }

    const { dayId, lat, lng, address } = action;
    const day = await tx.day.findFirst({ where: { id: dayId, tripId }, select: { id: true } });
    if (!day) return problem(400, "Выберите день этой поездки.");
    if (idea.place) {
      return { body: {
        id, placeId: idea.placeId, dayId: idea.place.dayId, firstUserPlaceAdded: false, alreadyPlanned: true,
      } };
    }
    const last = await tx.place.aggregate({ where: { dayId }, _max: { order: true } });
    // Название места видно по публичной ссылке. Адрес исходной страницы и
    // комментарий храним только в идеях, не включаем в уведомления и экспорт.
    const place = await tx.place.create({
      data: {
        tripId, dayId, name: idea.text, lat, lng, address: address || null,
        category: "sight", order: (last._max.order ?? -1) + 1,
      },
      select: { id: true },
    });
    await tx.tripIdea.update({ where: { id }, data: { placeId: place.id } });
    const firstUserPlaceAdded = await claimFirstUserPlaceAdded(tx, tripId);
    return {
      body: { id, placeId: place.id, dayId, firstUserPlaceAdded, alreadyPlanned: false },
      changed: true, place: { placeName: idea.text, userName: me.displayName || "Участник" },
    };
  });
  if (result.changed) publish(tripId, "ideas:updated", {}, user.id, { silent: true });
  if (result.place) publish(tripId, "place:created", result.place, user.id);
  return NextResponse.json(result.body, { status: result.status ?? 200 });
}

export const POST = (req: NextRequest) => mutate(req, newIdea);
export const PATCH = (req: NextRequest) => mutate(req, changeIdea);
export const DELETE = (req: NextRequest) => mutate(req, deleteIdea);
