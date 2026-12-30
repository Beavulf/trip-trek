import type { Prisma, TripMember } from "@prisma/client";
import { db } from "@/lib/db";
import { getPlanLimits } from "@/lib/app-config";
import { isPremiumUser } from "@/lib/premium";

/** Проверка приглашения и само вступление учитывают тариф владельца и только активные места. */
export async function tripMemberCapacity(
  members: { userId: string; role: string }[],
  client: Pick<Prisma.TransactionClient, "user" | "appSettings"> = db
) {
  const current = members.filter((m) => m.role !== "viewer").length;
  const owner = members.find((m) => m.role === "owner");
  const user = owner && await client.user.findUnique({
    where: { id: owner.userId },
    select: { plan: true, planExpiry: true },
  });
  const maxMembers = user && isPremiumUser(user) ? Infinity : (await getPlanLimits(client)).maxMembers;
  return { current, maxMembers };
}

type JoinResult =
  | { ok: true; tripId: string; member: Pick<TripMember, "id" | "displayName"> | null }
  | { ok: false; status: 403 | 404; error: string; extra?: Record<string, unknown> };

/** Последнее место может занять только один участник. Повторный запрос возвращает прежнее членство. */
export async function joinTripByCode(code: string, input: Pick<TripMember, "userId" | "displayName" | "emoji" | "color">) {
  const upper = code.toUpperCase();
  const lower = code.toLowerCase();
  return db.$transaction(async (tx): Promise<JoinResult> => {
    // Проверяем действующий код под блокировкой. Приоритет совпадений тот же, что в GET превью.
    const [trip] = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "Trip"
      WHERE "inviteCode" IN (${code}, ${upper}, ${lower})
      ORDER BY CASE "inviteCode" WHEN ${code} THEN 0 WHEN ${upper} THEN 1 ELSE 2 END
      LIMIT 1 FOR UPDATE
    `;
    if (!trip) return { ok: false, status: 404, error: "Invalid invite code" };
    const tripId = trip.id;
    const { userId } = input;
    const ban = await tx.tripBan.findUnique({
      where: { tripId_userId: { tripId, userId } },
      select: { id: true },
    });
    if (ban) {
      return {
        ok: false,
        status: 403,
        error: "Вас заблокировали в этой поездке. Свяжитесь с владельцем или администратором.",
        extra: { banned: true },
      };
    }

    // Отдельное чтение после ожидания видит уже вступивших участников при READ COMMITTED.
    const members = await tx.tripMember.findMany({ where: { tripId }, select: { userId: true, role: true } });
    if (members.some((m) => m.userId === userId)) return { ok: true, tripId, member: null };
    const { current, maxMembers } = await tripMemberCapacity(members, tx);
    if (current >= maxMembers) {
      return {
        ok: false,
        status: 403,
        error: `Лимит участников (${maxMembers}) исчерпан. Владелец поездки может перейти на Premium.`,
        extra: { upgrade: true, current, max: maxMembers },
      };
    }
    const member = await tx.tripMember.create({
      data: { ...input, tripId, role: "member" },
      select: { id: true, displayName: true },
    });
    return { ok: true, tripId, member };
  }, { isolationLevel: "ReadCommitted" });
}
