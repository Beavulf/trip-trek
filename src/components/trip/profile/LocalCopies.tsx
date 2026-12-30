"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { HardDrive, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { listTickets, purgeClosedTickets } from "@/lib/local-tickets";
import { OFFLINE_UPDATE, reviewTripCopies } from "@/lib/offline-copy";
import { pendingExpenses } from "@/lib/budget/offline-expenses";
import type { UserProfile } from "./types";

async function localData(profile: UserProfile) {
  // Источник членства — ответ профиля. Названия из старых копий не показываем.
  return Promise.all(profile.trips.map(async ({ id, title }) => {
    const { labels, grant, version } = reviewTripCopies(profile.id, id);
    const tickets = grant ? await listTickets(profile.id, id).then(list => list.length, () => null) : 0;
    return { id, title, labels, tickets, grant, version };
  }));
}

type Summary = Awaited<ReturnType<typeof localData>>[number];
type Target = Summary & { review: ReturnType<typeof reviewTripCopies>; pending: number };

export function LocalCopies({ profile }: { profile: UserProfile }) {
  const [target, setTarget] = useState<Target | null>(null);
  const [includeTickets, setIncludeTickets] = useState(false);
  const [busy, setBusy] = useState(false);
  const { data, isError, refetch } = useQuery({
    queryKey: ["profile-copies", profile.id, profile.trips.map(t => [t.id, t.title])],
    queryFn: () => localData(profile),
    networkMode: "always",
    retry: false,
    gcTime: 0,
  });
  useEffect(() => {
    function refresh(event: Event) {
      if (event instanceof StorageEvent && event.key && !event.key.startsWith("tt_offline_")) return;
      void refetch();
    }
    window.addEventListener("storage", refresh);
    window.addEventListener(OFFLINE_UPDATE, refresh);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener(OFFLINE_UPDATE, refresh);
    };
  }, [refetch]);
  function choose(row: Summary) {
    try {
      const review = reviewTripCopies(profile.id, row.id);
      if (row.grant !== review.grant || row.version !== review.version) throw new Error();
      setIncludeTickets(false);
      setTarget({ ...row, labels: review.labels, review, pending: pendingExpenses(profile.id, row.id).length });
    } catch {
      toast.error("Список изменился. Проверьте копии ещё раз.");
      void refetch();
    }
  }
  async function clear() {
    if (!target || busy || (!includeTickets && !target.labels.length)) return;
    setBusy(true);
    try {
      if (!profile.trips.some(t => t.id === target.id)) throw new Error();
      await target.review.clear(includeTickets && target.tickets ? purgeClosedTickets : undefined);
      toast.success("Выбранные копии удалены с устройства");
    } catch {
      toast.error("Не удалось подтвердить очистку. Проверьте список копий и доступ к хранилищу.");
    } finally {
      setTarget(null);
      setBusy(false);
      void refetch();
    }
  }
  const trips = data?.filter(row => row.labels.length || row.tickets);
  return <section aria-label="Данные на устройстве" className="space-y-2 rounded-2xl border p-3.5 text-sm">
    <h3 className="flex items-center gap-2 font-semibold"><HardDrive className="size-4" />Данные на устройстве</h3>
    <p className="text-xs leading-relaxed text-muted-foreground">
      Здесь видны копии из этого браузера или приложения. Очистка сохранит черновики, неотправленные фото и траты.
    </p>
    {isError ? <p role="alert">Проверьте вход и доступ к хранилищу.</p> :
      !trips ? <p role="status">Проверяем копии…</p> :
      <>
        {data?.some(row => row.tickets === null) && <p role="status">Не удалось проверить билеты. Они останутся на устройстве.</p>}
        {!trips.length && <p className="py-2 text-muted-foreground">Доступных копий нет.</p>}
        <ul className="divide-y">
          {trips.map(row => <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <div className="min-w-[7rem] flex-1 [overflow-wrap:anywhere]">
              <p className="font-medium">{row.title}</p>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                {[...row.labels, ...(row.tickets ? ["Билетов · " + row.tickets] : [])].join(", ")}
              </p>
            </div>
            <button type="button" className="inline-flex min-h-11 items-center gap-1 rounded-xl px-2 text-destructive hover:bg-destructive/10"
              onClick={() => choose(row)} aria-label={"Очистить копии · " + row.title}>
              <Trash2 className="size-4" />Очистить
            </button>
          </li>)}
        </ul>
      </>}
    <AlertDialog open={!!target} onOpenChange={open => { if (!open && !busy) setTarget(null); }}>
      <AlertDialogContent className="max-h-[90dvh] max-w-sm overflow-y-auto rounded-3xl">
        <AlertDialogHeader>
          <AlertDialogTitle>Очистить копии на этом устройстве?</AlertDialogTitle>
          <AlertDialogDescription className="[overflow-wrap:anywhere]">
            <span className="mb-2 block font-semibold text-foreground">{target?.title}</span>
            {target?.labels.length ? <span className="mb-2 block">{target.labels.join(", ")}.</span> : null}
            Сама поездка и данные у других участников сохранятся. Справка и чек-лист могут загрузиться снова при открытии.
            <span className="mt-2 block">Черновики, неотправленные фото и траты останутся на устройстве.</span>
            {target?.pending ? <span className="block font-medium">Трат без подтверждения · {target.pending}</span> : null}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {!!target?.tickets && <label className="flex cursor-pointer items-start gap-3 rounded-xl bg-muted p-3 text-sm">
          <input type="checkbox" className="mt-0.5 size-5 shrink-0" checked={includeTickets}
            disabled={busy} onChange={event => setIncludeTickets(event.target.checked)} />
          <span><span className="block font-semibold">Удалить личные билеты ({target.tickets})</span>
            <span className="text-xs text-muted-foreground">Проверьте, что у вас остались оригиналы. Восстановить эти файлы из поездки нельзя.</span>
          </span>
        </label>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Отмена</AlertDialogCancel>
          <AlertDialogAction disabled={busy || (!target?.labels.length && !includeTickets)}
            className="bg-destructive text-white hover:bg-destructive/90"
            onClick={event => { event.preventDefault(); void clear(); }}>
            {busy ? "Удаляем…" : "Удалить с устройства"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </section>;
}
