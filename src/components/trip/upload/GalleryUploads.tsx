"use client";

import { memo, useMemo } from "react";
import { AlertCircle, Loader2, WifiOff } from "lucide-react";

import { useUploadPause, useUploadQueue } from "@/hooks/use-upload-queue";
import { useTripStore } from "@/lib/trip-store";
import type { JobView } from "@/lib/upload-queue/types";
import { cn } from "@/lib/utils";
import { PAUSE_TEXT } from "./UploadManager";
import { UploadThumb } from "./UploadThumb";

const RAIL_TILES = 24;

const RailTile = memo(function RailTile({ job }: { job: JobView }) {
  return (
    <div
      className={cn(
        "relative size-14 shrink-0 rounded-lg overflow-hidden bg-muted",
        job.status === "failed" && "ring-2 ring-red-500/70"
      )}
    >
      <UploadThumb id={job.id} hasThumb={job.hasThumb} />
      {job.status === "uploading" && (
        <span className="absolute inset-0 grid place-items-center bg-black/40">
          <Loader2 className="size-4 animate-spin text-white" />
        </span>
      )}
      {job.status === "failed" && (
        <span className="absolute inset-0 grid place-items-center bg-red-950/60 text-white">
          <AlertCircle className="size-5" />
        </span>
      )}
    </div>
  );
});

/**
 * Оптимистичная полоса в галерее: кадры видны сразу после «Загрузить», со своим состоянием,
 * а готовые превращаются в обычные плитки ниже (их строки приходят прямо из ответа сервера).
 */
export function GalleryUploads({ tripId, placeId, onDetails }: { tripId: string; placeId?: string; onDetails?: () => void }) {
  const snap = useUploadQueue();
  const pause = useUploadPause();
  const jobs = useMemo(
    () => snap.jobs.filter((j) => j.committed && j.tripId === tripId && (!placeId || j.placeId === placeId)),
    [snap.jobs, tripId, placeId]
  );
  if (jobs.length === 0) return null;

  const pending = jobs.filter((j) => j.status !== "failed").length;
  const failed = jobs.length - pending;
  const firstFailure = jobs.find((j) => j.status === "failed")?.error;
  const saving = jobs.some((j) => j.status !== "failed" && !j.saved);

  return (
    <section className="rounded-2xl border border-border bg-card p-3 space-y-2" aria-live="polite">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0 text-sm font-medium flex items-center gap-2">
          {pause === "offline" ? (
            <WifiOff className="size-4 shrink-0 text-amber-500" />
          ) : pending > 0 && !pause ? (
            <Loader2 className="size-4 shrink-0 animate-spin text-primary" />
          ) : null}
          <span className="truncate">
            {pending > 0 ? `В очереди · ${pending}` : `Не загружено · ${failed}`}
          </span>
        </div>
        <button
          type="button"
          onClick={() => {
            onDetails?.();
            useTripStore.getState().setUploadManagerOpen(true);
          }}
          className="shrink-0 min-h-11 px-2 text-xs font-medium text-primary active:scale-95 transition-transform"
        >
          Подробнее
        </button>
      </div>
      {pause && pending > 0 && <p className="text-xs text-amber-600 dark:text-amber-400">{PAUSE_TEXT[pause]}</p>}
      {pending > 0 && (
        <p className="text-xs text-muted-foreground">
          {!snap.persistent ? "Не закрывайте приложение до конца загрузки. Локальная копия недоступна."
            : saving ? "Готовим фото. Пока не закрывайте приложение."
            : "Фото сохранены на устройстве. После перезапуска загрузка продолжится."}
        </p>
      )}
      {firstFailure && <p className="text-xs text-red-700 dark:text-red-300">{firstFailure}</p>}
      <div className="chip-rail no-scrollbar gap-1.5">
        {jobs.slice(0, RAIL_TILES).map((j) => (
          <RailTile key={j.id} job={j} />
        ))}
      </div>
    </section>
  );
}
