"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Laptop, Loader2, RefreshCw, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useIsOnline } from "@/hooks/use-is-online";
import { OFFLINE_UPDATE, readOfflineUser } from "@/lib/offline-copy";
import { MobileBottomSheet } from "../mobile-bottom-sheet";
import { PasswordSettings } from "./ProfileSettings";
import { LocalCopies } from "./LocalCopies";
import { TwoFactorSettings } from "./TwoFactorSettings";
import { useSecuritySessions, type RevokeTarget, type LoginSession } from "./use-security-sessions";
import type { UserProfile } from "./types";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  profile: UserProfile;
  onSignOut: () => void;
};

function subscribe(refresh: () => void) {
  window.addEventListener("storage", refresh);
  window.addEventListener(OFFLINE_UPDATE, refresh);
  return () => {
    window.removeEventListener("storage", refresh);
    window.removeEventListener(OFFLINE_UPDATE, refresh);
  };
}
const deviceUser = () => readOfflineUser<{ id: string }>()?.id ?? "";

export function SecuritySheet({ open, onOpenChange, profile, onSignOut }: Props) {
  return (
    <MobileBottomSheet open={open} onOpenChange={onOpenChange} title="Безопасность"
      titleIcon={<ShieldCheck className="size-5 text-primary" />} maxWidthClass="sm:max-w-lg">
      <SecurityPanel profile={profile} onSignOut={onSignOut} />
    </MobileBottomSheet>
  );
}

function SecurityPanel({ profile, onSignOut }: Pick<Props, "profile" | "onSignOut">) {
  const client = useQueryClient();
  const owner = useSyncExternalStore(subscribe, deviceUser, () => "");
  const [initial] = useState(deviceUser);
  const changed = owner !== initial || (!!owner && owner !== profile.id);
  useEffect(() => {
    if (changed) void client.invalidateQueries({ queryKey: ["auth-session"] });
  }, [changed, client]);
  if (changed) return <p role="status">Аккаунт изменился. Откройте профиль заново.</p>;
  return <div className="space-y-3">
    <TwoFactorSettings />
    <PasswordSettings />
    <Sessions userId={profile.id} onSignOut={onSignOut} />
    <LocalCopies profile={profile} />
  </div>;
}

const date = new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium", timeStyle: "short" });
const display = (stamp: string) => date.format(new Date(stamp));
const action = "min-h-11 rounded-xl px-2 text-sm font-medium hover:bg-muted disabled:opacity-50";

function Device({ session, disabled, onClick }: { session: LoginSession; disabled: boolean; onClick: () => void }) {
  return <li className="flex items-center justify-between gap-2 py-3">
    <div className="min-w-0 space-y-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">
      {session.current && <p className="font-semibold text-primary">Текущий сеанс</p>}
      <p className="text-sm font-semibold text-foreground">{session.device || "Неизвестное устройство"}</p>
      <p>Вход · {display(session.createdAt)}</p>
      <p>{session.current ? "Действует до " + display(session.expiresAt) : "Активность · " + display(session.lastSeenAt)}</p>
    </div>
    <button type="button" className={action + " shrink-0 text-destructive"} disabled={disabled}
      aria-label={session.current ? "Выйти на этом устройстве" : "Завершить сеанс · " + session.device}
      onClick={onClick}>{session.current ? "Выйти" : "Завершить"}</button>
  </li>;
}

function Sessions({ userId, onSignOut }: { userId: string; onSignOut: () => void }) {
  const online = useIsOnline();
  const { sessions, revoke } = useSecuritySessions(userId);
  const [target, setTarget] = useState<RevokeTarget | null>(null);
  const data = sessions.isError ? null : sessions.data;
  const busy = sessions.isFetching || revoke.isPending;
  const disabled = busy || !online;
  const all = target?.other === "others";
  const other = target?.other === "others" ? null : target?.other;
  function confirm() {
    if (!target || disabled || !data) return;
    revoke.mutate(target, {
      onSuccess: () => toast.success(all ? "Остальные сеансы завершены" : "Сеанс завершён"),
      onError: error => toast.error(error.message),
      onSettled: () => setTarget(null),
    });
  }
  return <section aria-label="Устройства" className="rounded-2xl border p-3.5 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-x-1">
      <h3 className="flex items-center gap-2 font-semibold"><Laptop className="size-4" />Устройства</h3>
      <button type="button" disabled={disabled} onClick={() => void sessions.refetch()}
        className={action + " inline-flex items-center gap-1 text-primary"}>
        <RefreshCw className={"size-4 " + (sessions.isFetching ? "motion-safe:animate-spin" : "")} />Обновить
      </button>
    </div>
    {!online ? <p role="status">Для проверки сеансов подключитесь к интернету.</p> :
      sessions.isError ? <p role="alert">Не удалось проверить сеансы. Нажмите «Обновить».</p> :
      !data ? <p role="status" className="min-h-24 py-3 text-muted-foreground">Проверяем сеансы…</p> :
      <>
        <p className="text-xs text-muted-foreground">Один телефон может появиться несколько раз, если вы входили через приложение и браузер.</p>
        <ul className="divide-y">
          <Device session={data.current} disabled={disabled} onClick={onSignOut} />
          {data.others.map(session => <Device session={session} key={session.id} disabled={disabled}
            onClick={() => setTarget({ currentId: data.current.id, other: session })} />)}
        </ul>
        {!data.others.length && <p className="mb-2 text-xs text-muted-foreground">Других активных сеансов в списке нет. Старые входы появятся после подключения устройства.</p>}
        <button type="button" disabled={disabled} className={action + " w-full bg-destructive/10 text-destructive"}
          onClick={() => setTarget({ currentId: data.current.id, other: "others" })}>
          Завершить все другие сеансы
        </button>
      </>}
    <AlertDialog open={!!target && !!data} onOpenChange={open => { if (!open && !revoke.isPending) setTarget(null); }}>
      <AlertDialogContent className="max-w-sm rounded-3xl">
        <AlertDialogHeader>
          <AlertDialogTitle>{all ? "Завершить все другие сеансы?" : "Завершить сеанс?"}</AlertDialogTitle>
          <AlertDialogDescription className="[overflow-wrap:anywhere]">
            {other && <span className="mb-2 block font-semibold">{other.device} · вход {display(other.createdAt)}</span>}
            {all ? "На остальных устройствах и в других браузерах потребуется новый вход." : "Для продолжения в этом сеансе потребуется новый вход."}
            {" "}Здесь вы останетесь в аккаунте. Копии на другом устройстве могут быть доступны, пока оно без сети.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={revoke.isPending}>Отмена</AlertDialogCancel>
          <AlertDialogAction className="bg-destructive text-white hover:bg-destructive/90"
            disabled={disabled} onClick={event => { event.preventDefault(); confirm(); }}>
            {revoke.isPending && <Loader2 className="size-4 animate-spin" />}
            {all ? "Завершить остальные" : "Завершить сеанс"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </section>;
}
