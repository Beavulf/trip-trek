"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import {
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Map as MapIcon,
  MapPin,
  Navigation,
  NotebookPen,
  Pencil,
  Star,
  Trash2,
  X,
} from "lucide-react";
import {
  usePhotos,
  useDeletePhoto,
  useUpdatePhoto,
  useUpdatePlace,
  useCurrentTripId,
  useDeletePlace,
  useLodgings,
  useRouteDays,
  useTrip,
} from "@/hooks/use-trip";
import { useAuth } from "@/hooks/use-auth";
import { useTripStore } from "@/lib/trip-store";
import { focusOnMap } from "@/lib/map-bus";
import { CATEGORY_META, type Place, type Photo } from "@/lib/types";
import { draftFromPlace, placeEdit, type PlaceDraft, type PlaceExpected } from "@/lib/place-draft";
import { PlaceConflictError } from "@/hooks/trip/use-places";
import { timeLabel } from "@/lib/time-of-day";
import { flatRoutePlaces } from "@/lib/route-threads";
import { directionsUrl } from "@/lib/place-links";
import { useDialogA11y } from "@/hooks/use-dialog-a11y";
import { MobileBottomSheet } from "../mobile-bottom-sheet";
import { toast } from "sonner";
import { cn, formatLatLng } from "@/lib/utils";
import { getUploadQueue } from "@/lib/upload-queue/browser";
import { GalleryUploads } from "../upload/GalleryUploads";
import { PhotoLightbox } from "../photo-lightbox";
import { PlaceForm } from "../place-form";
import { MapPicker } from "../map-picker";

interface PlaceDialogProps {
  place: Place | null;
  /** Символ валюты поездки для поля бюджета */
  currency?: string;
  onClose: () => void;
}

const fieldLabels = {
  name: "Название", category: "Категория", description: "Описание", address: "Адрес",
  timeOfDay: "Время", budget: "Бюджет", lat: "Широта", lng: "Долгота", notes: "Заметка",
};

function ConflictNotice({ current, fields, pending, accept, save }: {
  current: Place;
  fields: (keyof PlaceExpected)[];
  pending: boolean;
  accept: () => void;
  save: () => void;
}) {
  return (
    <div role="alert" className="mt-2 space-y-2 rounded-xl border border-border bg-secondary/60 p-3 text-sm">
      <p className="font-medium">Место уже изменили. Ваш текст остался в форме.</p>
      <p className="text-xs text-muted-foreground">Сейчас в маршруте</p>
      {fields.map((key) => {
        const value = key === "category" ? CATEGORY_META[current.category]?.label ?? current.category
          : key === "timeOfDay" ? timeLabel(current.timeOfDay, { fallback: current.timeOfDay || "Не указано" })
          : current[key];
        return (
          <div key={key} className="whitespace-pre-wrap break-words">
            <strong>{fieldLabels[key]}</strong> — {value === null || value === "" ? "Не указано" : value}
          </div>
        );
      })}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={pending} onClick={accept} className="min-h-11 flex-1 rounded-lg bg-card px-2 font-medium">
          Принять из маршрута
        </button>
        <button type="button" disabled={pending} onClick={save} className="min-h-11 flex-1 rounded-lg bg-primary px-2 font-medium text-primary-foreground">
          Сохранить мою версию
        </button>
      </div>
    </div>
  );
}

export function PlaceDialog({ place, currency, onClose }: PlaceDialogProps) {
  // Последнее не-null место держим до конца exit-анимации — иначе unmount её убивает.
  // Обновляем прямо в рендере (легальный паттерн «track previous»), а не в эффекте.
  // lastProp отделяет «юзер кликнул другое место» от внутренней навигации
  // (кнопки «дальше/назад» меняют shown, не трогая проп родителя).
  const [shown, setShown] = useState<Place | null>(null);
  const [lastProp, setLastProp] = useState<Place | null>(null);
  if (place) {
    if (place !== lastProp) {
      setLastProp(place);
      setShown(place);
    }
  } else if (lastProp !== null) {
    // Закрыт: чистим якорь, чтобы повторное открытие того же места из кэша
    // (та же идентичность объекта) снова синхронизировалось
    setLastProp(null);
  }

  if (typeof document === "undefined" || !shown) return null;

  return (
    <PlaceDialogBody
      key={shown.id}
      place={shown}
      open={!!place}
      currency={currency}
      onClose={onClose}
      onNavigate={setShown}
    />
  );
}

function PlaceDialogBody({
  place,
  open,
  currency,
  onClose,
  onNavigate,
}: {
  place: Place;
  open: boolean;
  currency?: string;
  onClose: () => void;
  /** Внутренняя навигация по маршруту: кнопки «назад/дальше» в карточке */
  onNavigate: (p: Place) => void;
}) {
  const reduceMotion = useReducedMotion();
  const update = useUpdatePlace();
  const tripId = useCurrentTripId();
  const updPhoto = useUpdatePhoto();
  const delPhoto = useDeletePhoto();
  const inputRef = useRef<HTMLInputElement>(null);
  // Фокус-трап и возврат фокуса; Escape ведёт локальный обработчик ниже (свернуть форму → закрыть)
  const panelRef = useDialogA11y<HTMLDivElement>(open);
  const [noteDraft, setNoteDraft] = useState<{ value: string; base: string | null; conflict?: Place } | null>(null);
  const [editing, setEditing] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const { data: days } = useRouteDays();
  const setActiveTab = useTripStore((s) => s.setActiveTab);
  const { data: placePhotos, isError: photoError, isPending: photoLoading, error: photoFailure, refetch: refreshPhotos } = usePhotos(undefined, place.id);

  // Обновление по WS не должно незаметно сдвигать базу сравнения открытой формы.
  const [draft, setDraft] = useState<PlaceDraft>(() => draftFromPlace(place));
  const [editBase, setEditBase] = useState(place);
  const [editConflict, setEditConflict] = useState<Place | null>(null);

  // Свежая версия места из кэша дней — статус/рейтинг/заметки отражаются сразу
  const fresh: Place =
    days?.flatMap((d) => d.places).find((p) => p.id === place.id) ?? place;
  const baseDraft = useMemo(() => draftFromPlace(fresh), [fresh]);

  // После загрузки фото обновляется и маршрут. Не затираем ещё не отправленный текст.
  const notes = noteDraft?.value ?? fresh.notes ?? "";
  if (noteDraft && !noteDraft.conflict && notes === (fresh.notes ?? "")) setNoteDraft(null);

  // Escape: сначала сворачивает форму редактирования, затем закрывает диалог
  useEffect(() => {
    if (!open || mapOpen || lightboxIdx !== null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (editing) {
        setEditing(false);
        setDraft(baseDraft);
      } else {
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, editing, mapOpen, lightboxIdx, baseDraft, onClose]);

  const resetForm = () => setDraft(baseDraft);

  const day = days?.find((d) => d.id === fresh.dayId) ?? days?.find((d) => d.id === place.dayId);
  const accessLost = [401, 403, 404].includes((photoFailure as { status?: number })?.status ?? 0);
  const photos = !accessLost && Array.isArray(placePhotos) ? placePhotos : [];

  // Соседние места по порядку обхода маршрута (дни → слот времени → order)
  const routeSeq = useMemo(() => (days ? flatRoutePlaces(days) : []), [days]);
  const seqIdx = routeSeq.findIndex((p) => p.id === fresh.id);
  const prevPlace = seqIdx > 0 ? routeSeq[seqIdx - 1] : null;
  const nextPlace = seqIdx >= 0 && seqIdx < routeSeq.length - 1 ? routeSeq[seqIdx + 1] : null;

  // Права на фото: автор или владелец поездки
  const { data: session } = useAuth();
  const currentUserId = (session?.user as { id?: string } | undefined)?.id || "";
  const { data: tripCtx } = useTrip();
  const myRole = tripCtx?.participants?.find((p) => p.id === currentUserId)?.role;
  const isOwner = myRole === "owner";
  // Зритель только смотрит: API принимает правки лишь от редакторов
  const canEdit = !accessLost && !!myRole && myRole !== "viewer";
  const { data: lodgings } = useLodgings();
  const linkedLodging = fresh.lodgingId ? lodgings?.find((l) => l.id === fresh.lodgingId) : undefined;

  const togglePhotoFavorite = (p: Photo) => {
    updPhoto.mutate(
      { id: p.id, patch: { isFavorite: !p.isFavorite } },
      {
        onSuccess: () => toast.success(p.isFavorite ? "Убрано из избранного" : "В избранном ⭐"),
        onError: (e) => toast.error(e instanceof Error ? e.message : "Не удалось обновить"),
      },
    );
  };

  const savePhotoEdit = async (photoId: string, patch: { caption?: string | null; dayId?: string }) => {
    try {
      await updPhoto.mutateAsync({ id: photoId, patch });
      toast.success("Изменения сохранены");
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Не удалось сохранить");
      return false;
    }
  };

  const deletePhoto = (photoId: string) => {
    delPhoto.mutate(photoId, {
      onSuccess: () => toast.success("Фото удалено"),
      onError: (e) => toast.error(e instanceof Error ? e.message : "Не удалось удалить"),
    });
  };
  const meta = CATEGORY_META[fresh.category];
  const visited = fresh.status === "visited";

  // Обновление от другого участника не превращает его правки в наш PATCH.
  const edit = placeEdit(editBase, draft, editConflict);
  const editDirty = Object.keys(edit.patch).length > 0;
  const startEditing = () => {
    setEditBase(fresh);
    setEditConflict(null);
    setDraft(baseDraft);
    setEditing(true);
  };

  const saveNotes = async () => {
    if (!noteDraft) return;
    try {
      const expected = { notes: noteDraft.conflict ? noteDraft.conflict.notes : noteDraft.base };
      await update.mutateAsync({ id: fresh.id, notes, expected });
      setNoteDraft({ value: notes, base: notes || null });
      toast.success("Заметка сохранена");
    } catch (e) {
      if (e instanceof PlaceConflictError) setNoteDraft({ ...noteDraft, conflict: e.current });
      else toast.error(e instanceof Error ? e.message : "Не удалось сохранить заметку");
    }
  };

  const saveEdits = async () => {
    if (!draft.name.trim()) {
      toast.error("Название не может быть пустым");
      return;
    }
    try {
      await update.mutateAsync({ id: fresh.id, ...edit.patch, expected: edit.expected });
      toast.success("Изменения сохранены");
      setEditing(false);
    } catch (e) {
      if (e instanceof PlaceConflictError) setEditConflict(e.current);
      else toast.error(e instanceof Error ? e.message : "Не удалось сохранить изменения");
    }
  };

  const onFiles = (input: HTMLInputElement) => {
    const files = Array.from(input.files ?? []);
    input.value = "";
    if (!files.length) return;
    if (!canEdit || !fresh.dayId || !tripId || !currentUserId) {
      toast.error("Сейчас нельзя добавить фото к этому месту. Обновите маршрут.");
      return;
    }
    const batch = getUploadQueue().stage({
      files, userId: currentUserId, tripId, target: { placeId: fresh.id, dayId: fresh.dayId },
    });
    if (!batch) toast.error("Сменился аккаунт. Выберите фото заново.");
  };

  const toggleVisited = async () => {
    try {
      await update.mutateAsync({ id: fresh.id, status: visited ? "planned" : "visited" });
      toast.success(visited ? "Место возвращено в план" : "Место отмечено как посещённое");
    } catch {
      toast.error("Не удалось обновить статус");
    }
  };

  const focusOnMapHandler = () => {
    focusOnMap({ lat: fresh.lat, lng: fresh.lng, placeId: fresh.id });
    setActiveTab("map");
    onClose();
  };

  const moveToDay = async (targetDayId: string, dayNumber: number) => {
    if (targetDayId === fresh.dayId) return;
    try {
      await update.mutateAsync({ id: fresh.id, dayId: targetDayId });
      toast.success(`Перенесено в День ${dayNumber}`, { description: fresh.name });
    } catch {
      toast.error("Не удалось перенести место");
    }
  };

  return (
    <>
    <MobileBottomSheet
      open={open}
      onOpenChange={onClose}
      maxWidthClass="sm:max-w-lg"
      maxHeightClass="max-h-[88dvh]"
      contentClassName="p-4 sm:p-5 space-y-4"
      panelRef={panelRef}
      role="dialog"
      ariaLabel={fresh.name}
      header={
        <div className="sticky top-0 bg-card/95 backdrop-blur px-4 sm:px-5 py-3 border-b border-border flex items-start gap-3 shrink-0 z-10">
          <div
            className="size-11 sm:size-12 rounded-xl grid place-items-center text-xl sm:text-2xl shrink-0"
            style={{ background: `${meta?.color}22` }}
          >
            {meta?.emoji}
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-xs text-muted-foreground flex items-center gap-1 flex-wrap break-words">
              <span className="min-w-0 truncate">
                День {day?.dayNumber} · {day?.city}
              </span>
              <span
                className="hidden sm:inline rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium"
              >
                {meta?.label}
              </span>
            </div>
            <h2 className="font-bold text-base sm:text-lg leading-tight mt-0.5 break-words line-clamp-3" title={fresh.name}>{fresh.name}</h2>
            {fresh.address && (
              <div className="text-[11px] text-muted-foreground mt-0.5 flex items-start gap-1">
                <MapPin className="size-2.5 mt-0.5 shrink-0" />
                <span className="line-clamp-2 break-words">{fresh.address}</span>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="size-11 rounded-full hover:bg-accent grid place-items-center shrink-0"
            aria-label="Закрыть"
          >
            <X className="size-4" />
          </button>
        </div>
      }
    >
      <div className="space-y-4">
          {fresh.description && !editing && (
            <p className="text-sm text-foreground/90 leading-relaxed whitespace-pre-wrap break-words">{fresh.description}</p>
          )}

          {/* Отель перенесён в «Жильё»: сумма считается там, поэтому правка бюджета здесь на план не влияет */}
          {linkedLodging && (
            <button
              type="button"
              onClick={() => {
                onClose();
                setActiveTab("lodging");
              }}
              className="w-full min-h-11 rounded-xl border border-border px-3 text-left text-xs text-muted-foreground hover:bg-accent/50 transition-colors"
            >
              Запись относится к жилью «{linkedLodging.name}», сумма считается там
            </button>
          )}

          {/* Главные действия */}
          <div className="grid grid-cols-2 gap-2">
            {canEdit && (
              <button
                type="button"
                onClick={toggleVisited}
                aria-pressed={visited}
                disabled={update.isPending}
                className={cn(
                  "rounded-xl py-3 text-sm font-medium flex items-center justify-center gap-2 transition-colors min-h-11",
                  visited
                    ? "bg-green-500/10 text-green-600 border border-green-500/30"
                    : "bg-primary/5 text-primary border border-primary/30"
                )}
              >
                <CheckCircle2 className="size-4" />
                {visited ? "Посещено" : "Отметить"}
              </button>
            )}
            <a
              href={directionsUrl(fresh)}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-xl py-3 text-sm font-medium bg-primary text-primary-foreground flex items-center justify-center gap-2 min-h-11"
            >
              <Navigation className="size-4" />
              {/* То же имя, что у действия в строке места: «Маршрут» путался
                  с названием вкладки (аудит 2026-10-03) */}
              Как добраться
            </a>
            <button
              type="button"
              onClick={focusOnMapHandler}
              className="rounded-xl py-3 text-sm font-medium bg-secondary text-secondary-foreground flex items-center justify-center gap-2 hover:bg-accent min-h-11"
            >
              <MapPin className="size-4" />
              На карте
            </button>
            {canEdit && (
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                aria-label="Добавить фото к месту"
                className="rounded-xl py-3 text-sm font-medium bg-secondary text-secondary-foreground flex items-center justify-center gap-2 hover:bg-accent min-h-11 disabled:opacity-50"
              >
                <Camera className="size-4" />
                Добавить фото
              </button>
            )}
            <input
              ref={inputRef}
              type="file"
              multiple
              accept="image/jpeg,image/png,image/webp,image/*"
              className="hidden"
              onChange={(e) => onFiles(e.currentTarget)}
            />
          </div>
          <GalleryUploads tripId={tripId} placeId={fresh.id} onDetails={onClose} />

          {/* Навигация по маршруту: посмотреть, что дальше/было раньше */}
          {(prevPlace || nextPlace) && (
            <div className="flex gap-2">
              {prevPlace && (
                <button
                  type="button"
                  onClick={() => onNavigate(prevPlace)}
                  className="flex-1 min-w-0 min-h-11 rounded-xl border border-border bg-secondary/60 hover:bg-accent px-2.5 flex items-center gap-1.5 text-xs transition-colors"
                  title={`Предыдущее место: ${prevPlace.name}`}
                  aria-label="Предыдущее место маршрута"
                >
                  <ChevronLeft className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 text-left">
                    <span className="block text-[11px] text-muted-foreground">Назад</span>
                    <span className="block truncate font-medium">{prevPlace.name}</span>
                  </span>
                </button>
              )}
              {nextPlace && (
                <button
                  type="button"
                  onClick={() => onNavigate(nextPlace)}
                  className="flex-1 min-w-0 min-h-11 rounded-xl border border-border bg-secondary/60 hover:bg-accent px-2.5 flex items-center justify-end gap-1.5 text-xs transition-colors"
                  title={`Следующее место: ${nextPlace.name}`}
                  aria-label="Следующее место маршрута"
                >
                  <span className="min-w-0 text-right">
                    <span className="block text-[11px] text-muted-foreground">Дальше</span>
                    <span className="block truncate font-medium">{nextPlace.name}</span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                </button>
              )}
            </div>
          )}

          {/* Редактирование деталей — раскрывающийся блок */}
          {canEdit && (
          <div className="rounded-xl border border-border overflow-hidden">
            <button
              type="button"
              onClick={() => (editing ? (setEditing(false), resetForm()) : startEditing())}
              aria-expanded={editing}
              className="w-full flex items-center gap-2 px-3 min-h-11 text-sm font-medium hover:bg-accent/50 transition-colors text-left"
            >
              <Pencil className="size-3.5 text-muted-foreground" />
              {editing ? (editDirty ? "Отменить изменения" : "Свернуть детали") : "Изменить место"}
              <ChevronDown className={cn("size-4 ml-auto text-muted-foreground transition-transform", editing && "rotate-180")} />
            </button>
            <AnimatePresence initial={false}>
              {editing && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: reduceMotion ? 0 : 0.2 }}
                  className="overflow-hidden"
                >
                  <fieldset disabled={update.isPending} className="min-w-0 p-3 pt-1 space-y-3 border-t border-border">
                    <PlaceForm
                      value={draft}
                      onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))}
                      currency={currency}
                    />
                    {/* Точка на карте: перенос адреса/координат места, как при добавлении */}
                    <div>
                      <button
                        type="button"
                        onClick={() => setMapOpen(true)}
                        className="w-full min-h-11 rounded-lg bg-secondary border border-border hover:bg-accent flex items-center justify-center gap-1.5 text-sm"
                      >
                        <MapIcon className="size-4" /> Выбрать точку на карте
                      </button>
                      <p className="mt-1 flex items-center gap-1 text-[11px] text-muted-foreground">
                        <MapPin className="size-3 shrink-0" />
                        <span className="truncate font-mono">
                          {formatLatLng(draft.lat, draft.lng)}
                          {(Math.abs(draft.lat - editBase.lat) > 1e-7 || Math.abs(draft.lng - editBase.lng) > 1e-7)
                            ? " · новая точка" : ""}
                        </span>
                      </p>
                    </div>
                    {editConflict && edit.conflicts.length > 0 ? (
                      <ConflictNotice
                        current={editConflict}
                        fields={edit.conflicts}
                        pending={update.isPending}
                        accept={() => {
                          setDraft(edit.merged);
                          setEditBase(editConflict);
                          setEditConflict(null);
                        }}
                        save={saveEdits}
                      />
                    ) : editDirty && (
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => (setEditing(false), resetForm())}
                          className="flex-1 rounded-lg bg-secondary py-2.5 min-h-11 text-sm font-medium"
                        >
                          Отменить
                        </button>
                        <button
                          type="button"
                          onClick={saveEdits}
                          disabled={update.isPending}
                          className="flex-1 rounded-lg bg-primary text-primary-foreground py-2.5 min-h-11 text-sm font-medium flex items-center justify-center gap-1.5 disabled:opacity-50"
                        >
                          {update.isPending ? <Loader2 className="size-4 animate-spin" /> : null}
                          Сохранить
                        </button>
                      </div>
                    )}
                  </fieldset>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
          )}

          {/* Перенести на другой день */}
          {canEdit && days && days.length > 1 && (
            <div>
              <div className="text-xs text-muted-foreground mb-1.5">Перенести на день</div>
              <div className="chip-rail no-scrollbar gap-1.5 pb-1">
                {days.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    disabled={update.isPending}
                    onClick={() => moveToDay(d.id, d.dayNumber)}
                    aria-pressed={d.id === fresh.dayId}
                    className={cn(
                      "shrink-0 min-h-11 px-3 py-1.5 rounded-full text-xs font-medium whitespace-nowrap transition-colors flex items-center gap-1.5",
                      d.id === fresh.dayId
                        ? "bg-primary text-primary-foreground"
                        : "bg-card border border-border hover:bg-accent"
                    )}
                  >
                    <span className="size-2 rounded-full" style={{ background: d.accentColor ?? "#f97316" }} />
                    День {d.dayNumber}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Оценка */}
          {!canEdit && (fresh.rating ?? 0) > 0 && (
            <div className="flex items-center gap-1.5 text-sm" aria-label={`Оценка ${fresh.rating} из 5`}>
              <Star className="size-4 fill-amber-400 text-amber-400" aria-hidden="true" /> {fresh.rating} из 5
            </div>
          )}
          {canEdit && (
          <div>
            <div className="text-xs text-muted-foreground mb-1.5">Оценка</div>
            <div className="flex gap-1">
              {[1, 2, 3, 4, 5].map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-label={`Оценка ${s}`}
                  aria-pressed={(fresh.rating ?? 0) === s}
                  className="size-11 grid place-items-center active:scale-90 transition-transform"
                  onClick={async () => {
                    try {
                      await update.mutateAsync({
                        id: fresh.id,
                        rating: s === fresh.rating ? null : s,
                      });
                    } catch {
                      toast.error("Не удалось сохранить оценку");
                    }
                  }}
                >
                  <Star
                    className={cn(
                      "size-7 transition-transform hover:scale-110",
                      (fresh.rating ?? 0) >= s ? "fill-amber-400 text-amber-400" : "text-muted-foreground"
                    )}
                  />
                </button>
              ))}
            </div>
          </div>
          )}

          {/* Заметки */}
          {!canEdit && fresh.notes && <p className="text-sm whitespace-pre-line">{fresh.notes}</p>}
          {canEdit && (
          <div>
            <label htmlFor="place-notes" className="text-xs text-muted-foreground mb-1.5 flex items-center gap-1">
              <NotebookPen className="size-3" /> Заметки
            </label>
            <textarea
              id="place-notes"
              name="notes"
              value={notes}
              disabled={update.isPending}
              maxLength={2000}
              onChange={(e) => setNoteDraft({ ...(noteDraft ?? { base: fresh.notes }), value: e.target.value })}
              placeholder="Впечатления, советы…"
              rows={3}
              className="w-full rounded-lg border border-input bg-background px-3 py-2 text-base input-mobile resize-none"
            />
            {noteDraft?.conflict ? (
              <ConflictNotice
                current={noteDraft.conflict}
                fields={["notes"]}
                pending={update.isPending}
                accept={() => setNoteDraft(null)}
                save={saveNotes}
              />
            ) : notes !== (fresh.notes || "") && (
              <button
                type="button"
                onClick={saveNotes}
                disabled={update.isPending}
                className="mt-1.5 inline-flex items-center gap-1 text-xs text-primary hover:underline min-h-11 px-1"
              >
                Сохранить заметку
              </button>
            )}
          </div>
          )}

          {/* Фото */}
          <div>
            <div className="text-xs text-muted-foreground mb-1.5">Фото{placePhotos ? ` (${photos.length})` : ""}</div>
            {photoError && (
              <div role="alert" className="flex items-center justify-between gap-2 text-sm">
                Не удалось обновить фото.
                <button type="button" className="min-h-11 px-2 font-medium text-primary" onClick={() => void refreshPhotos()}>Повторить</button>
              </div>
            )}
            {photoLoading && <div role="status" className="text-sm text-muted-foreground">Загружаем фото…</div>}
            {!photoLoading && !photoError && photos.length === 0 && (
              <div className="text-xs text-muted-foreground">{canEdit ? "Здесь появятся снимки, добавленные к этому месту." : "У этого места пока нет фото."}</div>
            )}
            {photos.length > 0 && (
              <div className="grid grid-cols-3 gap-1.5">
                {photos.map((ph, i) => (
                  <button
                    key={ph.id}
                    type="button"
                    onClick={() => setLightboxIdx(i)}
                    className="aspect-square rounded-lg overflow-hidden bg-muted active:scale-95 transition-transform"
                    aria-label={`Открыть фото ${i + 1}`}
                  >
                    <img
                      src={ph.thumbUrl || ph.url}
                      alt={ph.caption || ""}
                      className="w-full h-full object-cover"
                      loading="lazy"
                    />
                  </button>
                ))}
              </div>
            )}
          </div>

          {canEdit && <DeletePlaceButton placeId={fresh.id} placeName={fresh.name} onDeleted={onClose} />}
      </div>
    </MobileBottomSheet>

      {/* Пикер точки: и для правки координат из блока редактирования */}
      <MapPicker
        open={mapOpen}
        onOpenChange={setMapOpen}
        initialLat={draft.lat}
        initialLng={draft.lng}
        onPick={(r) => setDraft((d) => ({ ...d, address: r.address, lat: r.lat, lng: r.lng }))}
      />

      {/* Лайтбокс — вне overlay, чтобы клики YARL не всплывали и не закрывали диалог */}
      {lightboxIdx !== null && !accessLost && (
        <PhotoLightbox
          open
          index={lightboxIdx}
          photos={photos}
          onIndexChange={setLightboxIdx}
          onClose={() => setLightboxIdx(null)}
          onMapClick={(ph) => {
            // Фолбэк: у фото нет геометки — ведём к месту, где оно сделано
            const lat = ph.lat ?? fresh.lat;
            const lng = ph.lng ?? fresh.lng;
            if (lat != null && lng != null) {
              focusOnMap({ lat, lng, placeId: fresh.id });
              setActiveTab("map");
              setLightboxIdx(null);
              onClose();
            } else {
              setLightboxIdx(null);
              toast.info("У этого фото нет геометки");
            }
          }}
          onDelete={deletePhoto}
          canDelete={(p) => canEdit && (isOwner || p.userId === currentUserId)}
          pendingDelete={delPhoto.isPending}
          onToggleFavorite={canEdit ? togglePhotoFavorite : undefined}
          favoritePending={updPhoto.isPending}
          onSaveEdit={savePhotoEdit}
          canEdit={(p) => canEdit && (isOwner || p.userId === currentUserId)}
        />
      )}
    </>
  );
}

function DeletePlaceButton({
  placeId,
  placeName,
  onDeleted,
}: {
  placeId: string;
  placeName: string;
  onDeleted: () => void;
}) {
  const del = useDeletePlace();
  const [confirm, setConfirm] = useState(false);
  if (!confirm) {
    return (
      <button
        type="button"
        onClick={() => setConfirm(true)}
        className="w-full rounded-lg border border-red-500/30 text-red-500 py-3 text-xs font-medium flex items-center justify-center gap-1.5 hover:bg-red-500/5 transition-colors min-h-11"
      >
        <Trash2 className="size-3.5" /> Удалить место
      </button>
    );
  }
  return (
    <div className="flex gap-2">
      <button
        type="button"
        onClick={() => setConfirm(false)}
        className="flex-1 rounded-lg bg-secondary py-3 text-xs font-medium min-h-11"
      >
        Отмена
      </button>
      <button
        type="button"
        disabled={del.isPending}
        onClick={async () => {
          try {
            await del.mutateAsync(placeId);
            onDeleted();
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Не удалось удалить");
          }
        }}
        className="flex-1 rounded-lg bg-red-500 text-white py-3 text-xs font-medium flex items-center justify-center gap-1.5 min-h-11 disabled:opacity-50"
      >
        {del.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
        Удалить «{placeName.slice(0, 12)}
        {placeName.length > 12 ? "…" : ""}»
      </button>
    </div>
  );
}
