import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { useUpdateTripDates } from "./use-trip";
import { useAddExpense, useDeleteExpense } from "./use-expenses";

const mocks = vi.hoisted(() => ({ current: "A", success: vi.fn() }));
vi.mock("./trip-id", () => ({ getTripId: () => mocks.current }));
vi.mock("sonner", () => ({ toast: { success: mocks.success } }));

afterEach(() => {
  vi.unstubAllGlobals();
  mocks.current = "A";
});

it("при восстановлении связи отправляет даты и расход в исходную поездку", async () => {
  const qc = new QueryClient();
  const request = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ id: "saved" }));
  vi.stubGlobal("fetch", request);
  const capture = vi.fn<(actions: {
    dates: ReturnType<typeof useUpdateTripDates>["mutateAsync"];
    expense: ReturnType<typeof useAddExpense>["mutateAsync"];
  }) => void>();
  function Probe() {
    capture({ dates: useUpdateTripDates().mutateAsync, expense: useAddExpense().mutateAsync });
    return null;
  }
  renderToStaticMarkup(createElement(QueryClientProvider, { client: qc }, createElement(Probe)));
  const [{ dates, expense }] = capture.mock.calls[0];
  const tripId = mocks.current;
  onlineManager.setOnline(false);
  try {
    const saved = Promise.all([
      dates({ tripId, startDate: "2027-01-01" }),
      expense({ tripId, amount: 10, description: "Такси", category: "transport", paidById: "me" }),
    ]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(request).not.toHaveBeenCalled();
    mocks.current = "B";
    onlineManager.setOnline(true);
    await qc.resumePausedMutations();
    await saved;
    expect(request.mock.calls.map(([, options]) => JSON.parse(String(options.body)).tripId)).toEqual(["A", "A"]);
  } finally {
    onlineManager.setOnline(true);
  }
});

it("«Вернуть» после переключения поездки восстанавливает трату там, где её удалили", async () => {
  const qc = new QueryClient();
  qc.setQueryData(["expenses", "A"], [{
    id: "e", amount: 10, description: "Такси", category: "transport", paidById: "me", dayId: null,
  }]);
  const request = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ ok: true }));
  vi.stubGlobal("fetch", request);
  const capture = vi.fn<(remove: ReturnType<typeof useDeleteExpense>["mutateAsync"]) => void>();
  function Probe() {
    capture(useDeleteExpense().mutateAsync);
    return null;
  }
  renderToStaticMarkup(createElement(QueryClientProvider, { client: qc }, createElement(Probe)));
  const [remove] = capture.mock.calls[0];
  await remove("e");
  mocks.current = "B";
  mocks.success.mock.calls[0][1].action.onClick();
  const [, restore] = request.mock.calls[1];
  expect(restore.method).toBe("POST");
  expect(JSON.parse(String(restore.body))).toMatchObject({ tripId: "A", description: "Такси" });
});
