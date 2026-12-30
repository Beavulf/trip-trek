"use client";

import { useState } from "react";
import { CheckCircle2, Download, RefreshCw, WifiOff } from "lucide-react";
import { useIsOnline } from "@/hooks/use-is-online";
import { useTodayKey } from "@/hooks/use-today-key";
import { useSaveTravelPack } from "@/hooks/trip/use-save-travel-pack";
import type { DayWalk } from "@/lib/offline-walk";
import { cn } from "@/lib/utils";
import { MobileBottomSheet } from "../mobile-bottom-sheet";
import { TravelPackCard } from "./TravelPackCard";

type Props = {
  tripId?: string | null;
  userId?: string | null;
  canEdit: boolean;
  dayNumber?: number | null;
  walk?: DayWalk | null;
  className?: string;
  embedded?: boolean;
  active?: boolean;
};

function SavePath({ tripId, userId, canEdit, walk, className }: Props) {
  const online = useIsOnline();
  const { busy, error, success, save } = useSaveTravelPack(tripId!, userId!, canEdit);
  if (!walk) return null;
  return <div className="space-y-1">
    <button type="button" disabled={busy || !online} onClick={() => void save(walk)}
      className={cn("inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border bg-card px-3 text-sm font-medium hover:bg-accent disabled:opacity-70", className)}>
      {busy ? <RefreshCw className="size-4 motion-safe:animate-spin" aria-hidden /> :
        success ? <CheckCircle2 className="size-4 text-emerald-500" aria-hidden /> : <Download className="size-4" aria-hidden />}
      {busy ? "Сохраняем…" : success ? "Обновить копию пути" : "Сохранить путь без сети"}
    </button>
    <p role={error ? "alert" : "status"} className={cn("text-xs leading-relaxed text-muted-foreground", error && "text-destructive")}>
      {error || success || (online ? "Обновит «В дорогу» на этом устройстве. Добавим схему улиц и подсказки для выбранного дня."
        : "Подключитесь к сети, чтобы обновить копию. Сохранённые дни доступны в «В дорогу».")}
    </p>
  </div>;
}

export function OfflineMapButton({ active = true, ...props }: Props) {
  const { tripId, userId, canEdit, dayNumber, walk, className, embedded } = props;
  const [open, toggle] = useState(false);
  const online = useIsOnline();
  const today = useTodayKey();
  if (!active && open) toggle(false);
  if (!active || !tripId || !userId) return null;
  if (embedded) return <SavePath key={JSON.stringify([userId, tripId, walk?.dayNumber, walk?.points])} {...props} />;

  return <>
    <button type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => toggle(true)}
      className={cn("inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-secondary px-3 text-sm font-medium text-foreground hover:bg-accent", className)}>
      <WifiOff className="size-4" aria-hidden />Без сети
    </button>
    <MobileBottomSheet open={open} onOpenChange={toggle} title="Карта без сети" zIndexClass="z-[180]" maxWidthClass="sm:max-w-xl">
      <TravelPackCard key={tripId + ":" + userId} map="sheet" initialDay={dayNumber} walk={walk} userId={userId} tripId={tripId}
        canEdit={canEdit} online={online} today={today} />
    </MobileBottomSheet>
  </>;
}
