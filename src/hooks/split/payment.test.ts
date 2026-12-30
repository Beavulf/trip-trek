import { expect, it } from "vitest";
import { normalizePaymentInput } from "@/lib/split/input";
import { paymentForSubmit } from "./use-split";

const payment = {
  fromId: "a".repeat(25), toId: "b".repeat(25), amountCents: 100_000_000,
  paidOn: "2026-10-10", note: "Такси", expenseId: "e1",
};

it("повтор после потери ответа сохраняет ключ целиком, новый перевод получает другой", () => {
  const first = paymentForSubmit(payment, null);
  const retry = paymentForSubmit({ ...payment }, first);
  const parsed = normalizePaymentInput({ ...retry }, {
    knownMemberIds: new Set([payment.fromId, payment.toId]),
    todayKey: payment.paidOn,
  });
  expect(parsed.ok && parsed.value.clientKey).toBe(first.clientKey);
  expect(paymentForSubmit(payment, null).clientKey).not.toBe(first.clientKey);
});

it.each([
  { fromId: "c" }, { toId: "d" }, { amountCents: 100 }, { paidOn: "2026-10-09" }, { note: null }, { expenseId: "e2" },
])("изменённый перевод %o получает свой ключ", (patch) => {
  const first = paymentForSubmit(payment, null);
  expect(paymentForSubmit({ ...payment, ...patch }, first).clientKey).not.toBe(first.clientKey);
});
