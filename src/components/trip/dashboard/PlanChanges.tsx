"use client";

import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { ChevronRight, History } from "lucide-react";
import { toast } from "sonner";
import { notifyOfflineChange, OFFLINE_UPDATE, readOfflineUser, seenStopsKey } from "@/lib/offline-copy";
import type { Day } from "@/lib/types";
import { changedStops, readSnapshot, snapshot } from "./plan-changes";

function subscribe(refresh: () => void) {
  window.addEventListener("storage", refresh);
  window.addEventListener(OFFLINE_UPDATE, refresh);
  return () => {
    window.removeEventListener("storage", refresh);
    window.removeEventListener(OFFLINE_UPDATE, refresh);
  };
}

export function PlanChanges({user, trip, days, onOpen}: {
  user: string; trip: string; days: Day[]; onOpen: (day: number | null) => void;
}) {
  const key = seenStopsKey(trip);
  const raw = useSyncExternalStore(subscribe, () => {
    if (readOfflineUser<{id:string}>()?.id !== user) return null;
    try { return localStorage.getItem(key); } catch { return null; }
  }, () => null);
  const previous = useMemo(() => readSnapshot(raw), [raw]);
  const current = useMemo(() => snapshot(days), [days]);
  const mark = useCallback((silent: boolean) => {
    if (readOfflineUser<{id:string}>()?.id !== user) return;
    try {
      // При одновременном открытии в двух вкладках не затираем новый снимок старым.
      if (localStorage.getItem(key) === raw) localStorage.setItem(key, JSON.stringify(current));
      notifyOfflineChange();
    } catch {
      if (!silent) toast.error("Не удалось запомнить просмотр. Проверьте место на устройстве.");
    }
  }, [key, user, raw, current]);
  useEffect(() => { if (!previous) mark(true); }, [previous, mark]);
  const changes = useMemo(() => previous ? changedStops(previous, current, days) : [], [previous, current, days]);
  if (!changes.length) return null;
  const rows = changes.map(change => (
    <button type="button" key={change.id} onClick={() => onOpen(change.day)}
      className="flex min-h-11 w-full items-center gap-2 rounded-lg px-1 text-left text-sm hover:bg-muted">
      {change.day && <span className="shrink-0 text-xs font-medium text-muted-foreground">День {change.day}</span>}
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{change.label}</span>
      <ChevronRight className="size-4 shrink-0" aria-hidden />
    </button>
  ));
  return <section data-trip-changes className="rounded-2xl border bg-card px-3 py-1">
    <div className="flex items-center justify-between gap-2">
      <h2 className="inline-flex items-center gap-2 text-sm font-semibold"><History className="size-4 text-primary" aria-hidden />Изменения в плане · {changes.length}</h2>
      <button type="button" className="min-h-11 px-2 text-sm font-semibold text-primary" onClick={() => mark(false)}>Понятно</button>
    </div>
    {rows.slice(0, 2)}
    {changes.length > 2 && <details><summary className="min-h-11 cursor-pointer py-3 text-sm text-muted-foreground">Ещё {changes.length - 2}</summary>{rows.slice(2)}</details>}
  </section>;
}
