"use client";

import { memo, useMemo, useState } from "react";
import { AlertTriangle, Check, CloudUpload, Loader2, Pause, Play, RotateCcw, WifiOff, X } from "lucide-react";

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
import { useCurrentTripId } from "@/hooks/use-trip";
import { useStagedCount, useUploadPause, useUploadQueue } from "@/hooks/use-upload-queue";
import { getUploadQueue } from "@/lib/upload-queue/browser";
import type { JobView, PauseReason } from "@/lib/upload-queue/types";
import { useTripStore } from "@/lib/trip-store";
import { cn } from "@/lib/utils";
import { MobileBottomSheet } from "../mobile-bottom-sheet";
import { UploadThumb } from "./UploadThumb";

// Сколько плиток рисуем в менеджере: на 300 кадрах нужен счётчик и ошибки, а не стена превью
const VISIBLE_TILES = 60;

export const PAUSE_TEXT: Record<PauseReason, string> = {
  offline: "Нет сети. Продолжим автоматически, когда связь вернётся.",
  rate: "Слишком много загрузок подряд — продолжим автоматически",
  auth: "Проверьте вход в аккаунт, в котором выбрали фото. Затем обновите страницу.",
  user: "Загрузка на паузе",
};

const JobRow = memo(function JobRow({ job, currentTrip }: { job: JobView; currentTrip: boolean }) {
  const failed = job.status === "failed";
  const label = failed ? job.error || "Не удалось загрузить фото" :
    job.status === "preparing" ? "Готовим фото" :
    job.status === "uploading" ? "Загружаем" :
    job.error ? `${job.error}. Повторим автоматически.` :
    job.saved ? "В очереди на устройстве" : "Ждёт отправки";
  return (
    <li className="flex items-center gap-2 py-2">
      <div className="relative size-12 shrink-0 rounded-lg overflow-hidden bg-muted">
        <UploadThumb id={job.id} hasThumb={job.hasThumb} />
        {job.status === "uploading" && (
          <span className="absolute inset-0 grid place-items-center bg-black/40">
            <Loader2 className="size-5 animate-spin text-white" />
          </span>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{job.name}</p>
        {!currentTrip && <p className="text-xs text-muted-foreground">Другая поездка</p>}
        <p className={cn("text-xs leading-relaxed break-words", failed ? "text-red-700 dark:text-red-300" : "text-muted-foreground")}>
          {label}
        </p>
      </div>
      {failed && job.canRetry && (
        <button type="button" onClick={() => getUploadQueue().retry(job.id)}
          aria-label={`Повторить загрузку ${job.name}`} className="grid size-11 shrink-0 place-items-center rounded-xl bg-muted">
          <RotateCcw className="size-4" />
        </button>
      )}
      {failed && (
        <button type="button" onClick={() => getUploadQueue().remove(job.id)}
          aria-label={`Убрать из очереди ${job.name}`} className="grid size-11 shrink-0 place-items-center rounded-xl hover:bg-muted">
          <X className="size-4" />
        </button>
      )}
    </li>
  );
});

/** Шит «Загрузка фото»: прогресс, пауза, повтор упавших, отмена. Открывается с плашки и из тостов. */
export function UploadManager() {
  const open = useTripStore((s) => s.uploadManagerOpen);
  const setOpen = useTripStore((s) => s.setUploadManagerOpen);
  const snap = useUploadQueue();
  const pause = useUploadPause();
  const tripId = useCurrentTripId();
  const staged = useStagedCount(tripId);
  const [limit, setLimit] = useState(VISIBLE_TILES);
  const [confirmCancel, setConfirmCancel] = useState(false);

  const { stats } = snap;
  const pending = stats.waiting + stats.uploading;
  const { items, hidden } = useMemo(() => {
    const rank = (j: JobView) => (j.status === "failed" ? 0 : j.status === "uploading" ? 1 : 2);
    const sent = snap.jobs.filter((j) => j.committed).sort((a, b) => rank(a) - rank(b));
    return { items: sent.slice(0, limit), hidden: Math.max(0, sent.length - limit) };
  }, [snap.jobs, limit]);
  const retryable = snap.jobs.some((j) => j.committed && j.status === "failed" && j.canRetry);
  const progress = stats.sessionTotal > 0 ? stats.sessionDone / stats.sessionTotal : 0;
  const userPaused = pause === "user";

  const title =
    pending > 0
      ? `Загружено ${stats.sessionDone} из ${stats.sessionTotal}`
      : stats.failed > 0
        ? `Не загрузилось: ${stats.failed}`
        : "Всё загружено";

  return (
    <MobileBottomSheet
      open={open}
      onOpenChange={setOpen}
      title="Загрузка фото"
      titleIcon={<CloudUpload className="size-4" />}
    >
      <div className="space-y-3" aria-live="polite">
        <div>
          <div className="text-sm font-medium">{title}</div>
          {stats.sessionTotal > 0 && (
            <div className="mt-1.5 h-1.5 rounded-full bg-muted overflow-hidden">
              <div className="h-full bg-primary transition-all duration-300" style={{ width: `${progress * 100}%` }} />
            </div>
          )}
        </div>

        {pause && pending > 0 && (
          <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
            {pause === "offline" ? <WifiOff className="size-4 shrink-0" /> : <AlertTriangle className="size-4 shrink-0" />}
            {PAUSE_TEXT[pause]}
          </div>
        )}

        {snap.persistent && snap.jobs.some((j) => j.committed && j.status !== "failed" && !j.saved) && (
          <p className="text-xs text-muted-foreground">Ещё сохраняем фото. Пока не закрывайте приложение.</p>
        )}
        {!snap.persistent && pending > 0 && (
          <div className="rounded-xl border border-border px-3 py-2 text-xs text-muted-foreground">
            Очередь не сохраняется на устройстве — не закрывайте приложение, пока идёт загрузка.
          </div>
        )}

        {(pending > 0 || retryable) && (
          <div className="flex flex-wrap gap-2">
            {pending > 0 && (
              <button
                type="button"
                onClick={() => getUploadQueue().setUserPaused(!userPaused)}
                className="inline-flex items-center gap-1.5 min-h-11 px-3 rounded-xl border border-border text-sm font-medium active:scale-95 transition-transform"
              >
                {userPaused ? <Play className="size-4" /> : <Pause className="size-4" />}
                {userPaused ? "Продолжить" : "Пауза"}
              </button>
            )}
            {retryable && (
              <button
                type="button"
                onClick={() => getUploadQueue().retryFailed()}
                className="inline-flex items-center gap-1.5 min-h-11 px-3 rounded-xl bg-primary text-primary-foreground text-sm font-medium active:scale-95 transition-transform"
              >
                <RotateCcw className="size-4" />
                Повторить загрузку
              </button>
            )}
            {pending > 0 && (
              <button
                type="button"
                onClick={() => setConfirmCancel(true)}
                className="inline-flex items-center gap-1.5 min-h-11 px-3 rounded-xl text-sm font-medium text-red-600 dark:text-red-400 active:scale-95 transition-transform"
              >
                Отменить всё
              </button>
            )}
          </div>
        )}

        {items.length > 0 ? (
          <ul className="divide-y divide-border">
            {items.map((j) => (
              <JobRow key={j.id} job={j} currentTrip={j.tripId === tripId} />
            ))}
          </ul>
        ) : (
          <div className="py-6 text-center text-sm text-muted-foreground flex flex-col items-center gap-2">
            <Check className="size-6 text-emerald-500" />
            Очередь пуста
          </div>
        )}
        {hidden > 0 && (
          <button type="button" onClick={() => setLimit((n) => n + VISIBLE_TILES)} className="w-full min-h-11 text-sm font-medium text-primary">
            Показать ещё · осталось {hidden}
          </button>
        )}
        {staged > 0 && (
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              useTripStore.getState().setQuickAddOpen(true);
            }}
            className="w-full min-h-11 rounded-xl border border-dashed border-border text-sm text-muted-foreground active:scale-[0.98] transition-transform"
          >
            Не отправлено: {staged} — открыть выбор
          </button>
        )}
      </div>

      <AlertDialog open={confirmCancel} onOpenChange={setConfirmCancel}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Отменить загрузку?</AlertDialogTitle>
            <AlertDialogDescription>
              Очередь очистится для всех поездок на этом устройстве. Загруженные фото останутся в галереях.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Продолжить загрузку</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setConfirmCancel(false);
                getUploadQueue().cancelPending();
              }}
            >
              Отменить
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </MobileBottomSheet>
  );
}
