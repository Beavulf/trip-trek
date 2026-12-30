"use client";

import { Activity, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Plus, RefreshCw } from "lucide-react";
import { cn, plural } from "@/lib/utils";
import { formatCents } from "@/lib/split/money";
import type { SplitExpenseDTO, SplitMemberDTO, SplitRecurringDTO } from "@/lib/split/types";
import { useAuth } from "@/hooks/use-auth";
import { forgetLastGroup, rememberLastGroup } from "@/lib/split/last-group";
import { useGroupModel } from "@/hooks/split/use-group-model";
import { useSplitSocket } from "@/hooks/split/use-split-socket";
import { BalanceTab } from "./balance-tab";
import { CreateGroupSheet } from "./create-group-sheet";
import { ExpenseDetailSheet } from "./expense-detail-sheet";
import { ExpenseSheet } from "./expense-sheet";
import { ExpensesTab } from "./expenses-tab";
import { GroupSettingsSheet } from "./group-settings-sheet";
import { InsightsTab } from "./insights-tab";
import { InviteSheet } from "./invite-sheet";
import { JoinByCodeSheet } from "./join-by-code-sheet";
import { MemberSheet } from "./member-sheet";
import { MoreTab } from "./more-tab";
import { SettleSheet, type SettleTarget } from "./settle-sheet";
import { SplitShell } from "./split-shell";
import { AvatarStack, EmptyState, Segmented, SecondaryButton, balanceTone } from "./ui";

type Tab = "expenses" | "balance" | "insights" | "more";
const TABS: { value: Tab; label: string }[] = [
  { value: "expenses", label: "Траты" },
  { value: "balance", label: "Баланс" },
  { value: "insights", label: "Итоги" },
  { value: "more", label: "Ещё" },
];
const isTab = (v: string | null): v is Tab => TABS.some((t) => t.value === v);

export function GroupScreen({
  groupId,
  quickAdd = false,
  onNoAccess,
}: {
  groupId: string;
  /** Страница быстрой траты: форма открывается сразу после загрузки (адрес остаётся /split/add) */
  quickAdd?: boolean;
  /** Группы нет или нет доступа (удалили, вышли): вызывающий решает, куда вести */
  onNoAccess?: () => void;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const { data: session } = useAuth();
  const model = useGroupModel(groupId);
  useSplitSocket(useMemo(() => [groupId], [groupId]), session?.user?.id);

  const [tab, setTabState] = useState<Tab>(() => (isTab(params.get("tab")) ? (params.get("tab") as Tab) : "expenses"));
  // Вкладка живёт в адресе: пуш «тебе отдали» открывает сразу «Баланс», а обновление страницы не сбрасывает вкладку
  const setTab = useCallback((t: Tab) => {
    if (t === tab) return;
    setTabState(t);
    window.scrollTo({ top: 0, behavior: "instant" });
    const url = new URL(window.location.href);
    url.searchParams.set("tab", t);
    url.searchParams.delete("invite");
    window.history.replaceState(null, "", url);
  }, [tab]);

  // Экран смонтирован с key={groupId}. Открываем форму в первом готовом кадре,
  // без промежуточного показа списка и сброса введённых данных при рефетче.
  const wantsAdd = quickAdd || params.get("add") === "1";
  const wantsInvite = params.get("invite") === "1";
  const [expenseOpen, setExpenseOpen] = useState(wantsAdd);
  const [editing, setEditing] = useState<SplitExpenseDTO | null>(null);
  const [editingRecurring, setEditingRecurring] = useState<SplitRecurringDTO | null>(null);
  const [presetRepeat, setPresetRepeat] = useState(false);
  const [detail, setDetail] = useState<SplitExpenseDTO | null>(null);
  const [settleOpen, setSettleOpen] = useState(false);
  const [settleTarget, setSettleTarget] = useState<SettleTarget | null>(null);
  const [inviteOpen, setInviteOpen] = useState(wantsInvite && !wantsAdd);
  const [memberOpen, setMemberOpen] = useState(false);
  const [memberEdit, setMemberEdit] = useState<SplitMemberDTO | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [newGroupOpen, setNewGroupOpen] = useState(false);
  const [joinCodeOpen, setJoinCodeOpen] = useState(false);

  const ready = model.status === "ready";

  // Группа открылась — она «последняя»: следующий вход в «Сочтёмся» приведёт сюда. Нет доступа — забываем
  useEffect(() => {
    if (ready) rememberLastGroup(groupId);
  }, [ready, groupId]);
  const noAccess = model.status === "error" && (model.errorStatus === 403 || model.errorStatus === 404);
  useEffect(() => {
    if (!noAccess) return;
    forgetLastGroup(groupId);
    onNoAccess?.();
  }, [noAccess, groupId, onNoAccess]);

  useEffect(() => {
    if (!ready || (!wantsInvite && (!wantsAdd || quickAdd))) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("add");
    url.searchParams.delete("invite");
    window.history.replaceState(null, "", url);
  }, [ready, wantsInvite, wantsAdd, quickAdd]);

  const openNew = () => {
    setEditing(null);
    setEditingRecurring(null);
    setPresetRepeat(false);
    setExpenseOpen(true);
  };
  const openEdit = (e: SplitExpenseDTO) => {
    setDetail(null);
    setEditing(e);
    setEditingRecurring(null);
    setPresetRepeat(false);
    setExpenseOpen(true);
  };
  const openNewRecurring = () => {
    setEditing(null);
    setEditingRecurring(null);
    setPresetRepeat(true);
    setExpenseOpen(true);
  };
  const openEditRecurring = (r: SplitRecurringDTO) => {
    setEditing(null);
    setEditingRecurring(r);
    setPresetRepeat(false);
    setExpenseOpen(true);
  };
  const openSettle = (t: SettleTarget | null) => {
    setSettleTarget(t);
    setSettleOpen(true);
  };

  const { group } = model;

  // --- Состояния без данных ---
  if (model.status !== "ready" || !group) {
    const errorText = noAccess
      ? "Возможно, группу удалили или тебя убрали из неё."
      : model.errorStatus === 401
        ? "Срок входа истёк. Войди снова, чтобы открыть группу."
        : "Проверь подключение к интернету и попробуй ещё раз.";
    return (
      <SplitShell title="Группа" backHref="/split?all=1">
        {model.status === "error" ? (
          <EmptyState emoji="🤔" title="Не удалось открыть группу" text={errorText}>
            {model.errorStatus === 401 ? (
              <Link href={`/login?callbackUrl=${encodeURIComponent(`/split/${groupId}`)}`} className="inline-flex items-center min-h-11 px-4 text-sm font-medium">
                Войти
              </Link>
            ) : (
              <SecondaryButton onClick={model.refetch}>
                <RefreshCw className="size-4" /> Повторить
              </SecondaryButton>
            )}
            <Link href="/split?all=1" className="inline-flex items-center justify-center min-h-11 px-4 rounded-xl bg-primary text-primary-foreground text-sm font-semibold">
              К моим группам
            </Link>
          </EmptyState>
        ) : (
          <div className="space-y-3" aria-busy="true" aria-label="Загрузка">
            <div className="h-24 rounded-3xl bg-muted animate-pulse" />
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-16 rounded-2xl bg-muted animate-pulse" />
            ))}
          </div>
        )}
      </SplitShell>
    );
  }

  const activeCount = model.activeMembers.length;
  const bothWays = model.myOwe > 0 && model.myOwed > 0;

  return (
    <SplitShell
      title={group.name}
      subtitle={`${activeCount} ${plural(activeCount, "участник", "участника", "участников")}`}
      lead={group.emoji}
      backHref="/split?all=1"
      tabs={
        <div className="flex items-center gap-2">
          <Segmented value={tab} onChange={setTab} options={TABS} size="sm" className="min-w-0 flex-1 max-[360px]:[&>button]:px-1" />
          <button
            type="button"
            onClick={openNew}
            aria-label="Добавить трату"
            title="Добавить трату"
            className="inline-flex h-11 min-w-11 shrink-0 items-center justify-center gap-1 rounded-xl bg-primary text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 active:bg-primary/80 sm:px-4"
          >
            <Plus className="size-5" aria-hidden />
            <span className="hidden sm:inline">Добавить трату</span>
          </button>
        </div>
      }
    >
      {model.refreshFailed && (
        <div className="mb-3 flex items-center justify-between gap-3 rounded-xl border border-border bg-muted/50 px-3 text-sm" role="status">
          <p className="py-2">Не удалось обновить группу. Суммы могли измениться.</p>
          <button type="button" className="min-h-11 shrink-0 font-medium text-primary" onClick={model.refetch}>Обновить</button>
        </div>
      )}
      {/* Долги разным людям не погашают друг друга даже при нулевом балансе. */}
      {tab === "expenses" && (
        <button
          type="button"
          onClick={() => setTab("balance")}
          className="w-full mb-4 rounded-2xl bg-card border border-border p-3.5 flex items-center gap-3 text-left active:scale-[0.99] transition-transform"
        >
          <div className={cn(bothWays && "hidden sm:block")} aria-hidden>
            <AvatarStack members={model.activeMembers} total={activeCount} />
          </div>
          <span className="flex flex-1 min-w-0 flex-wrap gap-x-5 gap-y-1">
            {model.myOwe === 0 && model.myOwed === 0 && (
              <span className="text-sm font-semibold">Ты в расчёте</span>
            )}
            {[-model.myOwe, model.myOwed].map((cents) => cents !== 0 && (
              <span key={cents < 0 ? "owe" : "owed"} className="min-w-0">
                <span className="block text-xs text-muted-foreground">{cents < 0 ? "Твой долг" : "Тебе должны"}</span>
                <span className={cn("block text-lg font-bold tabular-nums [overflow-wrap:anywhere]", balanceTone(cents))}>
                  {formatCents(Math.abs(cents), group.currency)}
                </span>
              </span>
            ))}
          </span>
          <span className="text-xs font-medium text-primary shrink-0"><span className="sr-only">Открыть </span>Баланс →</span>
        </button>
      )}

      {/* Сохраняем поиск, фильтры и число показанных трат при сверке с балансом. */}
      <Activity mode={tab === "expenses" ? "visible" : "hidden"}>
        <ExpensesTab model={model} onOpen={setDetail} onAdd={openNew} canAdd />
      </Activity>
      {tab === "balance" && <BalanceTab model={model} onSettle={openSettle} />}
      {tab === "insights" && <InsightsTab model={model} />}
      {tab === "more" && (
        <MoreTab
          model={model}
          onInvite={() => setInviteOpen(true)}
          onAddMember={() => {
            setMemberEdit(null);
            setMemberOpen(true);
          }}
          onEditMember={(m) => {
            setMemberEdit(m);
            setMemberOpen(true);
          }}
          onNewRecurring={openNewRecurring}
          onEditRecurring={openEditRecurring}
          onSettings={() => setSettingsOpen(true)}
          onNewGroup={() => setNewGroupOpen(true)}
          onJoinByCode={() => setJoinCodeOpen(true)}
        />
      )}

      <ExpenseSheet open={expenseOpen} onOpenChange={setExpenseOpen} model={model} editing={editing} recurring={editingRecurring} presetRepeat={presetRepeat} />
      <ExpenseDetailSheet
        expense={detail}
        onClose={() => setDetail(null)}
        onEdit={openEdit}
        onSettle={(t) => {
          // Карточка траты закрывается, поверх списка открывается запись перевода «за эту трату»
          setDetail(null);
          openSettle(t);
        }}
        model={model}
      />
      <SettleSheet open={settleOpen} onOpenChange={setSettleOpen} model={model} target={settleTarget} />
      <InviteSheet open={inviteOpen} onOpenChange={setInviteOpen} group={group} />
      <MemberSheet open={memberOpen} onOpenChange={setMemberOpen} model={model} member={memberEdit} onLeft={() => { forgetLastGroup(groupId); router.replace("/split?all=1"); }} />
      <CreateGroupSheet open={newGroupOpen} onOpenChange={setNewGroupOpen} />
      <JoinByCodeSheet open={joinCodeOpen} onOpenChange={setJoinCodeOpen} />
      <GroupSettingsSheet open={settingsOpen} onOpenChange={setSettingsOpen} model={model} onDeleted={() => { forgetLastGroup(groupId); router.replace("/split?all=1"); }} />
    </SplitShell>
  );
}
