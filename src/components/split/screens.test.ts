import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
import { SplitApiError, splitKeys } from "@/hooks/split/api";
import { GroupScreen } from "./group-screen";
import { SplitHub } from "./hub";
import { QuickAdd } from "./quick-add";

vi.mock("next/navigation", () => ({ useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ data: { user: { id: "me" } } }) }));
vi.mock("./split-shell", () => ({ SplitShell: ({ children }: { children: ReactNode }) => children }));

let qc: QueryClient;
const groupKey = splitKeys.group("g");
const ledgerKey = splitKeys.ledger("g");
const group = { id: "g", name: "Друзья", myMemberId: "me", currency: "USD", members: [] };
const render = (page: ReactNode) => renderToStaticMarkup(createElement(QueryClientProvider, { client: qc }, page));
const renderGroup = () => render(createElement(GroupScreen, { groupId: "g" }));
const fail = async (queryKey: readonly string[], error: Error) => {
  await expect(qc.fetchQuery({ queryKey, staleTime: 0, queryFn: async () => { throw error; } })).rejects.toBe(error);
};

beforeEach(() => {
  qc = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false, staleTime: Infinity } } });
  qc.setQueryData(groupKey, group);
  qc.setQueryData(ledgerKey, {
    expenses: [], recurrings: [], reminders: [],
    payments: [
      { fromId: "me", toId: "a", amountCents: 1000 },
      { fromId: "b", toId: "me", amountCents: 1000 },
    ],
  });
});

it("нулевой баланс при долгах разным людям не означает, что все рассчитались", () => {
  const html = renderGroup();
  expect(html).toContain("Тебе должны");
  expect(html).toContain("Твой долг");
  expect(html).not.toContain("Всё в расчёте");
  qc.setQueryData(splitKeys.groups, [{ ...group, memberCount: 3, myBalanceCents: 0 }]);
  expect(render(createElement(SplitHub))).not.toMatch(/всё в расчёте/i);
});

it("временная ошибка обновления оставляет экран группы и даёт повторить загрузку", async () => {
  await fail(ledgerKey, new Error("offline"));
  const html = renderGroup();
  expect(html).toContain("Добавить трату");
  expect(html).toContain("Обновить");
  expect(html).not.toContain("Не удалось открыть группу");
});

it.each([401, 403, 404])("ошибка %i скрывает данные из кэша даже при сбое второго запроса", async (status) => {
  await fail(groupKey, new Error("offline"));
  await fail(ledgerKey, new SplitApiError("Нет доступа", status));
  const html = renderGroup();
  expect(html).not.toContain("Добавить трату");
  expect(html).not.toContain("Тебе должны");
});

it("быстрая трата без запомненной группы показывает повтор вместо вечной загрузки", async () => {
  expect(render(createElement(QuickAdd))).toContain('aria-busy="true"');
  await fail(splitKeys.groups, new Error("offline"));
  const html = render(createElement(QuickAdd));
  expect(html).toContain("Не удалось загрузить группы");
  expect(html).toContain("Обновить");
  expect(html).not.toContain('aria-busy="true"');
});
