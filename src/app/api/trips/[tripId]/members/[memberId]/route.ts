import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { publish } from "@/lib/ws-bus";
import { requireTripEditor } from "@/lib/api-auth";
import { resolveMember } from "@/lib/trip-members";

// PATCH /api/trips/[tripId]/members/[memberId] — обновить бюджет участника
// memberId может быть как memberId так и userId (найдём по tripId+userId)
// P0: менять участника может только он сам или владелец поездки
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ tripId: string; memberId: string }> }) {
  const { tripId, memberId } = await params;
  const { user, membership, response } = await requireTripEditor(req, tripId);
  if (response) return response;
  const body = await req.json();
  const data: Record<string, unknown> = {};
  if (typeof body.budget === "number" || body.budget === null) {
    // конечное неотрицательное число: отрицательный бюджет ломал «сумму бюджетов участников»
    if (body.budget !== null && (!Number.isFinite(body.budget) || body.budget < 0 || body.budget > 1_000_000_000)) {
      return NextResponse.json({ error: "budget must be between 0 and 1000000000" }, { status: 400 });
    }
    data.budget = body.budget;
  }
  if (typeof body.displayName === "string") data.displayName = body.displayName;
  if (typeof body.emoji === "string") data.emoji = body.emoji;
  if (typeof body.color === "string") data.color = body.color;

  // Сначала пытаемся найти по memberId, затем по userId
  const member = await resolveMember(memberId, tripId);
  if (!member) {
    return NextResponse.json({ error: "Member not found" }, { status: 404 });
  }
  if (member.userId !== user!.id && membership!.role !== "owner") {
    return NextResponse.json({ error: "Можно менять только свой профиль участника" }, { status: 403 });
  }

  const updated = await db.tripMember.update({ where: { id: member.id }, data });
  publish(tripId, "trip:updated", {});
  return NextResponse.json(updated);
}
