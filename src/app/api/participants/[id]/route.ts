import { NextRequest, NextResponse } from "next/server";
import { requireTripEditor, requireTripOwner } from "@/lib/api-auth";
import { tripMemberCapacity } from "@/lib/trip-join";
import { newTripCode, resolveMember, withTripMembers } from "@/lib/trip-members";
import { notifyUser } from "@/lib/notify";
import { publish, evictUserFromTrip } from "@/lib/ws-bus";
import { userRateLimit } from "@/lib/rate-limit";

// PATCH /api/participants/[id] — обновить участника (бюджет, имя, роль)
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const existing = await resolveMember(id, new URL(req.url).searchParams.get("tripId"));
  if (!existing) return NextResponse.json({ error: "Участник не найден" }, { status: 404 });
  const { user, response } = await requireTripEditor(req, existing.tripId);
  if (response) return response;
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Нет данных для изменения" }, { status: 400 });

  const data: Record<string, unknown> = {};
  if (typeof body.budget === "number" || body.budget === null) {
    if (body.budget !== null && (!Number.isFinite(body.budget) || body.budget < 0 || body.budget > 1_000_000_000)) {
      return NextResponse.json({ error: "budget must be between 0 and 1000000000" }, { status: 400 });
    }
    data.budget = body.budget;
  }
  if (typeof body.name === "string") data.displayName = body.name;
  if (body.role !== undefined && !["owner", "member", "viewer"].includes(body.role)) {
    return NextResponse.json({ error: "Роль может быть member, viewer или owner" }, { status: 400 });
  }

  const result = await withTripMembers(existing.tripId, async (tx, members) => {
    const target = members.find((m) => m.id === existing.id);
    const caller = members.find((m) => m.userId === user.id);
    if (!target) return NextResponse.json({ error: "Участник не найден" }, { status: 404 });
    if (!caller || caller.role === "viewer" || (caller.role !== "owner" && target.userId !== user.id)) {
      return NextResponse.json({ error: "Можно менять только свой профиль участника" }, { status: 403 });
    }
    if (body.role !== undefined) {
      if (caller.role !== "owner") {
        return NextResponse.json({ error: "Роли меняет только владелец поездки" }, { status: 403 });
      }
      if (target.role === "owner" && body.role !== "owner") {
        return NextResponse.json({ error: "Сначала передайте владение другому участнику" }, { status: 400 });
      }
      if (target.role === "viewer" && body.role !== "viewer") {
        const { current, maxMembers } = await tripMemberCapacity(members, tx);
        if (current >= maxMembers) {
          return NextResponse.json({
            error: `Все места заняты (${maxMembers}). Сначала освободите место для участника.`,
            upgrade: true, current, max: maxMembers,
          }, { status: 403 });
        }
      }
      if (body.role === "owner" && target.id !== caller.id) {
        await tx.tripMember.update({ where: { id: caller.id }, data: { role: "member" } });
      }
      if (body.role === "viewer" && target.role === "member") {
        await tx.trip.updateMany({ where: { id: existing.tripId, allowMemberInvites: true }, data: { inviteCode: newTripCode() } });
      }
      data.role = body.role;
    }
    return tx.tripMember.update({ where: { id: target.id }, data });
  });
  if (result instanceof NextResponse) return result;
  publish(existing.tripId, "trip:updated", { membershipChanged: body.role !== undefined });
  return NextResponse.json(result);
}

// DELETE /api/participants/[id] — исключить участника (только владелец поездки).
// Владельца исключить нельзя — сначала передай роль другому участнику (PATCH role=owner).
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const existing = await resolveMember(id, new URL(req.url).searchParams.get("tripId"));
  if (!existing) return NextResponse.json({ error: "Участник не найден" }, { status: 404 });
  const { user, response } = await requireTripOwner(req, existing.tripId);
  if (response) return response;
  const limited = userRateLimit(req, user.id, "participants-delete", 30, 60_000);
  if (limited) return limited;

  const member = await withTripMembers(existing.tripId, async (tx, members) => {
    if (!members.some((m) => m.userId === user.id && m.role === "owner")) {
      return NextResponse.json({ error: "Исключать участников может только владелец поездки" }, { status: 403 });
    }
    const target = members.find((m) => m.id === existing.id);
    if (!target) return NextResponse.json({ error: "Участник не найден" }, { status: 404 });
    if (target.role === "owner") {
      return NextResponse.json({ error: "Сначала передайте владение другому участнику" }, { status: 400 });
    }
    // Исключённый участник не сможет сразу войти снова по сохранённой ссылке.
    await tx.trip.update({ where: { id: existing.tripId }, data: { inviteCode: newTripCode() } });
    return tx.tripMember.delete({ where: { id: target.id }, include: { trip: { select: { title: true } } } });
  });
  if (member instanceof NextResponse) return member;
  await evictUserFromTrip(existing.tripId, member.userId);
  publish(existing.tripId, "trip:updated", { membershipChanged: true });

  await notifyUser(member.userId, {
    type: "member_removed",
    title: `Вас исключили из поездки «${member.trip.title}»`,
    body: "Если это ошибка — свяжись с организатором поездки.",
  });

  return NextResponse.json({ ok: true });
}
