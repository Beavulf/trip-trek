"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useCurrentTripId, useTrip } from "@/hooks/use-trip";
import { useAuth } from "@/hooks/use-auth";
import { useUploadQueue } from "@/hooks/use-upload-queue";
import { Camera, Check, Images, Loader2, MapPin, X } from "lucide-react";
import { toast } from "sonner";
import { ImageCompressError } from "@/lib/image-compress";
import { getUploadQueue } from "@/lib/upload-queue/browser";
import { prepareForUpload } from "@/lib/upload-queue/prepare";
import type { Prepared } from "@/lib/upload-queue/types";
import { validLocation } from "@/lib/map-location";
import { DayPicker } from "./DayPicker";
import { PhotoBatch } from "./PhotoBatch";
import { StickySubmit } from "./StickySubmit";

type PhotoPin =
  | { kind: "idle" | "requesting" | "denied" | "unavailable" | "timeout" }
  | { kind: "ready"; source: "exif" | "device"; coords: NonNullable<Prepared["coords"]>; address?: string };

// Одна операция на выбранный кадр. GPS и сжатие нельзя прервать в браузере,
// поэтому сверяем сигнал перед применением результата, в том числе при ошибке.
export function photoTasks() {
  let active: AbortController | null = null;
  const cancel = () => {
    active?.abort();
    active = null;
  };
  const begin = () => {
    cancel();
    active = new AbortController();
    return active.signal;
  };
  return {
    cancel,
    async prepare(file: File, show: (prepared: Prepared) => void, fail: (error: unknown) => void) {
      const signal = begin();
      try {
        const prepared = await prepareForUpload(file);
        if (!signal.aborted) show(prepared);
      } catch (error) {
        if (!signal.aborted) fail(error);
      }
    },
    locate(update: (pin: PhotoPin) => void) {
      const signal = begin();
      update({ kind: "requesting" });
      try {
        if (!navigator.geolocation) return update({ kind: "unavailable" });
        navigator.geolocation.getCurrentPosition(
          async ({ coords: { latitude: lat, longitude: lng } }) => {
            if (signal.aborted) return;
            const coords = { lat, lng };
            if (!validLocation(coords)) return update({ kind: "unavailable" });
            const point = { kind: "ready", source: "device", coords } as const;
            update(point);
            try {
              const r = await fetch(`/api/geocode?lat=${lat}&lng=${lng}`, { signal, cache: "no-store" });
              if (!r.ok || signal.aborted) return;
              const { address } = await r.json();
              if (!signal.aborted && typeof address === "string" && address.trim()) update({ ...point, address });
            } catch { /* Адрес необязателен. Координаты уже выбраны. */ }
          },
          ({ code }) => {
            if (!signal.aborted) update({ kind: code === 1 ? "denied" : code === 3 ? "timeout" : "unavailable" });
          },
          { enableHighAccuracy: false, timeout: 8000, maximumAge: 0 }
        );
      } catch {
        if (!signal.aborted) update({ kind: "unavailable" });
      }
    },
  };
}

export function photoPayload(file: Prepared, pin: PhotoPin) {
  // Удалённая метка из EXIF не должна вернуться при отправке.
  return {
    prepared: { ...file, coords: pin.kind === "ready" ? pin.coords : null },
    address: pin.kind === "ready" ? pin.address ?? null : null,
  };
}

const hints = {
  idle: "Метка на карте необязательна.",
  requesting: "Ищем точку. Можно отправить фото без неё.",
  denied: "Нет доступа к геолокации. Разрешите её в настройках или отправьте фото без метки.",
  unavailable: "Геолокация недоступна. Можно отправить фото без метки.",
  timeout: "Не удалось определить точку вовремя. Можно отправить фото без метки.",
};

interface PhotoFormProps {
  onDone: () => void;
}

export function PhotoForm({ onDone }: PhotoFormProps) {
  const tripId = useCurrentTripId();
  const { data: session } = useAuth();
  const userId = session?.user?.id ?? "";
  return <PhotoSelection key={`${userId}:${tripId}`} userId={userId} tripId={tripId} onDone={onDone} />;
}

function PhotoSelection({ onDone, userId, tripId }: PhotoFormProps & { userId: string; tripId: string }) {
  const { data: trip } = useTrip();
  const snap = useUploadQueue();
  // Невыбранный до конца выбор из галереи (в т.ч. восстановленный после закрытия приложения):
  // шит открывается сразу на нём, а не на пустых кнопках
  const stagedBatchId = useMemo(
    () => snap.jobs.find((j) => !j.committed && j.tripId === tripId)?.batchId ?? null,
    [snap.jobs, tripId]
  );
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const previewUrlRef = useRef<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  // Подготовленный кадр: сжатая копия + превью + EXIF + sha256 (одним проходом, как в очереди)
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [caption, setCaption] = useState("");
  const [selectedDay, setDayId] = useState("");
  const dayId = selectedDay && trip?.days.some(d => d.id === selectedDay) ? selectedDay
    : trip?.days.find(d => d.dayNumber === trip.currentDayNumber)?.id ?? trip?.days[0]?.id ?? "";
  const [tasks] = useState(photoTasks);
  const [pin, setPin] = useState<PhotoPin>({ kind: "idle" });
  const [processing, setProcessing] = useState(false);
  // Кадр отдан очереди и шит уезжает вниз: пока идёт exit-анимация, показываем «готово»,
  // а не мигаем стартовым экраном с кнопками «Снять / Из галереи»
  const [closing, setClosing] = useState(false);
  const finish = () => {
    setClosing(true);
    onDone();
  };
  const clearLocation = () => {
    tasks.cancel();
    setPin({ kind: "idle" });
  };
  const clearPreview = () => {
    clearLocation();
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    previewUrlRef.current = null;
    setPrepared(null);
    setPreview(null);
    setProcessing(false);
  };

  const onFile = (file: File) => {
    clearPreview();
    setProcessing(true);
    return tasks.prepare(file, (next) => {
      const previewUrl = URL.createObjectURL(next.file);
      previewUrlRef.current = previewUrl;
      setPreview(previewUrl);
      setPrepared(next);
      if (next.coords && validLocation(next.coords)) {
        setPin({ kind: "ready", coords: next.coords, source: "exif" });
      }
      setProcessing(false);
    }, (error) => {
      toast.error(error instanceof ImageCompressError
        ? error.message
        : "Не удалось обработать фото. Попробуйте снимок меньшего размера или JPEG.");
      clearPreview();
    });
  };

  useEffect(() => () => {
    tasks.cancel();
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
  }, [tasks]);

  // Фиксируем только уже выбранную метку. Отправка не ждёт ни GPS, ни адреса.
  const submit = () => {
    if (!prepared || !dayId) {
      toast.error(!dayId ? "Выберите день" : "Выберите фото");
      return;
    }
    if (!userId || !tripId) {
      toast.error("Войдите, чтобы добавить фото");
      return;
    }
    const queue = getUploadQueue();
    if (queue.knows(tripId, prepared.hash)) {
      toast.info("Это фото уже в поездке");
      return;
    }
    const queued = queue.addPrepared({
      userId, tripId, dayId,
      name: `photo-${Date.now()}.jpg`,
      ...photoPayload(prepared, pin),
      caption,
    });
    if (!queued) {
      toast.error("Сменился аккаунт. Выберите фото заново.");
      return;
    }
    clearPreview();
    setCaption("");
    toast.info("Фото в очереди", { id: "upload-result" });
    finish();
  };

  if (closing) {
    return (
      <div className="py-10 flex flex-col items-center gap-2 text-sm text-muted-foreground" role="status">
        <Check className="size-8 text-emerald-500" aria-hidden="true" />
        Добавлено в очередь
      </div>
    );
  }

  return (
    <div className="flex grow flex-col gap-3">
      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void onFile(f);
        }}
      />
      <input
        ref={galleryRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          // Мультивыбор: один файл — прежний одиночный флоу, пачка — батч
          const list = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (!list.length) return;
          if (list.length === 1 && !stagedBatchId) void onFile(list[0]);
          else if (userId && tripId) {
            clearPreview();
            // Пачка (или дописывание в уже начатый выбор): подготовка стартует сразу, в фоне
            const queued = getUploadQueue().stage({ userId, tripId, files: list, batchId: stagedBatchId ?? undefined });
            if (!queued) toast.error("Сменился аккаунт. Выберите фото заново.");
          }
        }}
      />

      {stagedBatchId ? (
        <PhotoBatch
          batchId={stagedBatchId}
          onDone={finish}
          onCancel={() => {}}
          onAddMore={() => galleryRef.current?.click()}
        />
      ) : (
        <>
          {preview ? (
            <div className="relative rounded-xl overflow-hidden border border-border">
              <img src={preview} alt="Выбранное фото" className="w-full max-h-60 object-cover" />
              <button
                type="button"
                onClick={clearPreview}
                className="absolute top-2 right-2 size-9 rounded-full bg-black/60 text-white grid place-items-center z-10"
                aria-label="Убрать фото"
              >
                <X className="size-4" />
              </button>
            </div>
          ) : processing ? (
            <div className="border-2 border-dashed border-primary/30 rounded-2xl py-10 flex flex-col items-center gap-2 text-primary bg-primary/5">
              <Loader2 className="size-8 animate-spin" />
              <span className="text-xs font-medium">Обрабатываем фото…</span>
            </div>
          ) : (
            <div className="grid gap-2">
              <button
                type="button"
                onClick={() => cameraRef.current?.click()}
                className="h-16 rounded-2xl bg-gradient-to-br from-orange-500 to-rose-500 text-white text-base font-semibold shadow-lg shadow-orange-500/25 flex items-center justify-center gap-2.5 transition-transform active:scale-[0.98]"
              >
                <Camera className="size-6" strokeWidth={2.2} />
                Снять фото
              </button>
              <button
                type="button"
                onClick={() => galleryRef.current?.click()}
                className="h-12 rounded-2xl border-2 border-dashed border-border text-muted-foreground hover:border-primary hover:text-primary transition-colors flex items-center justify-center gap-2 text-sm font-medium"
              >
                <Images className="size-5" />
                Из галереи
              </button>
            </div>
          )}

          {prepared && (
            <div className="flex flex-wrap items-center gap-x-2 rounded-xl bg-muted/50 px-3 py-1 text-xs">
              <div role="status" className="min-w-0 flex-1 basis-36 py-1 leading-relaxed text-muted-foreground">
                {pin.kind === "ready" ? <>
                  <span className="flex items-center gap-1 font-medium text-foreground">
                    <MapPin className="size-3.5 text-emerald-600" aria-hidden />
                    {pin.source === "exif" ? "Метка из фото" : "Метка с устройства"}
                  </span>
                  <span className="line-clamp-2 [overflow-wrap:anywhere]">
                    {pin.address || `${pin.coords.lat.toFixed(5)}, ${pin.coords.lng.toFixed(5)}`}
                  </span>
                </> : hints[pin.kind]}
              </div>
              {pin.kind === "ready" || pin.kind === "requesting" ? (
                <button type="button" onClick={clearLocation} className="min-h-11 px-1 text-sm font-medium text-primary">
                  {pin.kind === "ready" ? "Убрать метку" : "Отменить"}
                </button>
              ) : (
                <button type="button" onClick={() => tasks.locate(setPin)}
                  className="inline-flex min-h-11 items-center gap-1 px-1 text-sm font-medium text-primary">
                  <MapPin aria-hidden className="size-4" />
                  {pin.kind === "idle" ? "Моё местоположение" : "Повторить"}
                </button>
              )}
            </div>
          )}

          <input
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            onKeyDown={(e) => {
              // Enter закрывает клавиатуру вместо отправки — подпись опциональна
              if (e.key === "Enter") e.currentTarget.blur();
            }}
            enterKeyHint="done"
            placeholder="Подпись (необязательно)"
            maxLength={300}
            className="w-full rounded-xl border border-input bg-background px-3 py-2.5 text-base input-mobile"
          />

          <div>
            <label className="text-xs text-muted-foreground mb-1 block">День</label>
            <DayPicker value={dayId} onChange={setDayId} />
          </div>

          <StickySubmit>
            <button
              type="button"
              onClick={submit}
              disabled={!prepared || !dayId || processing}
              className="w-full rounded-xl bg-primary text-primary-foreground py-3.5 text-base font-medium flex items-center justify-center gap-2 disabled:opacity-50 min-h-[48px] transition-transform active:scale-[0.98]"
            >
              {processing ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
              {processing ? "Обработка…" : "Добавить фото"}
            </button>
          </StickySubmit>
        </>
      )}
    </div>
  );
}
