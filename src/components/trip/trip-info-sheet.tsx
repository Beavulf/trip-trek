"use client";

import { useDialogA11y } from "@/hooks/use-dialog-a11y";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { MobileBottomSheet } from "./mobile-bottom-sheet";
import {
  CalendarDays,
  Check,
  Copy,
  Loader2,
  Lock,
  LogOut,
  MapPin,
  Pencil,
  UserPlus,
  Users,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";
import { useMemberDebts } from "@/hooks/trip/use-member-debts";
import { DebtWarning } from "./debt-warning";
import { cn, plural } from "@/lib/utils";
import { useAuth } from "@/hooks/use-auth";
import { useTrip, useCurrentTripId } from "@/hooks/use-trip";
import { useTripStore } from "@/lib/trip-store";
import { X, Share2 } from "lucide-react";
import { DataBackup } from "./data-backup";
import { MemberManager } from "./member-manager";
import { PublicShareSettings } from "./trip-public-share";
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
import { formatTripDate, tripRangeKeys } from "@/lib/trip-days";

// Окно «О поездке»: всё о поездке на одном экране — статус, даты, бюджет,
// участники с датами вступления; владельцу — управление составом и статусом,
// остальным — выход из поездки. Открывается из шапки (ПК) и меню «Ещё» (мобайл).

const STATUS_META: Record<string, { label: string; color: string }> = {
  planning: { label: "Планируется", color: "#0ea5e9" },
  active: { label: "В пути", color: "#10b981" },
  completed: { label: "Завершена", color: "#94a3b8" },
};

export function TripInfoSheet({
  open,
  onOpenChange,
  onInvite,
  onShare,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onInvite: () => void;
  onShare: () => void;
}) {
  const tripId = useCurrentTripId();
  const { data: trip, refetch } = useTrip();
  const qc = useQueryClient();
  const { data: session } = useAuth();
  const setTripSwitcherOpen = useTripStore((s) => s.setTripSwitcherOpen);
  const [copied, setCopied] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [editTitle, setEditTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");

  // Переименование поездки (владелец): чип в шапке берёт title из списка
  // поездок, поэтому после сохранения инвалидируем и его
  const rename = useMutation({
    mutationFn: async (title: string) => {
      const r = await fetch(`/api/trip?tripId=${tripId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title }),
      });
      const json = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(json.error || "Не удалось сохранить");
      return json;
    },
    onSuccess: async () => {
      await refetch();
      qc.invalidateQueries({ queryKey: ["trips"] });
      toast.success("Название обновлено ✏️");
      setEditTitle(false);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const panel = useDialogA11y(open, () => {
    if (editTitle) setEditTitle(false);
    else if (!confirmLeave) onOpenChange(false);
  });

  const me = session?.user as { id?: string } | undefined;
  const myMember = trip?.participants.find((p) => p.id === me?.id);
  const isOwner = myMember?.role === "owner";

  const startEditTitle = () => {
    setTitleDraft(t?.title || "");
    setEditTitle(true);
  };

  const s = trip?.settings;
  const t = trip?.trip;
  const status = STATUS_META[t?.status || "planning"] || STATUS_META.planning;

  const range = s?.startDate && s?.totalDays ? tripRangeKeys({ startDate: s.startDate, totalDays: s.totalDays }) : null;
  const start = s?.startDate ?? null;
  const end = range?.lastKey ?? null;
  const fmt = (d: string | null) => (d ? formatTripDate(d, { day: "2-digit", month: "2-digit", year: "numeric" }) : "—");

  const canInvite = !!s?.inviteCode;

  const copyInvite = async () => {
    if (!s?.inviteCode) return;
    try {
      await navigator.clipboard.writeText(s.inviteCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      toast.success("Код скопирован 📋");
    } catch {
      toast.error("Не удалось скопировать");
    }
  };


  return (
    <>
      <MobileBottomSheet open={open} onOpenChange={onOpenChange} panelRef={panel}
        title="О поездке" zIndexClass="z-[200]" contentClassName="p-0 sm:p-0">
          {!tripId || !trip ? (
            <div className="p-6 space-y-3 text-center">
              <p className="text-sm font-medium">{!tripId ? "Нет активной поездки" : "Загружаем…"}</p>
              {!tripId && (
                <button
                  type="button"
                  onClick={() => {
                    onOpenChange(false);
                    setTripSwitcherOpen(true);
                  }}
                  className="inline-flex min-h-11 items-center rounded-xl bg-primary text-primary-foreground px-4 text-sm font-medium"
                >
                  Мои поездки →
                </button>
              )}
            </div>
          ) : (
            <div className="p-4 sm:p-5 space-y-4">
              {/* Шапка поездки */}
              <div className="flex items-start gap-3">
                <span
                  className="size-14 rounded-2xl grid place-items-center text-3xl shrink-0"
                  style={{ background: `${t?.coverColor || "#f97316"}22` }}
                >
                  {t?.coverEmoji || "🌏"}
                </span>
                <div className="flex-1 min-w-0">
                  {editTitle ? (
                    <div className="flex items-center gap-1.5">
                      <input
                        value={titleDraft}
                        onChange={(e) => setTitleDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.nativeEvent.isComposing && !rename.isPending && titleDraft.trim() && titleDraft.trim() !== t?.title) rename.mutate(titleDraft.trim());
                          if (e.key === "Escape") setEditTitle(false);
                        }}
                        maxLength={120}
                        autoFocus
                        aria-label="Название поездки"
                        className="min-w-0 flex-1 rounded-xl border border-input bg-background px-2.5 py-2 text-sm font-bold input-mobile"
                      />
                      <button
                        type="button"
                        onClick={() => titleDraft.trim() && rename.mutate(titleDraft.trim())}
                        disabled={rename.isPending || !titleDraft.trim() || titleDraft.trim() === (t?.title || "")}
                        aria-label="Сохранить название"
                        className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground transition-transform active:scale-95 disabled:opacity-50"
                      >
                        {rename.isPending ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditTitle(false)}
                        aria-label="Отменить правку"
                        className="grid size-9 shrink-0 place-items-center rounded-xl bg-secondary text-muted-foreground transition-transform active:scale-95"
                      >
                        <X className="size-4" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1">
                      <div className="min-w-0 [overflow-wrap:anywhere] font-bold text-base leading-snug">{t?.title}</div>
                      {isOwner && (
                        <button
                          type="button"
                          onClick={startEditTitle}
                          aria-label="Переименовать поездку"
                          title="Переименовать"
                          className="grid size-9 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground active:scale-90"
                        >
                          <Pencil className="size-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                  <div className="text-xs text-muted-foreground flex items-center gap-1 mt-0.5">
                    <MapPin className="size-3" />
                    {t?.destination}
                  </div>
                  <span
                    className="inline-block mt-1.5 -rotate-3 rounded-[4px] border-2 px-1.5 py-0.5 text-[8px] font-black uppercase tracking-[0.14em]"
                    style={{ color: status.color, borderColor: status.color, background: `${status.color}12` }}
                  >
                    {status.label}
                  </span>
                </div>
              </div>

              {/* Прогресс дня; до старта (currentDayNumber = 0) — дата старта вместо «День 0» */}
              <div>
                <div className="flex justify-between text-xs mb-1.5">
                  <span className="font-medium">
                    {trip.currentDayNumber < 1
                      ? `Поездка начнётся ${formatTripDate(s?.startDate ?? new Date(), { day: "numeric", month: "long" })}`
                      : `День ${trip.currentDayNumber} из ${s?.totalDays}`}
                  </span>
                  <span className="font-mono text-muted-foreground">{trip.dayProgress}%</span>
                </div>
                <div className="h-2 rounded-full bg-muted overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all"
                    style={{ width: `${trip.dayProgress}%`, background: t?.coverColor || "#f97316" }}
                  />
                </div>
              </div>

              {/* Учётная карточка */}
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-xl bg-secondary/50 p-2.5 col-span-2">
                  <div className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground/80 flex items-center gap-1">
                    <CalendarDays className="size-3" /> даты
                  </div>
                  <div className="text-sm font-semibold mt-0.5">
                    {fmt(start)} — {fmt(end)} · {s?.totalDays} {plural(s?.totalDays || 0, "день", "дня", "дней")}
                  </div>
                </div>
                <div className="rounded-xl bg-secondary/50 p-2.5">
                  <div className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground/80 flex items-center gap-1">
                    <Wallet className="size-3" /> бюджет
                  </div>
                  <div className="text-sm font-semibold mt-0.5 truncate">
                    {Math.round(s?.totalBudget || 0).toLocaleString("ru-RU")} {s?.currency}
                  </div>
                </div>
                <div className="rounded-xl bg-secondary/50 p-2.5">
                  <div className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground/80">
                    потрачено
                  </div>
                  <div className="text-sm font-semibold mt-0.5">
                    {Math.round(trip.totalSpent).toLocaleString("ru-RU")} {s?.currency}
                  </div>
                </div>
              </div>

              {/* Статус поездки — только владельцу */}
              {isOwner && (
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground/80 mb-1.5">
                    статус поездки
                  </p>
                  <StatusSwitch tripId={tripId} current={t?.status || "planning"} refetch={refetch} />
                </div>
              )}

              {/* Приглашение: код + кнопки; при запрете не-владельцу — пояснение */}
              {canInvite ? (
                <div className="rounded-2xl border border-border p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground/80">
                        код приглашения
                      </div>
                      <div className="font-mono font-black text-sm tracking-[0.12em] truncate">{s?.inviteCode}</div>
                    </div>
                    <button
                      type="button"
                      onClick={copyInvite}
                      aria-label="Скопировать код"
                      className={cn(
                        "size-10 rounded-xl grid place-items-center shrink-0 transition-colors",
                        copied ? "bg-green-500 text-white" : "bg-secondary hover:bg-accent"
                      )}
                    >
                      {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        onOpenChange(false);
                        onInvite();
                      }}
                      className="min-h-10 rounded-xl bg-primary text-primary-foreground text-xs font-semibold inline-flex items-center justify-center gap-1.5 active:scale-[0.98] transition-transform"
                    >
                      <UserPlus className="size-3.5" />
                      Пригласить
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onOpenChange(false);
                        onShare();
                      }}
                      className="min-h-10 rounded-xl bg-secondary border border-border text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-accent transition-colors"
                    >
                      <Share2 className="size-3.5" />
                      Карточка
                    </button>
                  </div>
                  {isOwner && (
                    <InvitePolicySwitch tripId={tripId} current={s?.allowMemberInvites !== false} refetch={refetch} />
                  )}
                </div>
              ) : (
                <div className="rounded-2xl border border-border p-3 flex items-center gap-2.5 text-muted-foreground">
                  <Lock className="size-4 shrink-0" />
                  <p className="text-xs leading-snug">
                    Попросите владельца поездки отправить приглашение.
                  </p>
                </div>
              )}
              {/* Публичная страница для родных — рядом с приглашением: участники копируют ссылку,
                  настройка (тумблер/срок/rotate) только владельцу */}
              {myMember?.role !== "viewer" && <PublicShareSettings tripId={tripId} canManage={isOwner} />}

              {/* Участники (с управлением для владельца) */}
              <MemberManager tripId={tripId} members={trip.participants} refetch={refetch} detailed />

              {/* Бэкап — полный дамп поездки, только владельцу (жил на вкладке «Инфо», где его никто не искал) */}
              {isOwner && <DataBackup />}

              {/* Действия с поездкой */}
              <div className="rounded-2xl border border-border divide-y divide-border overflow-hidden">
                {isOwner ? (
                  <div className="px-3.5 py-3 flex items-center gap-3">
                    <LogOut className="size-4 text-muted-foreground" />
                    <span className="flex-1 text-sm text-muted-foreground">
                      Владелец не может выйти — сначала передайте владение
                    </span>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmLeave(true)}
                    className="w-full flex items-center gap-3 px-3.5 py-3 text-sm text-destructive hover:bg-destructive/10 transition-colors text-left"
                  >
                    <LogOut className="size-4" />
                    <span className="flex-1 font-medium">Покинуть поездку</span>
                  </button>
                )}
              </div>
            </div>
          )}
      </MobileBottomSheet>

        {/* Подтверждение выхода */}
        <LeaveDialog
          open={confirmLeave}
          tripId={tripId}
          tripTitle={t?.title || ""}
          onClose={() => setConfirmLeave(false)}
          onLeft={() => {
            setConfirmLeave(false);
            onOpenChange(false);
            void refetch();
          }}
        />
    </>
  );
}

/** Кто может приглашать (владелец): все участники или только владелец */
function InvitePolicySwitch({
  tripId,
  current,
  refetch,
}: {
  tripId: string;
  current: boolean;
  refetch: () => Promise<unknown>;
}) {
  const [confirmRotate, setConfirmRotate] = useState(false);
  const patch = useMutation({
    mutationFn: async (allowMemberInvites: boolean | "rotate") => {
      const r = await fetch(`/api/trip?tripId=${tripId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(allowMemberInvites === "rotate" ? { rotateInvite: true } : { allowMemberInvites }),
      });
      const json = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(json.error || "Не удалось сохранить");
      return json;
    },
    onSuccess: async (_d, allow) => {
      await refetch();
      setConfirmRotate(false);
      toast.success(allow === "rotate" ? "Код приглашения обновлён" :
        allow ? "Участники могут приглашать друзей" : "Прежний код отключён. Приглашать можете только вы");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const options = [
    { value: true, label: "Участники", icon: Users },
    { value: false, label: "Только владелец", icon: Lock },
  ] as const;

  return (
    <div>
      <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-muted">
        {options.map((o) => {
          const Icon = o.icon;
          const active = current === o.value;
          return (
            <button
              key={String(o.value)}
              type="button"
              disabled={patch.isPending}
              onClick={() => current !== o.value && patch.mutate(o.value)}
              aria-pressed={active}
              className={cn(
                "min-h-9 rounded-xl text-[11px] font-semibold inline-flex items-center justify-center gap-1.5 transition-all disabled:opacity-50",
                active ? "bg-card shadow text-foreground" : "text-muted-foreground hover:text-foreground"
              )}
            >
              <Icon className="size-3.5" />
              {o.label}
            </button>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground mt-2 leading-snug">
        {current
          ? "Зрители не видят код. При выборе «Только владелец» старые приглашения перестанут работать."
          : "Код виден только вам. Если его узнал посторонний, смените код."}
      </p>
      {confirmRotate ? (
        <div className="mt-2 text-xs">
          <p>Все старые приглашения перестанут работать. Тем, кто ещё не вступил, понадобится новая ссылка.</p>
          <div className="flex gap-2">
            <button type="button" className="min-h-11 px-2 font-semibold text-primary" disabled={patch.isPending}
              onClick={() => patch.mutate("rotate")}>Сменить код</button>
            <button type="button" className="min-h-11 px-2" disabled={patch.isPending}
              onClick={() => setConfirmRotate(false)}>Отмена</button>
          </div>
        </div>
      ) : (
        <button type="button" className="min-h-11 text-xs font-medium text-primary" disabled={patch.isPending}
          onClick={() => setConfirmRotate(true)}>Сменить код приглашения</button>
      )}
    </div>
  );
}

/** Переключатель статуса (владелец): planning / active / completed */
function StatusSwitch({
  tripId,
  current,
  refetch,
}: {
  tripId: string;
  current: string;
  refetch: () => Promise<unknown>;
}) {
  const [saving, setSaving] = useState(false);
  const patch = useMutation({
    mutationFn: async (status: string) => {
      const r = await fetch(`/api/trip?tripId=${tripId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      const json = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(json.error || "Не удалось сохранить");
      return json;
    },
    onSuccess: async (_d, status) => {
      await refetch();
      toast.success(`Статус: ${STATUS_META[status]?.label || status}`);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="grid grid-cols-3 gap-1.5 p-1 rounded-2xl bg-muted">
      {Object.entries(STATUS_META).map(([key, meta]) => (
        <button
          key={key}
          type="button"
          disabled={patch.isPending}
          onClick={() => current !== key && patch.mutate(key)}
          className={cn(
            "min-h-10 rounded-xl text-xs font-semibold transition-all disabled:opacity-50",
            current === key ? "bg-card shadow text-foreground" : "text-muted-foreground hover:text-foreground"
          )}
        >
          {saving && patch.isPending ? <Loader2 className="size-3.5 animate-spin inline" /> : meta.label}
        </button>
      ))}
    </div>
  );
}

/** Выход из поездки (не владелец) */
function LeaveDialog({
  open,
  tripId,
  tripTitle,
  onClose,
  onLeft,
}: {
  open: boolean;
  tripId: string;
  tripTitle: string;
  onClose: () => void;
  onLeft: () => void;
}) {
  // Долги показываем заранее и не блокируем выход: они останутся в расчёте с пометкой «вышел»
  const debts = useMemberDebts(tripId, null, open);
  const leave = useMutation({
    mutationFn: async () => {
      const r = await fetch("/api/participants/leave", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tripId }),
      });
      const json = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(json.error || "Не удалось выйти");
      return json;
    },
    onSuccess: () => {
      toast.success(`Вы покинули «${tripTitle}»`);
      onLeft();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <AlertDialog open={open} onOpenChange={(v) => !v && onClose()}>
      <AlertDialogContent className="max-w-sm rounded-3xl">
        <AlertDialogHeader>
          <AlertDialogTitle>Покинуть «{tripTitle}»?</AlertDialogTitle>
          <AlertDialogDescription>
            Ты больше не будешь видеть поездку и её обновления. Вернуться можно только по новому приглашению владельца.
            Твои траты останутся в общем бюджете.
          </AlertDialogDescription>
          <DebtWarning debts={debts.data} subject="У тебя" />
        </AlertDialogHeader>
        <AlertDialogFooter className="gap-2">
          <AlertDialogCancel className="mt-0 rounded-xl">Остаться</AlertDialogCancel>
          <AlertDialogAction
            onClick={(e) => {
              e.preventDefault();
              leave.mutate();
            }}
            className="rounded-xl bg-destructive text-white hover:bg-destructive/90"
          >
            {leave.isPending ? <Loader2 className="size-4 animate-spin" /> : <LogOut className="size-4" />}
            Покинуть
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
