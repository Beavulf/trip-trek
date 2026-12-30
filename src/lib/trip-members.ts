import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";

/** У клиента бывает и id членства, и id пользователя. В обоих случаях проверяем одну и ту же запись. */
export async function resolveMember(id: string, tripId: string | null) {
  const member = await db.tripMember.findUnique({ where: { id } });
  if (!tripId || member?.tripId === tripId) return member;
  return db.tripMember.findUnique({ where: { tripId_userId: { tripId, userId: id } } });
}

/** Та же блокировка, что у joinTripByCode. Состав и права проверяются после ожидания. */
export function withTripMembers<T>(
  tripId: string,
  run: (tx: Prisma.TransactionClient, members: { id: string; userId: string; role: string; displayName: string }[]) => Promise<T>,
) {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Trip" WHERE "id" = ${tripId} FOR UPDATE`;
    const members = await tx.tripMember.findMany({
      where: { tripId },
      select: { id: true, userId: true, role: true, displayName: true },
    });
    return run(tx, members);
  }, { isolationLevel: "ReadCommitted" });
}
