import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireTripEditor } from "@/lib/api-auth";
import { withTripMembers } from "@/lib/trip-members";
import { publish } from "@/lib/ws-bus";
import { MAX_RECEIPT_ITEMS, receiptPlan } from "@/lib/budget/receipt";

const id = z.string().min(1).max(128).regex(/^[^,\s\0:]+$/);
const body = z.strictObject({
  tripId: id, userId: id, paidById: id, dayId: id.optional(),
  receiptId: z.uuid(), category: z.string().max(50), currency: z.string().length(3),
  totalCents: z.int().positive(), totalUsdCents: z.int().positive(),
  items: z.array(z.strictObject({
    name: z.string().trim().min(1).max(200).refine(name => !name.includes("\0")),
    cents: z.int().positive(), people: z.array(id).min(1).max(500),
  })).min(1).max(MAX_RECEIPT_ITEMS),
});

type Result = { error: string; status: number } | { saved: number; repeated: boolean };
const reject = (error: string, status = 400) => NextResponse.json({ error }, { status });

// Один чек — одна транзакция. Позиции остаются обычными тратами поездки.
export async function POST(req: NextRequest) {
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return reject("Проверьте сумму, позиции и участников чека.");
  const input = parsed.data;
  const { tripId, userId, receiptId, dayId, paidById } = input;
  const { user, response } = await requireTripEditor(req, tripId);
  if (response) return response;
  if (user.id !== userId) return reject("Аккаунт изменился. Откройте чек заново.", 403);
  const plan = receiptPlan(input);
  if (!plan.expenses) return reject(plan.error);
  const prefix = `receipt:${user.id}:${receiptId}:`;
  const rows = plan.expenses.map((row, i) => ({ ...row, settlementKey: prefix + i }));

  const result = await withTripMembers<Result>(tripId, async (tx, members) => {
    const active = new Set(members.filter(m => m.role === "owner" || m.role === "member").map(m => m.userId));
    if (!active.has(user.id)) return { status: 403, error: "У вас больше нет права добавлять траты." };
    const prior = await tx.expense.findMany({ where: { tripId, settlementKey: { startsWith: prefix } } });
    if (prior.length) {
      const byKey = new Map(prior.map(row => [row.settlementKey, row]));
      if (prior.length !== rows.length || rows.some(row => {
        const saved = byKey.get(row.settlementKey);
        return !saved || Object.entries(row).some(([field, value]) => saved[field as keyof typeof saved] !== value);
      })) return { status: 409, error: "Чек уже менялся. Проверьте историю трат перед повтором." };
      return { saved: prior.length, repeated: true };
    }
    if (!active.has(paidById) || input.items.some(row => row.people.some(person => !active.has(person)))) {
      return { status: 400, error: "Проверьте участников. Состав поездки изменился." };
    }
    if (dayId && !await tx.day.findFirst({ where: { tripId, id: dayId }, select: { id: true } })) {
      return { status: 400, error: "Выберите день этой поездки." };
    }
    if (await tx.expense.count({ where: { tripId } }) + rows.length > 5000) {
      return { status: 409, error: "В поездке не помещаются все позиции чека." };
    }
    await tx.expense.createMany({ data: rows });
    return { saved: rows.length, repeated: false };
  });
  if ("error" in result) return reject(result.error, result.status);
  if (!result.repeated) await publish(tripId, "expense:added", {
    amount: input.totalUsdCents / 100, currencySymbol: "$", category: input.category,
    description: `Чек · позиций ${result.saved}`, userId, userName: user.name,
  }, userId);
  return NextResponse.json(result);
}
