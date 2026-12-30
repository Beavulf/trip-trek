"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, Eye, EyeOff, Crown, ShieldCheck, UserMinus, ChevronDown } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/use-auth";
import { useMemberDebts } from "@/hooks/trip/use-member-debts";
import { DebtWarning } from "./debt-warning";
import { UserAvatar } from "./user-avatar";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

export interface MemberRow {
  id: string; // userId участника
  name: string;
  emoji: string;
  color: string;
  role: string | null;
  joinedAt?: string;
  email?: string | null;
  avatarUrl?: string | null;
}

interface BanRow {
  id: string;
  reason: string | null;
  createdAt: string;
  user: { id: string; name: string; emoji: string; color: string; avatarUrl: string | null };
}

/**
 * Список участников поездки с управлением для владельца:
 * передать владение / исключить / заблокировать (+ разбан).
 * detailed — расширенные строки (даты, email) для окна «О поездке»;
 * компактный режим — для шторки «Пригласить друзей».
 */
export function MemberManager({
  tripId,
  members,
  refetch,
  detailed = false,
}: {
  tripId: string;
  members: MemberRow[];
  refetch: () => Promise<unknown>;
  detailed?: boolean;
}) {
  return <MemberList key={`${tripId}:${members.find((m) => m.role === "owner")?.id}`} tripId={tripId} members={members} refetch={refetch} detailed={detailed} />;
}

function MemberList({ tripId, members, refetch, detailed }: Parameters<typeof MemberManager>[0]) {
  const { data: session } = useAuth();
  const [expanded, setExpanded] = useState<string | null>(null);
  const qc = useQueryClient();
  const [pending, setPending] = useState<{ kind: "remove" | "ban" | "transfer"; userId: string; name: string } | null>(null);
  // Долги исключаемого/блокируемого — предупреждение в диалоге (не блокирует)
  const pendingDebts = useMemberDebts(tripId, pending?.userId ?? null, !!pending && pending.kind !== "transfer");

  const ownerMember = members.find((m) => m.role === "owner");
  const isOwner = !!session?.user?.id && ownerMember?.id === session.user.id;
  const others = members.filter((m) => m.role !== "owner");

  const { data: bans, isError: bansError, refetch: refetchBans } = useQuery<BanRow[]>({
    queryKey: ["trip-bans", tripId],
    queryFn: async () => {
      const r = await fetch(`/api/participants/ban?tripId=${tripId}`);
      if (!r.ok) throw new Error("fetch bans failed");
      return r.json();
    },
    enabled: isOwner,
  });

  const memberAction = useMutation({
    mutationFn: async (opts: { url: string; method: "POST" | "DELETE" | "PATCH"; body?: Record<string, unknown> }) => {
      const r = await fetch(opts.url, {
        method: opts.method,
        headers: opts.body ? { "Content-Type": "application/json" } : undefined,
        body: opts.body ? JSON.stringify(opts.body) : undefined,
      });
      const json = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(json.error || "Не получилось");
      return json;
    },
    onSuccess: async (_result, { body, method }) => {
      setPending(null);
      setExpanded(null);
      await refetch();
      qc.invalidateQueries({ queryKey: ["trip-bans", tripId] });
      toast.success(method === "PATCH"
        ? body?.role === "owner" ? "Владение передано" : body?.role === "viewer" ? "Теперь доступно только чтение" : "Права участника восстановлены"
        : method === "POST" ? "Участник заблокирован" : "Состав поездки обновлён");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!isOwner && others.length === 0) return null;

  const fmtJoined = (ts?: string) =>
    ts ? new Date(ts).toLocaleDateString("ru-RU") : null;

  return (
    <>
      <div className={cn("space-y-2", detailed && "rounded-2xl border border-border p-3")}>
        <span className="text-sm font-semibold text-foreground">
          {detailed ? `Участники · ${members.length}` : "Управление участниками"}
        </span>
        <div className={cn(detailed ? "space-y-0.5" : "divide-y divide-border -mx-1")}>
          {(detailed ? members : others).map((m) => {
            const isRowOwner = m.role === "owner";
            const manageable = isOwner && !isRowOwner;
            return (
              <div key={m.id} className="py-2">
                <div className="flex min-w-0 items-center gap-2.5">
                  <UserAvatar name={m.name} emoji={m.emoji} color={m.color} avatarUrl={m.avatarUrl} className="size-9 shrink-0 text-base" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{m.name}</div>
                    <div className="flex items-center gap-1 text-xs text-muted-foreground">
                      {isRowOwner && <Crown className="size-3.5 text-amber-600 dark:text-amber-400" />}
                      {m.role === "viewer" && <Eye className="size-3.5" />}
                      {isRowOwner ? "Владелец" : m.role === "viewer" ? "Зритель" : "Участник"}
                      {detailed && m.joinedAt && <span className="truncate">· с {fmtJoined(m.joinedAt)}</span>}
                    </div>
                    {detailed && m.email && <div title={m.email} className="truncate text-xs text-muted-foreground">{m.email}</div>}
                  </div>
                  {manageable && (
                    <button type="button" className="flex min-h-11 items-center gap-1 rounded-xl px-2 text-xs font-medium hover:bg-accent" aria-expanded={expanded === m.id}
                      aria-label={`Управлять доступом · ${m.name}`} onClick={() => setExpanded(expanded === m.id ? null : m.id)}>
                      Доступ <ChevronDown className={cn("size-4 transition-transform", expanded === m.id && "rotate-180")} />
                    </button>
                  )}
                </div>
                {manageable && expanded === m.id && (
                  <fieldset disabled={memberAction.isPending} className="mt-2 grid gap-1 rounded-xl bg-muted/50 p-1 text-left text-sm disabled:opacity-60">
                    <p className="px-2 pt-2 text-xs leading-relaxed text-muted-foreground">
                      {m.role === "viewer" ? "Зритель читает чат и смотрит поездку. Участник может писать, добавлять места и расходы." : "Зритель не сможет изменять поездку и писать в чат. Если код был доступен участникам, он сменится для всех."}
                    </p>
                    <button
                      type="button"
                      title={m.role === "viewer" ? "Вернуть участником" : "Сделать зрителем (только смотрит)"}
                      aria-label={m.role === "viewer" ? `Вернуть ${m.name} участником` : `Сделать ${m.name} зрителем`}
                      onClick={() =>
                        memberAction.mutate({
                          url: `/api/participants/${m.id}?tripId=${tripId}`,
                          method: "PATCH",
                          body: { role: m.role === "viewer" ? "member" : "viewer" },
                        })
                      }
                      className="flex min-h-11 items-center gap-2 rounded-lg px-2 font-medium hover:bg-card"
                    >
                      {m.role === "viewer" ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                      {m.role === "viewer" ? "Вернуть права участника" : "Сделать зрителем"}
                    </button>
                    <button
                      type="button"
                      title="Передать владение"
                      aria-label={`Передать владение ${m.name}`}
                      onClick={() => setPending({ kind: "transfer", userId: m.id, name: m.name })}
                      className="flex min-h-11 items-center gap-2 rounded-lg px-2 hover:bg-card"
                    >
                      <Crown className="size-4" /> Передать владение
                    </button>
                    <button
                      type="button"
                      title="Исключить из поездки"
                      aria-label={`Исключить ${m.name}`}
                      onClick={() => setPending({ kind: "remove", userId: m.id, name: m.name })}
                      className="flex min-h-11 items-center gap-2 rounded-lg px-2 text-destructive hover:bg-card"
                    >
                      <UserMinus className="size-4" /> Исключить из поездки
                    </button>
                    <button
                      type="button"
                      title="Заблокировать в поездке"
                      aria-label={`Заблокировать ${m.name}`}
                      onClick={() => setPending({ kind: "ban", userId: m.id, name: m.name })}
                      className="flex min-h-11 items-center gap-2 rounded-lg px-2 text-destructive hover:bg-card"
                    >
                      <Ban className="size-4" /> Заблокировать
                    </button>
                  </fieldset>
                )}
              </div>
            );
          })}
        </div>
        {isOwner && bansError && (
          <button type="button" onClick={() => void refetchBans()} className="min-h-11 text-xs text-muted-foreground">
            Не удалось загрузить список блокировок. Повторить
          </button>
        )}
      </div>

      {isOwner && bans && bans.length > 0 && (
        <div className="rounded-2xl border border-destructive/20 p-3 space-y-2">
          <span className="text-[10px] font-bold uppercase tracking-wider text-destructive">
            Заблокированные
          </span>
          {bans.map((b) => (
            <div key={b.id} className="flex items-center gap-2.5">
              <span
                className="size-8 rounded-full grid place-items-center text-sm border-2 border-card shrink-0 opacity-80"
                style={{ background: b.user.color }}
              >
                {b.user.emoji}
              </span>
              <span className="text-xs font-medium truncate flex-1 min-w-0">{b.user.name}</span>
              <button
                type="button"
                disabled={memberAction.isPending}
                onClick={() =>
                  memberAction.mutate({
                    url: `/api/participants/ban?tripId=${tripId}&userId=${b.user.id}`,
                    method: "DELETE",
                  })
                }
                className="min-h-9 px-2.5 rounded-lg bg-secondary border border-border text-[11px] font-medium inline-flex items-center gap-1 hover:bg-accent transition-colors"
              >
                <ShieldCheck className="size-3.5" />
                Разблокировать
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Подтверждение */}
      <AlertDialog open={isOwner && !!pending && others.some((m) => m.id === pending.userId)} onOpenChange={(v) => !v && setPending(null)}>
        <AlertDialogContent className="max-w-sm rounded-3xl">
          {pending?.kind === "remove" && (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>Исключить {pending.name}?</AlertDialogTitle>
                <AlertDialogDescription>
                  Участник потеряет доступ и получит уведомление. Его траты останутся в бюджете. Код сменится для всех, старые приглашения перестанут работать.
                </AlertDialogDescription>
                <DebtWarning debts={pendingDebts.data} subject={`У ${pending.name}`} />
              </AlertDialogHeader>
              <AlertDialogFooter className="gap-2">
                <AlertDialogCancel className="mt-0 rounded-xl">Отмена</AlertDialogCancel>
                <AlertDialogAction
                  disabled={memberAction.isPending}
                  onClick={(e) => {
                    e.preventDefault();
                    memberAction.mutate({ url: `/api/participants/${pending.userId}?tripId=${tripId}`, method: "DELETE" });
                  }}
                  className="rounded-xl bg-destructive text-white hover:bg-destructive/90"
                >
                  Исключить
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          )}
          {pending?.kind === "ban" && (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>Заблокировать {pending.name}?</AlertDialogTitle>
                <AlertDialogDescription>
                  Участник будет исключён и не сможет вернуться по ссылке или коду приглашения — полезно, если ссылка
                  утекла. Получит уведомление.
                </AlertDialogDescription>
                <DebtWarning debts={pendingDebts.data} subject={`У ${pending.name}`} />
              </AlertDialogHeader>
              <AlertDialogFooter className="gap-2">
                <AlertDialogCancel className="mt-0 rounded-xl">Отмена</AlertDialogCancel>
                <AlertDialogAction
                  disabled={memberAction.isPending}
                  onClick={(e) => {
                    e.preventDefault();
                    memberAction.mutate({
                      url: "/api/participants/ban",
                      method: "POST",
                      body: { tripId, userId: pending.userId, reason: "Заблокирован владельцем" },
                    });
                  }}
                  className="rounded-xl bg-destructive text-white hover:bg-destructive/90"
                >
                  Заблокировать
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          )}
          {pending?.kind === "transfer" && (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>Передать владение {pending.name}?</AlertDialogTitle>
                <AlertDialogDescription>
                  Вы станете обычным участником. Новый владелец сможет менять состав поездки и решать, кто видит публичную страницу.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter className="gap-2">
                <AlertDialogCancel className="mt-0 rounded-xl">Отмена</AlertDialogCancel>
                <AlertDialogAction
                  disabled={memberAction.isPending}
                  onClick={(e) => {
                    e.preventDefault();
                    memberAction.mutate({
                      // /api/participants/[id] — единственный роут, который меняет role (передача владения);
                      // /api/trips/[id]/members/[id] role игнорирует: диалог писал «Готово», владелец не менялся
                      url: `/api/participants/${pending.userId}?tripId=${tripId}`,
                      method: "PATCH",
                      body: { role: "owner" },
                    });
                  }}
                  className="rounded-xl"
                >
                  Передать владение
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
