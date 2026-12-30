"use client";

import { useMemo } from "react";
import { memberBalances, myTotals, pairDebts, type Debt } from "@/lib/split/balances";
import type { SplitExpenseDTO, SplitGroupDTO, SplitMemberDTO, SplitPaymentDTO, SplitRecurringDTO, SplitReminderDTO } from "@/lib/split/types";
import { SplitApiError } from "./api";
import { useSplitGroup, useSplitLedger } from "./use-split";

// Вся производная модель экрана группы в одном месте: состав + траты → балансы и долги.
// Считается на клиенте (lib/split/balances — чистые функции с тестами): мутации оптимистичны,
// и баланс обязан двигаться в тот же кадр, что и список, а не после ответа сервера.

export interface GroupModel {
  status: "loading" | "error" | "ready";
  /** HTTP-статус ошибки: 403/404 — группы нет или нет доступа (в отличие от сбоя сети) */
  errorStatus: number | null;
  refreshFailed: boolean;
  refetch: () => void;
  group: SplitGroupDTO | null;
  expenses: SplitExpenseDTO[];
  payments: SplitPaymentDTO[];
  recurrings: SplitRecurringDTO[];
  /** Недавние напоминания о долгах (14 дней) */
  reminders: SplitReminderDTO[];
  /** Все участники, включая вышедших */
  membersById: Map<string, SplitMemberDTO>;
  /** Активные: их можно выбрать плательщиком/участником новой траты */
  activeMembers: SplitMemberDTO[];
  me: SplitMemberDTO | null;
  /** memberId → итоговый баланс в центах («+» ему должны) */
  balances: Map<string, number>;
  debts: Debt[];
  myOwe: number;
  myOwed: number;
}

const EMPTY_MAP = new Map<string, SplitMemberDTO>();
const EMPTY_BAL = new Map<string, number>();

export function useGroupModel(groupId: string): GroupModel {
  const { data: group, error: groupError, isPaused: groupPaused, refetch: refetchGroup } = useSplitGroup(groupId);
  const { data: ledger, error: ledgerError, isPaused: ledgerPaused, refetch: refetchLedger } = useSplitLedger(groupId);

  return useMemo<GroupModel>(() => {
    // Потеря доступа важнее сетевого сбоя второго запроса. В этом случае кэш показывать нельзя.
    const denied = [groupError, ledgerError].find((e) => e instanceof SplitApiError && [401, 403, 404].includes(e.status));
    const failure = denied ?? groupError ?? ledgerError;
    const errorStatus = failure instanceof SplitApiError ? failure.status : null;
    const failed = !!failure || groupPaused || ledgerPaused;
    const refetch = () => {
      void refetchGroup();
      void refetchLedger();
    };
    if (denied || !group || !ledger) {
      return {
        status: failed ? "error" : "loading",
        errorStatus,
        refreshFailed: false,
        refetch,
        group: null,
        expenses: [],
        payments: [],
        recurrings: [],
        reminders: [],
        membersById: EMPTY_MAP,
        activeMembers: [],
        me: null,
        balances: EMPTY_BAL,
        debts: [],
        myOwe: 0,
        myOwed: 0,
      };
    }
    const membersById = new Map(group.members.map((m) => [m.id, m]));
    const balances = memberBalances(ledger.expenses, ledger.payments);
    const debts = pairDebts(ledger.expenses, ledger.payments);
    const totals = myTotals(debts, group.myMemberId);
    return {
      // При временном сбое сохраняем экран и незавершённый ввод в открытой форме.
      status: "ready",
      errorStatus,
      refreshFailed: failed,
      refetch,
      group,
      expenses: ledger.expenses,
      payments: ledger.payments,
      recurrings: ledger.recurrings,
      reminders: ledger.reminders ?? [],
      membersById,
      activeMembers: group.members.filter((m) => m.status === "active"),
      me: membersById.get(group.myMemberId) ?? null,
      balances,
      debts,
      myOwe: totals.owe,
      myOwed: totals.owed,
    };
  }, [group, ledger, groupError, ledgerError, groupPaused, ledgerPaused, refetchGroup, refetchLedger]);
}
