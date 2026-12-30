"use client";

import { useTabState } from "./tab-memory";

import { usePhotos, useDeletePhoto, useUpdatePhoto, useTrip, useCurrentTripId } from "@/hooks/use-trip";
import { useRouteDays } from "@/hooks/trip/use-route";
import { useTripStore } from "@/lib/trip-store";
import { focusOnMap } from "@/lib/map-bus";
import { useAuth } from "@/hooks/use-auth";
import { motion, useReducedMotion } from "framer-motion";
import { ArrowDownWideNarrow, ArrowUpNarrowWide, Camera, Columns3, Download, EyeOff, LayoutGrid, Share2, SquareCheck, Star } from "lucide-react";
import dynamic from "next/dynamic";
import { useState, useMemo, useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { Photo } from "@/lib/types";
import { cn, haptic, plural } from "@/lib/utils";
import { photoSelection, runBulk } from "@/lib/photo-bulk";
import { invalidateRouteData } from "@/lib/query-keys";
import { useBackDismiss } from "@/hooks/use-back-dismiss";
import { GallerySelectBar } from "./gallery-select-bar";

// YARL (ядро + captions/counter + css) нужен только с тапа по фото — не тащим
// в первый бандл; чанк подгрузится к моменту открытия лайтбокса
const PhotoLightbox = dynamic(() => import("./photo-lightbox").then((m) => m.PhotoLightbox), {
  ssr: false,
});
import { MobileBottomSheet } from "./mobile-bottom-sheet";
import { CompactTile, MasonryTile } from "./gallery-tile";
import { GalleryUploads } from "./upload/GalleryUploads";
import { ShareTripSheet } from "./share-trip-sheet";

// PhotoForm тянет exifr (~100 KB) — грузим только при открытии формы (аудит 2026-09-13)
const PhotoForm = dynamic(() => import("./quick-add/PhotoForm").then((m) => m.PhotoForm), { ssr: false });

// Сколько плиток рендерим за раз (+ «Показать ещё»)
const PAGE_SIZE = 60;

type Dimension = "day" | "city" | "person";
type LayoutMode = "masonry" | "compact";
type SortOrder = "new" | "old";

// Запомненный порядок ленты — настройка вида, не по-поездочная
const SORT_STORAGE_KEY = "triptrek-gallery-sort";

function readStoredSortOrder(): SortOrder {
  if (typeof window === "undefined") return "new";
  try {
    return localStorage.getItem(SORT_STORAGE_KEY) === "old" ? "old" : "new";
  } catch {
    // приватный режим браузера — работаем с умолчанием
    return "new";
  }
}

const DIMENSIONS: { key: Dimension; label: string }[] = [
  { key: "day", label: "Дни" },
  { key: "city", label: "Города" },
  { key: "person", label: "Авторы" },
];

/** Плитка-«дырка» киноплёнки над и под лентой последних кадров */
function FilmHoles() {
  return (
    <div className="flex justify-between px-1" aria-hidden="true">
      {Array.from({ length: 16 }).map((_, i) => (
        <span key={i} className="size-1.5 rounded-[2px] bg-white/20 shrink-0" />
      ))}
    </div>
  );
}

// У городов, введённых вручную, общий ключ "custom". В фильтре различаем их по названию.
function albumCity(day: Photo["day"]) {
  if (!day?.cityKey) return "";
  return day.cityKey === "custom" ? `custom:${day.city.trim().toLowerCase()}` : day.cityKey;
}

export function Gallery() {
  const tripId = useCurrentTripId();
  const { data: photos, isPending: loadingPhotos, isError, error, refetch } = usePhotos();
  const { data: trip, isPending: tripLoading, isError: tripError, error: tripFailure, refetch: refetchTrip } = useTrip();
  // Гео-фолбэк для фото без координат — ищем место в модели чтения /api/route
  const { data: routeDays } = useRouteDays();
  const del = useDeletePhoto();
  const upd = useUpdatePhoto();
  const setTripSwitcherOpen = useTripStore((s) => s.setTripSwitcherOpen);
  const setActiveTab = useTripStore((s) => s.setActiveTab);
  const { data: session } = useAuth();
  const currentUserId = (session?.user as { id?: string } | undefined)?.id || "";
  const myRole = trip?.participants?.find((p) => p.id === currentUserId)?.role;
  const isOwner = myRole === "owner";
  const isViewer = !myRole || myRole === "viewer";
  const reduceMotion = useReducedMotion();
  const qc = useQueryClient();

  const [lightbox, setLightbox] = useState<number | null>(null);
  const [preferredDimension, setDimension] = useTabState<Dimension>("preferredDimension", "day");
  const [chipValue, setChipValue] = useTabState<string>("chipValue", "");
  const [favOnly, setFavOnly] = useTabState("favOnly", false);
  // Фильтр «скрыто от гостей»: быстро увидеть, что не попадёт на публичную страницу
  const [hiddenOnly, setHiddenOnly] = useState(false);
  const [layout, setLayout] = useTabState<LayoutMode>("layout", "masonry");
  // Порядок ленты: «сначала новые» (как отдаёт API) или «сначала старые» — просмотр с начала дня/поездки
  const [sortOrder, setSortOrder] = useState<SortOrder>(readStoredSortOrder);
  // Мультивыбор: долгий тап по плитке или кнопка «Выбрать»; зрители режима не видят (мутации = 403)
  const [selecting, setSelectMode] = useState(false);
  const selectMode = !isViewer && selecting;
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const exitSelectMode = useCallback(() => {
    setSelectMode(false);
    setSelected(new Set());
  }, [setSelectMode, setSelected]);
  // «Назад» на телефоне закрывает режим выбора, а не сворачивает PWA
  useBackDismiss(selectMode, exitSelectMode);
  const toggleSelect = useCallback((id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, [setSelected]);
  const enterSelect = useCallback((id?: string) => {
    setSelectMode(true);
    setSelected(id ? new Set([id]) : new Set());
    haptic(15);
  }, [setSelectMode, setSelected]);
  const [addOpen, setAddOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  // Порционный рендер (аудит 2026-09-13): сотни motion-плиток на мобильном
  // блокировали поток на секунды; индексы slice сохраняются — лайтбокс не ломается
  // Лимит привязан к ключу фильтра: смена чипа/режима сама возвращает первую порцию, иначе
  // после нескольких «Показать ещё» новый чип тащил бы в DOM сотни плиток разом. Без эффекта
  // с setState — лишнего рендера с прежним лимитом нет.
  // Порядок в ключе: смена сортировки сама возвращает первую порцию — иначе после
  // нескольких «Показать ещё» реверс тащит в DOM сотни плиток разом
  const all = useMemo(() => (Array.isArray(photos) ? photos : []), [photos]);
  const total = all.length;

  // Статистика альбома
  const stats = useMemo(() => {
    const cities = new Set<string>();
    const days = new Set<string>();
    const people = new Set<string>();
    const todayKey = new Date().toDateString();
    let today = 0;
    let fav = 0;
    let hidden = 0;
    all.forEach((p) => {
      if (p.day?.cityKey) cities.add(albumCity(p.day));
      if (p.dayId) days.add(p.dayId);
      if (p.userId) people.add(p.userId);
      if (new Date(p.takenAt).toDateString() === todayKey) today += 1;
      if (p.isFavorite) fav += 1;
      if (p.hiddenFromPublic) hidden += 1;
    });
    return { cities: cities.size, days: days.size, people: people.size, today, fav, hidden };
  }, [all]);

  // Не предлагаем вкладку, если в ней нечего выбирать. При обновлении
  // альбома оставляем активный фильтр доступным до явного сброса.
  const dimensions = useMemo(() => DIMENSIONS.filter(({ key }) =>
    (chipValue && key === preferredDimension) ||
    (key === "day" ? stats.days : key === "city" ? stats.cities : stats.people) > 1
  ), [chipValue, preferredDimension, stats]);
  const dimension = useMemo(() => dimensions.some(({ key }) => key === preferredDimension)
    ? preferredDimension : dimensions[0]?.key ?? "day", [dimensions, preferredDimension]);
  const filterKey = `${dimension}|${chipValue}|${favOnly}|${hiddenOnly}|${sortOrder}`;
  const [limit, setLimit] = useTabState("limit", { key: filterKey, count: PAGE_SIZE });
  const visibleCount = limit.key === filterKey ? limit.count : PAGE_SIZE;

  const filtered = useMemo(
    () =>
      all.filter((p) => {
        if (favOnly && !p.isFavorite) return false;
        if (hiddenOnly && !p.hiddenFromPublic) return false;
        if (chipValue) {
          if (dimension === "day" && p.day?.dayNumber !== Number(chipValue)) return false;
          if (dimension === "city" && albumCity(p.day) !== chipValue) return false;
          if (dimension === "person" && p.userId !== chipValue) return false;
        }
        return true;
      }),
    [all, favOnly, hiddenOnly, chipValue, dimension],
  );

  // Счётчики для чипов активного измерения
  const options = useMemo(() => {
    if (dimension === "day") {
      const m = new Map<number, number>();
      all.forEach((p) => {
        if (p.day) m.set(p.day.dayNumber, (m.get(p.day.dayNumber) ?? 0) + 1);
      });
      return Array.from(m.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([n, count]) => ({ value: String(n), label: `День ${n}`, count }));
    }
    if (dimension === "city") {
      const m = new Map<string, { city: string; count: number }>();
      all.forEach((p) => {
        if (!p.day?.cityKey) return;
        const key = albumCity(p.day);
        const prev = m.get(key);
        m.set(key, { city: p.day.city, count: (prev?.count ?? 0) + 1 });
      });
      return Array.from(m.entries()).map(([key, v]) => ({ value: key, label: v.city, count: v.count }));
    }
    const m = new Map<string, { user: NonNullable<Photo["user"]>; count: number }>();
    all.forEach((p) => {
      if (!p.user) return;
      const prev = m.get(p.user.id);
      m.set(p.user.id, { user: p.user, count: (prev?.count ?? 0) + 1 });
    });
    return Array.from(m.entries()).map(([key, v]) => ({ value: key, label: `${v.user.emoji} ${v.user.name}`, count: v.count }));
  }, [all, dimension]);

  const strip = useMemo(() => filtered.slice(0, 12), [filtered]);
  // Лента сетки и лайтбокса — в выбранном порядке; API всегда отдаёт «сначала новые»,
  // поэтому «сначала старые» — просто разворот (компаратора по takenAt не нужно).
  // «Недавние кадры» в шапке остаются от свежих при любом порядке.
  const ordered = useMemo(
    () => (sortOrder === "new" ? filtered : [...filtered].reverse()),
    [filtered, sortOrder],
  );
  const shown = ordered.slice(0, visibleCount);
  const hasActiveFilters = favOnly || hiddenOnly || !!chipValue;
  const canGroup = dimensions.length > 1;
  const showChips = options.length > 1 || !!chipValue;
  const inlineTools = showChips && !canGroup;

  // Мультивыбор: производные для панели действий
  const selection = photoSelection(ordered, selected, myRole, currentUserId);
  const { allFavorite, allHidden } = selection;

  const [bulkPending, setBulkPending] = useState(false);
  const runBulkAction = async (kind: "favorite" | "unfavorite" | "hide" | "unhide" | "delete") => {
    const ids = kind === "favorite" || kind === "unfavorite" ? selection.ids : selection.editableIds;
    if (ids.length === 0 || bulkPending) return;
    setBulkPending(true);
    const { done, failed } = await runBulk(ids, async (id) => {
      if (kind === "delete") {
        const r = await fetch(`/api/photos?id=${id}`, { method: "DELETE" });
        if (!r.ok) throw new Error("delete failed");
      } else {
        const patch =
          kind === "favorite" ? { isFavorite: true }
          : kind === "unfavorite" ? { isFavorite: false }
          : kind === "hide" ? { hiddenFromPublic: true }
          : { hiddenFromPublic: false };
        const r = await fetch(`/api/photos/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        });
        if (!r.ok) throw new Error("patch failed");
      }
    });
    setBulkPending(false);
    qc.invalidateQueries({ queryKey: ["photos"] });
    qc.invalidateQueries({ queryKey: ["photos-geo"] });
    invalidateRouteData(qc);
    if (failed.length === 0) {
      const n = done.length;
      toast.success(
        kind === "delete" ? `Удалено ${n} ${plural(n, "кадр", "кадра", "кадров")}`
        : kind === "favorite" ? `В избранном ${n} ${plural(n, "кадр", "кадра", "кадров")}`
        : kind === "unfavorite" ? `Убрано из избранного: ${n}`
        : kind === "hide" ? `Скрыто от гостей: ${n}`
        : `Возвращено гостям: ${n}`,
      );
      exitSelectMode();
    } else {
      // Неудачные остаются выбранными — можно повторить или выйти
      setSelected(new Set(failed));
      toast.error(`Готово ${done.length}, не удалось ${failed.length}`);
    }
  };

  const accent = useMemo(() => {
    if (!trip) return "#f97316";
    return trip.days.find((d) => d.dayNumber === trip.currentDayNumber)?.accentColor || "#f97316";
  }, [trip]);

  if (!tripId) {
    return (
      <div className="space-y-4 animate-fade-up pb-20">
        <div className="rounded-3xl p-5 bg-gradient-to-br from-orange-500 to-rose-500 text-white shadow-xl text-center">
          <div className="text-5xl mb-3">📸</div>
          <h1 className="text-xl font-bold">Нет активной поездки</h1>
          <p className="text-white/80 text-sm mt-1">Создай или выбери поездку</p>
          <button
            type="button"
            onClick={() => setTripSwitcherOpen(true)}
            className="mt-4 rounded-xl bg-white/20 backdrop-blur px-4 py-3 text-sm font-medium active:scale-95 min-h-11"
          >
            Мои поездки →
          </button>
        </div>
      </div>
    );
  }

  const accessLost = [error, tripFailure].some((e) => [401, 403, 404].includes((e as { status?: number })?.status ?? 0));
  if (accessLost || (tripError && !trip) || (isError && !photos)) {
    return (
      <div className="space-y-3">
        {!accessLost && <GalleryUploads tripId={tripId} />}
        <div role="alert" className="py-12 text-center text-muted-foreground space-y-2">
        <p className="text-sm font-medium">{accessLost ? "Проверьте доступ к поездке" : "Не удалось загрузить галерею"}</p>
        <button
          type="button"
          onClick={() => {
            refetch();
            refetchTrip();
          }}
          className="mt-2 text-xs px-3 py-2 rounded-lg bg-primary text-primary-foreground min-h-11 transition-transform active:scale-95"
        >
          Обновить
        </button>
        </div>
      </div>
    );
  }

  if (loadingPhotos || tripLoading) {
    return (
      <div className="space-y-3" aria-busy="true">
        <GalleryUploads tripId={tripId} />
        <div className="h-48 rounded-3xl bg-muted animate-pulse" />
        <div className="h-24 rounded-2xl bg-muted animate-pulse" />
        <div className="masonry-grid">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="masonry-item rounded-xl overflow-hidden bg-muted" style={{ height: `${120 + (i % 3) * 60}px` }} />
          ))}
        </div>
      </div>
    );
  }

  const handleDelete = (photoId: string) => {
    del.mutate(photoId, {
      onSuccess: () => {
        toast.success("Фото удалено");
        setLightbox(null);
      },
      onError: (err) => toast.error(err instanceof Error ? err.message : "Не удалось удалить"),
    });
  };

  const toggleFavorite = (p: Photo) => {
    upd.mutate(
      { id: p.id, patch: { isFavorite: !p.isFavorite } },
      {
        onSuccess: () => toast.success(p.isFavorite ? "Убрано из избранного" : "В избранном ⭐"),
        onError: (err) => toast.error(err instanceof Error ? err.message : "Не удалось обновить"),
      },
    );
  };

  const toggleHidden = (p: Photo) => {
    upd.mutate(
      { id: p.id, patch: { hiddenFromPublic: !p.hiddenFromPublic } },
      {
        onSuccess: () =>
          toast.success(p.hiddenFromPublic ? "Фото снова видно гостям" : "Скрыто от гостей публичной страницы"),
        onError: (err) => toast.error(err instanceof Error ? err.message : "Не удалось обновить"),
      },
    );
  };

  const saveEdit = async (photoId: string, patch: { caption?: string | null; dayId?: string }) => {
    try {
      await upd.mutateAsync({ id: photoId, patch });
      toast.success("Изменения сохранены");
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Не удалось сохранить");
      return false;
    }
  };

  const toggleSortOrder = () => {
    const next = sortOrder === "new" ? "old" : "new";
    setSortOrder(next);
    // Контент ленты сменился — как при смене чипа, лайтбокс закрываем
    setLightbox(null);
    try {
      localStorage.setItem(SORT_STORAGE_KEY, next);
    } catch {
      // приватный режим — просто не запоминаем
    }
  };

  const onMapClick = (photo: Photo) => {
    let lat = photo.lat;
    let lng = photo.lng;
    // У фото нет своей геометки, но привязано место — летим к координатам места
    if ((lat == null || lng == null) && photo.placeId) {
      const place = (routeDays ?? []).flatMap((d) => d.places).find((p) => p.id === photo.placeId);
      if (place) {
        lat = place.lat;
        lng = place.lng;
      }
    }
    if (lat == null || lng == null) {
      toast.info("У этого фото нет геометки");
      return;
    }
    focusOnMap({ lat, lng, placeId: photo.placeId ?? undefined });
    setActiveTab("map");
    setLightbox(null);
  };

  const heroTitle =
    total === 0 ? "Первое фото поездки" : `${total} ${plural(total, "кадр", "кадра", "кадров")}`;

  const statLine = [
    stats.cities > 0 ? `${stats.cities} ${plural(stats.cities, "город", "города", "городов")}` : null,
    stats.days > 0 ? `${stats.days} ${plural(stats.days, "день", "дня", "дней")} с фото` : null,
    stats.people > 0 ? `${stats.people} ${plural(stats.people, "автор", "автора", "авторов")}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="space-y-3 pb-20">
      {(isError || tripError) && (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card px-3 text-sm">
          Показываем последние доступные фото.
          <button type="button" className="min-h-11 font-medium text-primary" onClick={() => { void refetch(); void refetchTrip(); }}>
            Обновить
          </button>
        </div>
      )}
      {/* === Hero: тёмная «плёнка» с перфорацией и лентой последних кадров === */}
      <section
        className="rounded-3xl p-4 sm:p-5 text-white shadow-md relative overflow-hidden"
        style={{ background: `linear-gradient(135deg, color-mix(in oklab, ${accent} 62%, black) 0%, #1c1917 100%)` }}
      >
        <div className="absolute -bottom-10 -right-6 size-36 rounded-full opacity-10 blur-2xl bg-white" aria-hidden="true" />
        <div className="relative">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-xl sm:text-2xl font-bold leading-tight">
                  <span className="sr-only">Фотоальбом поездки</span> {heroTitle}
                </h1>
                {stats.today > 0 && (
                  <span className="ml-auto md:ml-1 inline-flex items-center gap-1.5 text-xs text-white/90">
                    <span className="size-2 rounded-full bg-emerald-300" aria-hidden="true" />
                    {stats.today} сегодня
                  </span>
                )}
              </div>
              {statLine && total > 0 && <p className="text-xs text-white/90 mt-1">{statLine}</p>}
              {total === 0 && (
                <p className="mt-2 text-sm text-white/90">
                  {isViewer ? "Здесь появятся снимки участников поездки." :
                    "Выберите один или несколько снимков. В карточке места можно добавить фото прямо к нему."}
                </p>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2 empty:hidden">
              {!isViewer && <button
                type="button"
                onClick={() => setAddOpen(true)}
                className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 rounded-xl bg-white text-stone-900 px-2 sm:px-4 min-h-11 text-sm font-semibold active:scale-95 transition-transform shadow focus-visible:ring-2 focus-visible:ring-white/60"
              >
                <Camera className="size-4" /> Добавить фото
              </button>}
              {/* Публичной ссылкой делятся все участники кроме зрителей, управляет владелец */}
              {!!myRole && myRole !== "viewer" && (
                <button
                  type="button"
                  onClick={() => setShareOpen(true)}
                  aria-label="Поделиться"
                  title="Поделиться"
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-white/15 hover:bg-white/25 px-2 sm:px-4 min-h-11 text-sm font-medium active:scale-95 transition-transform min-w-11"
                >
                  <Share2 className="size-4" /> <span className="hidden sm:inline">Поделиться</span>
                </button>
              )}
              {/* ZIP всех фото для участников (в т.ч. зрителей) — скрывается на пустой галерее */}
              {total > 0 && (
                <a
                  href={`/api/photos/zip?tripId=${tripId}`}
                  className={cn("inline-flex items-center justify-center gap-1.5 rounded-xl bg-white/15 hover:bg-white/25 px-2 sm:px-4 min-h-11 text-sm font-medium active:scale-95 transition-transform min-w-11", isViewer && "flex-1 sm:flex-none")}
                  title="Скачать все фото архивом"
                  aria-label="Скачать все фото архивом"
                >
                  <Download className="size-4" /> <span className={isViewer ? "" : "hidden sm:inline"}>Скачать всё</span>
                </a>
              )}
            </div>
          </div>

          {/* Киноплёнка: перфорация + недавние кадры; тап — лайтбокс */}
          {strip.length >= 4 && total >= 9 && (
            <div className="mt-4 hidden sm:block">
              <div className="text-[11px] text-white/70 mb-1.5 flex items-center gap-1.5">
                <Star className="size-3 fill-white/50 text-white/50" aria-hidden="true" />
                Недавние кадры
              </div>
              <div className="rounded-xl bg-black/30 p-1.5">
                <FilmHoles />
                <div className="chip-rail no-scrollbar gap-1.5 py-1.5">
                  {strip.map((p, i) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        // В режиме выбора лента «Недавних» тоже выбирает, а не открывает лайтбокс
                        if (selectMode) {
                          toggleSelect(p.id);
                          return;
                        }
                        setLightbox(ordered.findIndex((q) => q.id === p.id));
                      }}
                      className="relative h-14 w-20 shrink-0 rounded-md overflow-hidden ring-1 ring-white/25 active:scale-95 transition-transform focus-visible:ring-2 focus-visible:ring-white/70"
                      aria-label={p.caption || `Фото ${i + 1}`}
                    >
                      <img src={p.thumbUrl || p.url} alt="" className="w-full h-full object-cover" loading="lazy" decoding="async" />
                      {p.isFavorite && (
                        <Star className="absolute top-0.5 left-0.5 size-3 fill-yellow-300 text-yellow-300 drop-shadow" aria-hidden="true" />
                      )}
                    </button>
                  ))}
                </div>
                <FilmHoles />
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Фото, которые прямо сейчас грузятся в фоне: видны сразу после «Загрузить» */}
      <GalleryUploads tripId={tripId} />

      {/* === Липкий фильтр-бар: измерение + избранное + режим сетки + чипы ===
          Без backdrop-blur: бар висит над masonry-фото, blur поверх картинок —
          самый дорогой композитинг на мобильных (аудит 2026-10-02) */}
      {total > 0 && <div className={cn(
        "sticky sticky-under-shell z-20 grid gap-2 bg-background/95 rounded-2xl border border-border p-2 shadow-sm",
        inlineTools && "sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"
      )}>
        {/* flex-wrap: на 360px четыре иконки не влезают рядом с переключателем —
            кластер иконок переносится на второй ряд, переключатель не сминается */}
        <div className={cn("flex min-w-0 flex-wrap items-center gap-2", inlineTools && "sm:order-last")}>
          {canGroup && <div className="min-w-[180px] flex-1 grid grid-flow-col auto-cols-fr gap-0.5 rounded-xl bg-muted p-0.5" role="group" aria-label="Группировать фото">
            {dimensions.map((d) => {
              const active = dimension === d.key;
              return (
                <button
                  key={d.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setDimension(d.key);
                    setChipValue("");
                  }}
                  className={cn(
                    "min-h-11 rounded-lg text-xs font-medium transition-all active:scale-95",
                    active ? "bg-card shadow text-foreground font-semibold" : "text-muted-foreground",
                  )}
                >
                  {d.label}
                </button>
              );
            })}
          </div>}
          <div className={cn("flex w-full items-center gap-1.5 max-[364px]:justify-between", (inlineTools || canGroup) && "sm:w-auto sm:ml-auto")}>
            <span className={cn("mr-auto text-xs text-muted-foreground tabular-nums max-[364px]:sr-only", (inlineTools || canGroup) && "sm:hidden")}>
              {sortOrder === "old" ? "Сначала старые" : "Сначала новые"}
            </span>
          {!isViewer && (
            <button
              type="button"
              aria-pressed={selectMode}
              aria-label={selectMode ? "Готово" : "Выбрать фото"}
              title={selectMode ? "Готово" : "Выбрать фото"}
              onClick={() => (selectMode ? exitSelectMode() : enterSelect())}
              className={cn(
                "size-11 shrink-0 rounded-xl border grid place-items-center active:scale-95 transition-all",
                selectMode
                  ? "bg-primary/10 border-primary/50 text-primary"
                  : "bg-card border-border text-muted-foreground",
              )}
            >
              <SquareCheck className="size-4" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            aria-pressed={favOnly}
            aria-label="Только избранные фото"
            title="Только избранное"
            onClick={() => setFavOnly((v) => !v)}
            className={cn(
              "size-11 shrink-0 rounded-xl border grid place-items-center active:scale-95 transition-all",
              favOnly ? "bg-amber-400/15 border-amber-400/50 text-amber-500" : "bg-card border-border text-muted-foreground",
            )}
          >
            <Star className={cn("size-4", favOnly && "fill-amber-400")} />
          </button>
          {(stats.hidden > 0 || hiddenOnly) && (
            <button
              type="button"
              aria-pressed={hiddenOnly}
              aria-label="Только скрытые от гостей"
              title={`Скрыто от гостей: ${stats.hidden}`}
              onClick={() => {
                setHiddenOnly((v) => !v);
                setLightbox(null);
              }}
              className={cn(
                "size-11 shrink-0 rounded-xl border grid place-items-center active:scale-95 transition-all",
                hiddenOnly ? "bg-primary/10 border-primary/50 text-primary" : "bg-card border-border text-muted-foreground",
              )}
            >
              <EyeOff className="size-4" />
            </button>
          )}
          <button
            type="button"
            aria-pressed={layout === "compact"}
            aria-label={layout === "masonry" ? "Компактная сетка" : "Плитки"}
            title={layout === "masonry" ? "Компактная сетка" : "Плитки"}
            onClick={() => setLayout((v) => (v === "masonry" ? "compact" : "masonry"))}
            className={cn(
              "size-11 shrink-0 rounded-xl border grid place-items-center active:scale-95 transition-all",
              layout === "compact"
                ? "bg-primary/10 border-primary/50 text-primary"
                : "bg-card border-border text-muted-foreground",
            )}
          >
            {layout === "masonry" ? <Columns3 className="size-4" /> : <LayoutGrid className="size-4" />}
          </button>
          {/* Порядок ленты: иконка-кнопка рядом с «сеткой»; подпись состояния — в aria-label/title */}
          <button
            type="button"
            aria-pressed={sortOrder === "old"}
            aria-label={sortOrder === "old" ? "Сначала старые" : "Сначала новые"}
            title={sortOrder === "old" ? "Сначала старые" : "Сначала новые"}
            onClick={toggleSortOrder}
            className={cn(
              "size-11 shrink-0 rounded-xl border grid place-items-center active:scale-95 transition-all",
              sortOrder === "old"
                ? "bg-primary/10 border-primary/50 text-primary"
                : "bg-card border-border text-muted-foreground",
            )}
          >
            {sortOrder === "old" ? (
              <ArrowUpNarrowWide className="size-4" aria-hidden="true" />
            ) : (
              <ArrowDownWideNarrow className="size-4" aria-hidden="true" />
            )}
          </button>
          </div>
        </div>

        {showChips && <div className="chip-rail no-scrollbar gap-1.5 min-w-0">
          <Chip
            active={!chipValue}
            onClick={() => {
              setChipValue("");
              setLightbox(null);
            }}
          >
            Все
          </Chip>
          {options.map((o) => (
            <Chip
              key={o.value}
              active={chipValue === o.value}
              onClick={() => {
                setDimension(dimension);
                setChipValue(chipValue === o.value ? "" : o.value);
                setLightbox(null);
              }}
            >
              {o.label}
              {/* Счётчик — бейджем: голая цифра читалась как продолжение названия («День 12») */}
              <span className="ml-1.5 rounded-full bg-foreground/10 px-1.5 text-[10px] leading-4 tabular-nums">
                {o.count}
              </span>
            </Chip>
          ))}
        </div>}
      </div>}

      {/* Строка результата при активных фильтрах */}
      {hasActiveFilters && filtered.length > 0 && (
        <div className="flex items-center justify-between px-1 -my-1">
          <span className="text-xs text-muted-foreground">
            {filtered.length} из {total}
          </span>
          <button
            type="button"
            onClick={() => {
              setChipValue("");
              setFavOnly(false);
              setHiddenOnly(false);
            }}
            className="text-xs text-primary font-medium px-2 py-2 active:scale-95 transition-transform"
          >
            Сбросить
          </button>
        </div>
      )}

      {total === 0 ? null : filtered.length === 0 ? (
        <div className="rounded-2xl border-2 border-dashed border-border py-14 px-4 text-center bg-card/50">
          <motion.div
            animate={reduceMotion ? {} : { y: [0, -6, 0], rotate: [0, -3, 3, 0] }}
            transition={{ duration: 4, repeat: Infinity, ease: "easeInOut" }}
            className="text-6xl mb-3 inline-block"
          >
            📸
          </motion.div>
          {favOnly && stats.fav === 0 ? (
            <>
              <p className="text-sm font-semibold">Избранных пока нет</p>
              <p className="text-xs text-muted-foreground mt-1 max-w-xs mx-auto">
                {isViewer ? "Участники пока не выбрали любимые кадры." : "Нажмите на сердце при просмотре фото, чтобы добавить его сюда."}
              </p>
              <button
                type="button"
                onClick={() => setFavOnly(false)}
                className="mt-4 rounded-lg bg-secondary border border-border px-3 py-2 text-xs font-medium active:scale-95 min-h-11"
              >
                Показать все фото
              </button>
            </>
          ) : (
            <>
              <p className="text-sm font-semibold">Ничего не найдено</p>
              <p className="text-xs text-muted-foreground mt-1 max-w-xs mx-auto">
                В этой подборке пусто — попробуйте другой фильтр
              </p>
              <button
                type="button"
                onClick={() => {
                  setChipValue("");
                  setFavOnly(false);
                  setHiddenOnly(false);
                }}
                className="mt-4 rounded-lg bg-secondary border border-border px-3 py-2 text-xs font-medium active:scale-95 min-h-11"
              >
                Сбросить фильтры
              </button>
            </>
          )}
        </div>
      ) : layout === "masonry" ? (
        <div className="masonry-grid">
          {shown.map((photo, i) => (
            <MasonryTile
              key={photo.id}
              photo={photo}
              index={i}
              onOpen={setLightbox}
              selecting={selectMode}
              selected={selected.has(photo.id)}
              onToggleSelect={toggleSelect}
              onLongPress={selectMode || isViewer ? undefined : enterSelect}
            />
          ))}
        </div>
      ) : (
        /* Компактный режим: контактный лист 3×N — быстро просмотреть много кадров */
        <div className="grid grid-cols-3 gap-0.5">
          {shown.map((photo, i) => (
            <CompactTile
              key={photo.id}
              photo={photo}
              index={i}
              onOpen={setLightbox}
              selecting={selectMode}
              selected={selected.has(photo.id)}
              onToggleSelect={toggleSelect}
              onLongPress={selectMode || isViewer ? undefined : enterSelect}
            />
          ))}
        </div>
      )}

      {shown.length < filtered.length && (
        <div className="flex justify-center pt-2 pb-4">
          <button
            type="button"
            onClick={() => setLimit({ key: filterKey, count: visibleCount + PAGE_SIZE })}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-secondary border border-border px-5 text-xs font-medium active:scale-95 transition-transform"
          >
            Показать ещё · осталось {filtered.length - shown.length} фото
          </button>
        </div>
      )}

      {/* Панель мультивыбора — липкий низ над FAB */}
      {selectMode && (
        <GallerySelectBar
          count={selection.ids.length}
          allFavorite={allFavorite}
          allHidden={allHidden}
          deletableCount={selection.editableIds.length}
          pending={bulkPending}
          onFavorite={() => runBulkAction(allFavorite ? "unfavorite" : "favorite")}
          onHidden={() => runBulkAction(allHidden ? "unhide" : "hide")}
          onDelete={() => runBulkAction("delete")}
          onSelectAll={() => setSelected(new Set(ordered.map((p) => p.id)))}
          onClear={() => setSelected(new Set())}
          onDone={exitSelectMode}
        />
      )}

      {/* Шторка добавления фото — прямо из галереи */}
      <MobileBottomSheet open={addOpen && !isViewer} onOpenChange={setAddOpen} title="Добавить фото" titleIcon={<Camera className="size-4" />}>
        <PhotoForm onDone={() => setAddOpen(false)} />
      </MobileBottomSheet>

      {/* Тот же шит публичной ссылки, что в «Маршруте» */}
      <ShareTripSheet open={shareOpen && !isViewer} onOpenChange={setShareOpen} tripId={tripId} tripTitle={trip?.trip?.title || ""} canManage={isOwner} />

      <PhotoLightbox
        open={lightbox !== null}
        index={lightbox ?? 0}
        photos={ordered}
        onIndexChange={(i) => setLightbox(i)}
        onClose={() => setLightbox(null)}
        onMapClick={onMapClick}
        onDelete={handleDelete}
        canDelete={(p) => !isViewer && (isOwner || p.userId === currentUserId)}
        canEdit={(p) => !isViewer && (isOwner || p.userId === currentUserId)}
        pendingDelete={del.isPending}
        onToggleFavorite={isViewer ? undefined : toggleFavorite}
        favoritePending={upd.isPending}
        onToggleHidden={toggleHidden}
        onSaveEdit={saveEdit}
      />
    </div>
  );
}

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "rounded-full px-3 py-1.5 text-xs font-medium min-h-11 active:scale-95 transition-transform whitespace-nowrap",
        active
          ? "bg-primary text-primary-foreground border border-primary"
          : "bg-card border border-border text-foreground",
      )}
    >
      {children}
    </button>
  );
}
