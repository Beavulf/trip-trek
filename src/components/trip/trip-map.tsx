"use client";

// CSS Leaflet едет вместе с этим чанком (а не глобальным render-blocking <link> в layout)
import "leaflet/dist/leaflet.css";
import "./map/discovery.css";
import { useLodgings, useRoute, useTrip, useCurrentTripId } from "@/hooks/use-trip";
import { useAuth } from "@/hooks/use-auth";
import { usePhotosGeo } from "@/hooks/trip/use-photos";
import { useTripStore } from "@/lib/trip-store";
import { CATEGORY_META, type Day, type Place, type Photo } from "@/lib/types";
import { Marker, CircleMarker } from "react-leaflet";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  ArrowLeft,
  CheckCircle2,
  Compass,
  Route as RouteIcon,
  Footprints,
  ChevronDown,
  ChevronUp,
  Layers,
  Loader2,
  LocateFixed,
  MapPin,
  Maximize2,
  Minimize2,
  Plus,
  Scan,
  SlidersHorizontal,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useTheme } from "next-themes";
import { createPortal } from "react-dom";
import { cn, plural } from "@/lib/utils";
import { currencySymbol } from "@/lib/currencies";
import { buildRouteCities, buildRoutePlaces, countVisited } from "@/lib/route";
import { toast } from "sonner";
import { AddPlaceSheet, type AddPlaceData } from "./add-place-sheet";
import { PlaceDialog } from "./itinerary/PlaceDialog";
import { FiltersSheet } from "./map/filters-sheet";
import { useMapFilters } from "@/hooks/trip/use-map-filters";
import { LayersSheet, type MapLayerKey } from "./map/layers-sheet";
import { MAP_CREDIT } from "@/lib/map-layers";
import { tripTouchesChina } from "@/lib/place-links";
import { isChillCategory } from "@/lib/chill-categories";
import { resolveCityCoords, decodeCustomKey } from "@/lib/city-coords";
import { peekMapFocus, ackMapFocus, subscribeMapFocus } from "@/lib/map-bus";
import { useDayRoad } from "@/hooks/trip/use-day-road";
import { MAX_WALK_POINTS } from "@/lib/walking-route";
import { durationLabel } from "@/lib/walking-plan";
import { DayFrame, RouteThreads } from "./map/route-threads";
import { MapCanvas, type MapCanvasHandle } from "./map/canvas";
import { makeIcon, makeLocateIcon, makeWalkIcon } from "./map/icons";
import { PhotoPins } from "./map/photo-pins";
import { EmptyHero } from "./empty-hero";
import { useBackDismiss } from "@/hooks/use-back-dismiss";
import { useMapFullscreen } from "./map/use-map-fullscreen";
import { useIdeas } from "@/hooks/trip/use-ideas";
import { useExplore, type ExploreTarget } from "@/hooks/trip/use-explore";
import { DistancePanel } from "./map/DistancePanel";
import { ExploreLayer } from "./map/explore-layer";
import { ExplorePanel } from "./map/ExplorePanel";
import { ideaMapLink, mapPlaceCategory } from "@/lib/map-discovery";
import type { MapLocation } from "@/lib/map-location";
import { dayForMap } from "@/lib/map-location";
import { useWalkingRoute } from "@/hooks/trip/use-walking-route";
import { nightLodging, lodgingTouchesDay, toDateKey } from "@/lib/lodging";
import { RoadPanel } from "./map/RoadPanel";
import { RoadLayer } from "./map/road-layer";
import { OfflineMapButton } from "./info/OfflineMapButton";
import { WalkControls } from "./map/walk-controls";
import { flatRoutePlaces } from "@/lib/route-threads";
import { walkStart, walkDistance } from "@/lib/day-walk";
import { useMapTiles } from "./map/use-map-tiles";

const compactView = "(max-height: 460px)";
function onCompactChange(update: () => void) {
  const view = window.matchMedia(compactView);
  view.addEventListener("change", update);
  return () => view.removeEventListener("change", update);
}

export default function TripMap({ active = true }: { active?: boolean }) {
  const tripId = useCurrentTripId();
  // Модель чтения маршрута: дни+места+мета одним запросом (вместо useDays + useTrip)
  const { data: route, isLoading, isError, isPaused, error, refetch } = useRoute();
  const days = route?.days;
  const { data: geoPhotos } = usePhotosGeo();
  const {
    filters,
    patchFilters,
    setCityFilter,
    resetFilters,
    activeCount: activeFilterCount,
  } = useMapFilters();
  const mapCityFilter = filters.cityFilter;
  const setTripSwitcherOpen = useTripStore((s) => s.setTripSwitcherOpen);
  const setActiveTab = useTripStore((s) => s.setActiveTab);
  const selectedDay = useTripStore((s) => s.selectedDay);
  // При возврате к плану ?day имеет приоритет над стором. Синхронизируем
  // и клик на обычном маркере, и прогулку, и переход из списка мест.
  const setSelectedDay = useCallback((day: number) => {
    useTripStore.getState().setSelectedDay(day);
    const url = new URL(window.location.href);
    if (url.searchParams.get("day") === String(day)) return;
    url.searchParams.set("day", String(day));
    window.history.replaceState(window.history.state, "", url);
  }, []);
  const summary = useTrip();
  const { data: session } = useAuth();
  const { data: lodgings } = useLodgings();
  // Зритель смотрит карту, а добавлять места может только редактор
  const role = summary.data?.participants.find((p) => p.id === session?.user?.id)?.role;
  const denied = [error, summary.error].some((e) => e && "status" in e && [401, 403, 404].includes(Number(e.status)));
  const stale = isError || isPaused || summary.isError || summary.isPaused;
  const canEdit = !stale && (role === "owner" || role === "member");
  const currentDay = days?.find((day) => day.dayNumber === selectedDay);
  const retry = () => { void refetch(); void summary.refetch(); };

  const [addMode, setAddMode] = useState(false);
  const [addData, setAddData] = useState<AddPlaceData | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [layersOpen, setLayersOpen] = useState(false);
  const [autoTheme, setAutoTheme] = useState(true);
  const [manualLayer, setManualLayer] = useState<MapLayerKey>("voyager");
  const [railHidden, setRailHidden] = useState(false);
  const [compactOpen, setCompactOpen] = useState(false);
  const compact = useSyncExternalStore(onCompactChange, () => matchMedia(compactView).matches, () => false);
  const railCollapsed = compact ? !compactOpen : railHidden;
  // Идентификаторы переживают обновление порядка и отметки от других участников.
  const [walking, setWalking] = useState<{ dayId: string; placeId: string } | null>(null);
  const walkDays = useMemo(() => (days ?? []).filter(d => d.places.length > 0), [days]);
  const walkDay = walking ? walkDays.find(d => d.id === walking.dayId && d.dayNumber === selectedDay) : undefined;
  const walkPlaces = useMemo(() => walkDay ? flatRoutePlaces([walkDay]) : [], [walkDay]);
  const walkIndex = Math.max(0, walkPlaces.findIndex(p => p.id === walking?.placeId));
  const [selectedPlace, setSelectedPlace] = useState<Place | null>(null);
  const [fullscreenPhoto, setFullscreenPhoto] = useState<Photo | null>(null);
  const [myLoc, setMyLoc] = useState<{ lat: number; lng: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [point, setPoint] = useState<MapLocation | null>(null);
  const [restoreView, setRestoreView] = useState(true);
  const [moved, setMoved] = useState<MapLocation | null>(null);
  const [distanceOpen, setDistanceOpen] = useState(false);
  const [recordingDay, setRecordingDay] = useState<number | null>(null);
  const road = useWalkingRoute(tripId, active && !denied);
  const roadDay = days?.find(d => d.id === road.plan?.day?.id);
  const roadOpen = !!road.plan;
  const targets = mapCityFilter ? walkDays.filter(day => day.cityKey === mapCityFilter) : walkDays;
  const walkTarget = walkDay ?? targets.find(day => day.dayNumber === selectedDay)
    ?? targets.find(day => day.dayNumber === route?.meta.currentDayNumber) ?? targets[0];
  const dayRoad = useDayRoad(tripId, walkTarget,
    active && !denied && !stale && !addMode && !point && !roadOpen && (!!walkDay || !filters.onlyPhotos),
    route?.meta.localWalking === true, !!walkDay);
  const explore = useExplore(point, tripId, active && !denied);
  const { change: saveIdea } = useIdeas(tripId ?? "", false);
  const screen = useMapFullscreen(active && !denied && !!days?.length);
  const full = screen.full;
  const pickPoint = (value: MapLocation | null, restore = true) => {
    setRestoreView(restore);
    setMoved(null);
    setPoint(value);
  };
  const searchHere = (value: MapLocation | null | undefined) => {
    if (!value) return;
    pickPoint(value);
    explore.searchAt(value);
  };
  const locateRequest = useRef(0);
  if (!active || denied) {
    if (locating) setLocating(false);
    if (myLoc) setMyLoc(null);
    if (distanceOpen) setDistanceOpen(false);
  }
  useEffect(() => () => { locateRequest.current++; }, [active, denied, tripId, session?.user?.id]);
  const { resolvedTheme } = useTheme();
  const canvasRef = useRef<MapCanvasHandle>(null);
  const preferred = autoTheme ? resolvedTheme === "dark" ? "dark" : "voyager" : manualLayer;
  const tiles = useMapTiles(preferred, autoTheme);
  const tileLayer = tiles.layer;

  const allPlaces = useMemo(
    () => buildRoutePlaces(days ?? []),
    [days]
  );

  const filtered = useMemo(() => {
    if (walkDay) return walkPlaces.map(place => ({ day: walkDay, place }));
    let res = allPlaces;
    if (filters.cityFilter) res = res.filter((x) => x.day.cityKey === filters.cityFilter);
    if (filters.onlyUnvisited) res = res.filter((x) => x.place.status !== "visited");
    if (filters.onlyChill) res = res.filter((x) => isChillCategory(x.place.category));
    return res;
  }, [allPlaces, filters, walkDay, walkPlaces]);

  const cities = useMemo(
    () => buildRouteCities(days ?? [], allPlaces),
    [days, allPlaces]
  );

  const visitedCount = useMemo(
    () => countVisited(allPlaces),
    [allPlaces]
  );
  const photoCount = geoPhotos?.length ?? 0;
  const lodgingPins = useMemo(() => {
    const linked = new Set(allPlaces.map(({ place }) => place.lodgingId).filter(Boolean));
    return (lodgings ?? []).filter((l) => l.lat != null && l.lng != null && !linked.has(l.id));
  }, [lodgings, allPlaces]);

  const mapNote = tripTouchesChina(days ?? [])
    ? "В Китае OpenStreetMap может грузиться медленно без VPN. Для навигации на месте удобнее приложение Amap (高德地图) или Baidu Maps."
    : "Метки хранятся в поездке и видны всем участникам.";

  // Центр при первом монтировании: город фильтра / первое место / первый день.
  // Считается на каждый рендер (дёшево) без memo: MapContainer читает center
  // только при создании инстанса, дальнейшие значения ни на что не влияют.
  const initialCenter = (() => {
    if (mapCityFilter) {
      const c = resolveCityCoords(mapCityFilter) ?? decodeCustomKey(mapCityFilter);
      if (c) return { lat: c.lat, lng: c.lng };
    }
    if (allPlaces.length > 0) return { lat: allPlaces[0].place.lat, lng: allPlaces[0].place.lng };
    if (days && days.length > 0) {
      const d = days[0];
      const c = resolveCityCoords(d.cityKey) ?? decodeCustomKey(d.cityKey);
      if (c) return { lat: c.lat, lng: c.lng };
      const place = d.places?.find((p) => p.lat && p.lng);
      if (place) return { lat: place.lat, lng: place.lng };
    }
    return { lat: 20, lng: 0 };
  })();

  // Подгонка вида при смене города
  const cityFocus = useMemo(() => {
    if (!mapCityFilter) return null;
    const pts = allPlaces
      .filter((x) => x.day.cityKey === mapCityFilter)
      .map((x) => ({ lat: x.place.lat, lng: x.place.lng }));
    const c = resolveCityCoords(mapCityFilter) ?? decodeCustomKey(mapCityFilter);
    return { pts, fallback: c ? { lat: c.lat, lng: c.lng } : null };
  }, [mapCityFilter, allPlaces]);

  // Стартовый вид: подгоняем под весь маршрут, как только пришли дни
  // (первый рендер компонента происходит ещё на спиннере загрузки).
  const fittedOnce = useRef(false);
  useEffect(() => {
    if (!canvasRef.current || fittedOnce.current || mapCityFilter || !allPlaces.length) return;
    fittedOnce.current = true;
    canvasRef.current.fitPoints(allPlaces.map(({ place }) => place));
  }, [allPlaces, mapCityFilter]);

  // Смена города — подгоняем вид на его места
  const lastCity = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!canvasRef.current || lastCity.current === mapCityFilter) return;
    lastCity.current = mapCityFilter;
    if (!mapCityFilter || !cityFocus) return;
    if (cityFocus.pts.length === 0) {
      if (cityFocus.fallback) canvasRef.current?.focusOn(cityFocus.fallback, { zoomBoost: 12, duration: 0.8 });
      return;
    }
    canvasRef.current?.flyToPoints(cityFocus.pts, 13);
  }, [mapCityFilter, cityFocus]);

  // Шина хранит последнее назначение, пока карта скрыта или загружается.
  // При обычном возврате полёта нет, сохраняются положение и масштаб.
  // ackMapFocus снимает цель один раз. Повторный выбор того же дня после
  // ручного перемещения карты снова должен показать его метки.
  useEffect(() => {
    if (!active || !days || denied) return;
    const deliver = () => {
      if (document.hidden) return;
      const req = peekMapFocus();
      const canvas = canvasRef.current;
      if (!req || !canvas) return;
      ackMapFocus(req);
      if (req.tripId && req.tripId !== tripId) return;
      // Команда из плана имеет приоритет над прежним центром поиска.
      pickPoint(null, false);
      road.show(null);
      setAddMode(false);
      setDistanceOpen(false);
      if (req.dayId) {
        const day = days.find((d) => d.id === req.dayId);
        if (!day) return;
        setSelectedDay(day.dayNumber);
        setSelectedPlace(null);
        if (req.walk && day.places.length) {
          const points = flatRoutePlaces([day]);
          const place = points[walkStart(points)];
          setWalking({ dayId: day.id, placeId: place.id });
          setAddMode(false);
          return;
        }
        setWalking(null);
        if (filters.onlyPhotos || filters.onlyChill || filters.onlyUnvisited ||
            (mapCityFilter && mapCityFilter !== day.cityKey)) resetFilters();
        if (day.places.length) canvas.fitPoints(day.places);
        else canvas.focusOn(req, { zoomBoost: 12 });
        return;
      }
      setWalking(null);
      const target = req.placeId && allPlaces.find(({ place }) => place.id === req.placeId);
      if (target) {
        if (walkDay || filters.onlyPhotos || !filtered.some(({ place }) => place.id === target.place.id)) resetFilters();
        setSelectedPlace(target.place);
        setSelectedDay(target.day.dayNumber);
      }
      canvas.focusOn(target ? target.place : req, { zoomBoost: target ? 15 : 16, duration: 0.6 });
    };
    const unsub = subscribeMapFocus(deliver);
    document.addEventListener("visibilitychange", deliver);
    return () => {
      unsub();
      document.removeEventListener("visibilitychange", deliver);
    };
  }, [active, days, denied, tripId, allPlaces, filtered, filters, mapCityFilter, resetFilters, setSelectedDay, walkDay, road.show]);

  // Фото-метки — самая дорогая часть монтирования (каждая — маркер с <img>,
  // их может быть сотни). На первое открытие вкладки откладываем их до простоя:
  // тайлы и пины мест становятся интерактивными сразу, фото дорисовываются следом.
  const [photosReady, setPhotosReady] = useState(false);
  useEffect(() => {
    if (photosReady) return;
    const warm = () => setPhotosReady(true);
    if ("requestIdleCallback" in window) {
      const id = window.requestIdleCallback(warm, { timeout: 2000 });
      return () => window.cancelIdleCallback(id);
    }
    const t = setTimeout(warm, 800);
    return () => clearTimeout(t);
  }, [photosReady]);

  useBackDismiss(full, screen.close);
  const exploring = active && !denied && !!point;
  useBackDismiss(exploring, () => pickPoint(null));
  useBackDismiss(exploring && explore.searching, explore.back);
  useBackDismiss(exploring && !!explore.selected, explore.back);
  const closeRoad = () => road.show(null);
  useBackDismiss(roadOpen && active && !denied, closeRoad);
  useBackDismiss(active && !!fullscreenPhoto && !denied, () => setFullscreenPhoto(null));

  useEffect(() => {
    if (!active || (!full && !fullscreenPhoto && !addMode && !walkDay && !point && !roadOpen)) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || layersOpen || filtersOpen || selectedPlace || addOpen || distanceOpen) return;
      if (fullscreenPhoto) setFullscreenPhoto(null);
      else if (roadOpen) road.show(null);
      else if (addMode) setAddMode(false);
      else if (point) { if (!explore.back()) pickPoint(null); }
      else if (full) screen.close();
      else setWalking(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, full, screen, point, explore, fullscreenPhoto, layersOpen, filtersOpen, selectedPlace, addOpen, addMode, walkDay, distanceOpen, roadOpen, road]);

  // Пустые состояния
  if (!tripId) {
    return (
      <EmptyHero
        emoji="🗺️"
        title="Нет активной поездки"
        text="Выбери поездку, чтобы открыть карту"
        actionLabel="Мои поездки →"
        onAction={() => setTripSwitcherOpen(true)}
      />
    );
  }

  if (denied || ((isError || isPaused) && !route)) {
    return (
      <div className="py-16 text-center text-muted-foreground space-y-2">
        <div className="text-3xl">🤔</div>
        <p className="text-sm font-medium">{denied ? "Нет доступа к карте поездки" : "Не удалось загрузить карту"}</p>
        <button
          type="button"
          onClick={retry}
          className="mt-2 text-xs px-3 py-2 rounded-lg bg-primary text-primary-foreground min-h-11"
        >
          Обновить
        </button>
      </div>
    );
  }

  if (!isLoading && (!days || days.length === 0)) {
    return (
      <EmptyHero
        emoji="🗺️"
        title="Карта пуста"
        text="Добавьте дни в маршрут, чтобы увидеть места на карте"
        actionLabel="К маршруту →"
        onAction={() => setActiveTab("itinerary")}
      />
    );
  }

  if (isLoading) return <div className="py-20 text-center text-muted-foreground">Загрузка карты…</div>;

  // ---- Действия ----

  const walkTo = (place: Place) => {
    setWalking({ dayId: place.dayId, placeId: place.id });
    canvasRef.current?.focusOn(place, { zoomBoost: 15, duration: 0.35 });
  };

  const walkThrough = (day: Day) => {
    const places = flatRoutePlaces([day]);
    if (!places.length) return;
    setWalking({ dayId: day.id, placeId: places[walkStart(places)].id });
    setSelectedDay(day.dayNumber);
  };

  const dayKey = walkDay ? toDateKey(walkDay.date) : "";
  const lodging = walkDay && lodgings ? nightLodging(lodgings, dayKey) ?? lodgings.find(l => lodgingTouchesDay(l, dayKey)) : undefined;
  const offlineButton = <OfflineMapButton active={active} tripId={tripId} userId={session?.user?.id} dayNumber={walkDay?.dayNumber ?? selectedDay} canEdit={canEdit} />;
  const openPlace = (place: Place) => {
    if (walkDay) setWalking({ dayId: place.dayId, placeId: place.id });
    setSelectedPlace(place);
    const day = days?.find((d) => d.id === place.dayId);
    if (day) setSelectedDay(day.dayNumber);
    canvasRef.current?.focusOn({ lat: place.lat, lng: place.lng }, { zoomBoost: 15, duration: 0.7 });
  };

  // Вид сам подгонится под город в эффекте на mapCityFilter
  const pickCity = setCityFilter;

  // «Показать весь маршрут» — вся поездка целиком, независимо от фильтров
  const fitAll = () => {
    setWalking(null);
    const pts = [
      ...allPlaces.map((x) => ({ lat: x.place.lat, lng: x.place.lng })),
      ...lodgingPins.map((l) => ({ lat: l.lat!, lng: l.lng! })),
      ...(filters.showPhotos && geoPhotos
        ? geoPhotos.filter((p) => p.lat != null && p.lng != null).map((p) => ({ lat: p.lat!, lng: p.lng! }))
        : []),
    ];
    if (pts.length === 0) {
      toast.info("На карте пока нет меток");
      return;
    }
    if (filters.cityFilter || filters.onlyUnvisited || filters.onlyChill || filters.onlyPhotos) {
      patchFilters({ cityFilter: null, onlyUnvisited: false, onlyChill: false, onlyPhotos: false });
    }
    canvasRef.current?.fitPoints(pts);
  };

  // Кнопки +/− : мгновенный шаг зума
  const zoomBy = (d: number) => canvasRef.current?.zoomBy(d);

  const locate = () => {
    if (locating) return;
    if (!navigator.geolocation) {
      toast.error("Геолокация недоступна на этом устройстве");
      return;
    }
    const request = ++locateRequest.current;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (request !== locateRequest.current) return;
        const p = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setMyLoc(p);
        setLocating(false);
        canvasRef.current?.focusOn(p, { zoomBoost: 15, duration: 0.9 });
      },
      () => {
        if (request !== locateRequest.current) return;
        setLocating(false);
        toast.error("Не удалось определить местоположение", {
          description: "Проверьте, что браузеру разрешён доступ к геопозиции",
        });
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 }
    );
  };

  const startAddMode = () => setAddMode(true);

  const confirmAdd = () => {
    const c = canvasRef.current?.getCenter();
    if (!c) return;
    if (!canEdit) return;
    const day = dayForMap(days ?? [], selectedDay, mapCityFilter);
    const approximate = tiles.failed || (!allPlaces.length && Math.abs(c.lat - 20) < 0.0001 && Math.abs(c.lng) < 0.0001);
    setAddData({ ...c, dayId: day?.id, approximate });
    setAddOpen(true);
    setAddMode(false);
  };

  const addIdea = (target: ExploreTarget) => {
    if (!canEdit || saveIdea.isPending) return;
    const name = target.name?.trim() || `Точка на карте · ${target.lat.toFixed(5)}, ${target.lng.toFixed(5)}`;
    saveIdea.mutate({ text: name.slice(0, 200), url: ideaMapLink(target), comment: target.address?.slice(0, 1000) }, {
      onSuccess: () => toast.success("Сохранено в идеях поездки", { description: "В маршруте можно выбрать день и добавить место." }),
      onError: error => toast.error(error.message),
    });
  };
  const addPlace = (target: ExploreTarget) => {
    if (!canEdit) return;
    const day = dayForMap(days ?? [], selectedDay, mapCityFilter);
    setAddData({ ...target, category: mapPlaceCategory(target.category, target.group), dayId: day?.id });
    setAddOpen(true);
  };
  const expandButton = (
    <MapFab label={full ? "Свернуть карту" : "Во весь экран"} onClick={screen.toggle}>
      {full ? <Minimize2 className="size-4.5" /> : <Maximize2 className="size-4.5" />}
    </MapFab>
  );

  const visiblePlaces = roadOpen || (!walkDay && filters.onlyPhotos) ? [] : filtered;
  // Метки фото рисует PhotoPins: кластеры по экранной сетке и только то, что в кадре
  // (раньше — по <Marker> на каждое из до 1000 геофото, все сразу)
  const showPhotoPins = !roadOpen && !walkDay && filters.showPhotos && photosReady && !!geoPhotos?.length;

  return (
    // Без animate-fade-up на корне: его animation-fill:both оставляет
    // transform на предке и ломает position:fixed у полноэкранного режима
    <div className="-mx-3 sm:mx-0">
      {/* Карта-герой: почти весь экран, управление плавает поверх */}
      <div
        data-map-active={active}
        className={cn(
          "trip-map-surface overflow-hidden transition-shadow",
          full
            ? "fixed inset-0 z-[130] rounded-none border-0 bg-background"
            : cn(
                "relative rounded-3xl border shadow-lg h-[calc(100dvh-16.5rem)] min-h-[448px] sm:min-h-[550px] sm:h-[calc(100dvh-14rem)] sm:max-h-[720px]",
                addMode ? "border-primary ring-2 ring-primary/40" : "border-border"
              )
        )}
      >
        <MapCanvas
          ref={canvasRef}
          tiles={tiles}
          center={initialCenter}
          zoom={mapCityFilter ? 12 : 8}
          fullscreen={full}
          active={active}
        >
          <ExploreLayer restoreView={restoreView} enabled={active && !roadOpen && !walkDay && !addMode && !denied}
            point={point} places={explore.points} selected={explore.selected} searching={explore.searching}
            radius={explore.radius} onPoint={pickPoint} onMove={setMoved} onSelect={place => {
              setMoved(null);
              explore.select(place);
            }} />
          {/* Нити маршрута по дням */}
          {roadOpen && <RoadLayer road={road} active={active} />}
          {walkDay && <DayFrame key={walkDay.id} road={dayRoad} active={active && !roadOpen} />}
          {walkTarget && !roadOpen && (walkDay || !filters.onlyPhotos) && (
            <RouteThreads places={filtered} day={walkTarget} road={dayRoad} index={walkDay ? walkIndex : undefined} />
          )}

          {/* Места */}
          {visiblePlaces.map(({ place }, index) => (
            <Marker
              key={place.id}
              position={[place.lat, place.lng]}
              icon={walkDay
                ? makeWalkIcon(index, index === walkIndex, place.status === "visited")
                : makeIcon(place.category, place.status, CATEGORY_META[place.category]?.emoji ?? "📍")}
              title={walkDay ? `${index + 1}. ${place.name}` : place.name}
              zIndexOffset={place.id === walkPlaces[walkIndex]?.id ? 1200 : place.status === "current" ? 1000 : 0}
              eventHandlers={{ click: () => openPlace(place) }}
            />
          ))}

          {/* Жильё с точкой на карте. Перенесённые из маршрута отели уже стоят метками мест */}
          {!roadOpen && !walkDay && !filters.onlyPhotos &&
            lodgingPins.map((l) => (
              <Marker
                key={`lodging-${l.id}`}
                position={[l.lat!, l.lng!]}
                title={l.name}
                icon={makeIcon("hotel", "planned", "🛏️")}
                eventHandlers={{ click: () => setActiveTab("lodging") }}
              />
            ))}

          {/* Геолокация */}
          {myLoc && (
            <>
              <CircleMarker
                center={[myLoc.lat, myLoc.lng]}
                radius={22}
                pathOptions={{ color: "#3b82f6", weight: 1, fillColor: "#3b82f6", fillOpacity: 0.12 }}
              />
              <Marker position={[myLoc.lat, myLoc.lng]} icon={makeLocateIcon()} zIndexOffset={900} />
            </>
          )}

          {/* Фото-метки */}
          {showPhotoPins && <PhotoPins photos={geoPhotos!} onOpenFullscreen={setFullscreenPhoto} />}
        </MapCanvas>

        {roadOpen && <>
          <RoadPanel road={road} active={active} tripId={tripId} userId={session?.user?.id} day={roadDay}
            fullscreen={full} onClose={closeRoad} canEdit={canEdit} />
          <div className="absolute right-2 top-2 z-[640] flex gap-1">
            {recordingDay != null && <button type="button" className="min-h-11 rounded-full bg-card px-3 text-xs font-semibold shadow" onClick={() => setDistanceOpen(true)}>
              GPS · день {recordingDay}
            </button>}
            {tiles.failed && <button className="rounded-full bg-card px-3 text-xs shadow" onClick={tiles.retry}>Вернуть карту</button>}
            {expandButton}
          </div>
        </>}
        {point && <div className={roadOpen ? "invisible" : "contents"} inert={roadOpen}>
          <ExplorePanel explore={explore} point={point} canEdit={canEdit}
            onWalk={target => road.show({day:walkTarget, destination:{...target, name:target.name || "Метка"},
              origin:target.name ? {...point, name:"Выбранная точка"} : undefined, nearby:true})}
            onClose={() => pickPoint(null)} onAddIdea={addIdea} onAddPlace={addPlace} fullscreen={full} />
          <div className="map-tools-top absolute right-2 top-2 z-[640] flex items-center gap-2">
            {moved && <button type="button" onClick={() => searchHere(moved)}
              className="min-h-11 rounded-full border bg-card px-4 text-sm font-semibold shadow-md hover:bg-accent">
              Искать здесь
            </button>}
            {expandButton}
          </div>
          {full && <span className="absolute bottom-1 right-2 z-[600] hidden rounded bg-card/95 px-2 text-[10px] md:block">{MAP_CREDIT}</span>}
        </div>}

        {!addMode && !roadOpen && <>
          {!walkDay && !point && <div className="map-explore-actions absolute left-2 top-[3.75rem] z-[601] flex flex-wrap gap-1.5">
            <button type="button" onClick={() => searchHere(canvasRef.current?.getCenter())}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full border bg-card px-3 text-xs font-semibold shadow-md hover:bg-accent">
              <Compass className="size-4 text-primary" aria-hidden />Что рядом
            </button>
            {recordingDay == null && <button type="button" onClick={() => setDistanceOpen(true)}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full border bg-card px-3 text-xs font-semibold shadow-md hover:bg-accent">
              <RouteIcon className="size-4 text-primary" aria-hidden />Километраж
            </button>}
          </div>}
          {recordingDay != null && <button type="button" onClick={() => setDistanceOpen(true)}
            className={cn("absolute z-[651] flex min-h-11 items-center gap-1.5 rounded-full border bg-card px-3 text-xs font-semibold shadow-md",
              point ? "left-2 top-2 md:left-[24rem]" : walkDay ? "left-2 top-[4.5rem]" : "left-[8rem] top-[3.75rem]")}>
            <span className="size-2 rounded-full bg-emerald-500" />GPS · день {recordingDay}
          </button>}
        </>}

        {walkDay && !roadOpen && (
          <WalkControls road={dayRoad} canEdit={canEdit} home={lodging} offline={offlineButton} onRoad={road.show} days={walkDays} day={walkDay} places={walkPlaces} index={walkIndex} fullscreen={full}
            onDay={walkThrough} onPlace={walkTo} onDetails={openPlace} onExit={() => {
              setWalking(null);
              canvasRef.current?.fitPoints(mapCityFilter && cityFocus?.pts.length ? cityFocus.pts : allPlaces.map(x => x.place));
            }} />
        )}

        {/* Верхняя плавающая строка: города + фильтры */}
        {!roadOpen && !point && !addMode && !walkDay && (
          <div className="absolute top-2 inset-x-2 z-[600] flex items-start gap-1.5 pointer-events-none">
            <div className="chip-rail no-scrollbar flex-1 min-w-0 py-0.5 pointer-events-auto">
              {(cities.length > 1 || (mapCityFilter && cities[0]?.cityKey !== mapCityFilter)) && <CityChip active={mapCityFilter === null} onClick={fitAll}>
                Весь маршрут
              </CityChip>}
              {cities.map((c) => (
                <CityChip
                  key={c.cityKey}
                  active={mapCityFilter === c.cityKey || (!mapCityFilter && cities.length === 1)}
                  accent={c.accentColor}
                  onClick={() => cities.length === 1 ? fitAll() : pickCity(c.cityKey)}
                >
                  {c.city}
                  <span
                    className={cn(
                      "ml-1.5 min-w-5 rounded-full px-1 text-[11px] leading-5 font-semibold tabular-nums",
                      mapCityFilter === c.cityKey || (!mapCityFilter && cities.length === 1) ? "bg-white/15 text-white" : "bg-muted text-muted-foreground"
                    )}
                  >
                    {c.count}
                  </span>
                </CityChip>
              ))}
            </div>
            <MapFab
              label="Фильтры"
              onClick={() => setFiltersOpen(true)}
              badge={activeFilterCount > 0 ? activeFilterCount : undefined}
              className="pointer-events-auto shrink-0"
            >
              <SlidersHorizontal className="size-4.5" />
            </MapFab>
          </div>
        )}

        {!roadOpen && !point && (tiles.failed || stale) && (
          <div role="status" className={cn("absolute left-2 right-16 z-[602] flex max-w-sm items-center justify-between gap-2 rounded-xl border bg-card px-3 text-xs shadow", addMode ? "top-2" : walkDay ? "top-[3.75rem]" : "top-[6.9rem]")}>
            <p className="py-2">{stale ? "Данные не обновились. Изменения временно недоступны." :
              walkDay ? "Карта не загрузилась. Листайте места стрелками." :
              "Карта не загрузилась. Список мест и поиск по адресу доступны."}</p>
            <button type="button" className="min-h-11 shrink-0 font-semibold text-primary" onClick={stale ? retry : tiles.retry}>Повторить</button>
          </div>
        )}

        {/* Правая колонка: зум / слои / геолокация / полный экран / весь маршрут / добавить */}
        {!roadOpen && !point && !addMode && (
          <div className="map-tool-stack absolute right-2 top-[3.75rem] z-[600] flex flex-col gap-1.5">
            <MapFab label="Приблизить" onClick={() => zoomBy(1)} desktopOnly>
              <ZoomIn className="size-4.5" />
            </MapFab>
            <MapFab label="Отдалить" onClick={() => zoomBy(-1)} desktopOnly>
              <ZoomOut className="size-4.5" />
            </MapFab>
            <MapFab label="Стиль карты" onClick={() => setLayersOpen(true)}>
              <Layers className="size-4.5" />
            </MapFab>
            <MapFab label="Где я" onClick={locate} busy={locating}>
              {locating ? <Loader2 className="size-4.5 animate-spin" /> : <LocateFixed className={cn("size-4.5", myLoc && "text-blue-500")} />}
            </MapFab>
            {expandButton}
            {!walkDay && <MapFab label="Показать весь маршрут" onClick={fitAll}>
              <Scan className="size-4.5" />
            </MapFab>}
            {canEdit && !walkDay && (
              <MapFab label="Добавить место" onClick={startAddMode} primary>
                <Plus className="size-5" strokeWidth={2.5} />
              </MapFab>
            )}
          </div>
        )}

        {/* Прицел режима добавления */}
        {addMode && (
          <>
            <div className="absolute inset-0 z-[550] pointer-events-none grid place-items-center">
              <div className="relative size-16">
                <span className="absolute left-1/2 top-0 bottom-0 w-0.5 -translate-x-1/2 bg-primary/60" />
                <span className="absolute top-1/2 left-0 right-0 h-0.5 -translate-y-1/2 bg-primary/60" />
                <span className="absolute left-1/2 top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary ring-4 ring-white/70 shadow-md" />
              </div>
            </div>
            {/* Без backdrop-blur поверх карты: на телефонах пересчёт блюра
                движущейся подложки каждый кадр — главный источник лагов drag */}
            {!tiles.failed && <div className="absolute top-[3.75rem] left-1/2 -translate-x-1/2 z-[600] bg-card/90 text-foreground text-xs font-medium px-3 py-2 rounded-full shadow-lg border border-border whitespace-nowrap">
              Перетащите карту — точка в прицеле
            </div>}
            {full && <span className="absolute bottom-16 right-3 z-[600] rounded bg-card/95 px-2 text-[10px]">{MAP_CREDIT}</span>}
            <div className="absolute bottom-3 inset-x-3 z-[650] flex gap-2">
              <button
                type="button"
                onClick={() => setAddMode(false)}
                className="min-h-12 px-4 rounded-xl bg-card/90 border border-border text-sm font-medium grid place-items-center"
              >
                Отмена
              </button>
              <button
                type="button"
                disabled={!canEdit}
                onClick={confirmAdd}
                className="flex-1 min-h-12 rounded-xl bg-primary text-primary-foreground text-sm font-semibold flex items-center justify-center gap-2 shadow-lg active:scale-[0.98] transition-transform"
              >
                <Plus className="size-4" strokeWidth={3} />
                {tiles.failed ? "Указать адрес" : "Добавить здесь"}
              </button>
            </div>
          </>
        )}

        {/* Рельса мест внизу */}
        {!roadOpen && !point && !addMode && !walkDay && (
          <div className="absolute bottom-2 left-2 right-2 z-[600] rounded-2xl bg-card/90 border border-border shadow-lg overflow-hidden">
            <div className="flex items-center">
            {walkTarget && !filters.onlyPhotos && (
              <button type="button" onClick={() => walkThrough(walkTarget)}
                aria-label={`Прогулка · день ${walkTarget.dayNumber}`}
                aria-describedby={dayRoad.legs.length ? "day-road-preview" : undefined}
                className="min-h-11 inline-flex items-center gap-1 pl-3 pr-1 text-xs font-semibold text-primary shrink-0">
                <Footprints className="size-4" aria-hidden />
                <span className="text-left">Прогулка · день {walkTarget.dayNumber}
                  {dayRoad.legs.length > 0 && <span id="day-road-preview" className="block text-[10px] font-medium text-muted-foreground">
                    {dayRoad.complete
                      ? walkDistance(dayRoad.meters) + " · " + durationLabel(Math.ceil(dayRoad.seconds / 60)) + " · Valhalla"
                      : dayRoad.count ? "Часть пути · Valhalla" : dayRoad.retry ? "Путь не найден" : "По улицам · Valhalla"}
                  </span>}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={() => compact ? setCompactOpen(!compactOpen) : setRailHidden(!railHidden)}
              aria-expanded={!railCollapsed}
              className="flex-1 flex items-center gap-2 px-3 min-h-11 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
            >
              <MapPin className="size-3.5 text-primary" />
              <span>
                {filters.onlyPhotos ? `${photoCount} фото` : `${filtered.length} ${plural(filtered.length, "место", "места", "мест")}`}
                {!filters.onlyPhotos && !activeFilterCount && visitedCount > 0 && allPlaces.length > 0 && (
                  <span className="text-green-600 font-semibold"> · {visitedCount} ✓</span>
                )}
              </span>
              <span className="ml-auto flex items-center gap-2">
                {/* Строка под картой в полном экране не видна, а подпись источников нужна всегда */}
                {full && <span className="hidden text-[10px] font-normal opacity-70 sm:inline">{MAP_CREDIT}</span>}
                {railCollapsed ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
              </span>
            </button>
            </div>
            {full && <div className="px-3 pb-1 text-right text-[10px] text-muted-foreground sm:hidden">{MAP_CREDIT}</div>}
            {!railCollapsed && visiblePlaces.length > 0 && (
              <div className="flex gap-1.5 overflow-x-auto no-scrollbar px-2 pb-2">
                {visiblePlaces.map(({ place, day }) => {
                  const meta = CATEGORY_META[place.category];
                  const visited = place.status === "visited";
                  return (
                    <button
                      key={place.id}
                      type="button"
                      onClick={() => openPlace(place)}
                      className={cn("shrink-0 w-44 rounded-xl bg-card border border-border p-2 text-left active:scale-95 transition-transform hover:border-primary/40", selectedPlace?.id === place.id && "border-primary bg-primary/5")}
                      title={place.name}
                    >
                      <span className="flex items-center gap-1.5">
                        <span
                          className="size-7 rounded-lg grid place-items-center text-sm shrink-0"
                          style={{ background: `${meta?.color}22` }}
                          aria-hidden="true"
                        >
                          {meta?.emoji}
                        </span>
                        <span className="text-[10px] text-muted-foreground font-medium truncate">
                          День {day.dayNumber} · {day.city}
                        </span>
                        {visited && <CheckCircle2 className="size-3.5 text-green-500 ml-auto shrink-0" />}
                      </span>
                      <span className="line-clamp-2 text-xs font-medium break-words mt-1">{place.name}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Пусто после фильтров */}
        {!roadOpen && !point && !addMode && !walkDay && !filters.onlyPhotos && filtered.length === 0 && allPlaces.length > 0 && (
          <div className="absolute inset-0 z-[560] grid place-items-center pointer-events-none px-6">
            <div className="pointer-events-auto rounded-2xl bg-card/95 border border-border shadow-xl px-4 py-4 text-center max-w-[250px]">
              <div className="text-2xl">🔍</div>
              <p className="text-sm font-semibold mt-1">Ничего не найдено</p>
              <p className="text-xs text-muted-foreground mt-0.5">
                Под текущие фильтры не подходит ни одно место
              </p>
              {activeFilterCount > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    resetFilters()
                  }
                  className="mt-2.5 w-full min-h-10 rounded-lg bg-primary text-primary-foreground text-xs font-medium"
                >
                  Сбросить фильтры
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Строка итогов под картой */}
      <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground px-1 pt-2 flex-wrap sm:pr-20">
        <button type="button" onClick={() => {
          const url = new URL(window.location.href);
          if (currentDay) url.searchParams.set("day", String(currentDay.dayNumber));
          else url.searchParams.delete("day");
          window.history.replaceState(window.history.state, "", url);
          setWalking(null);
          setActiveTab("itinerary");
        }} className="inline-flex min-h-11 items-center gap-1 rounded-xl bg-secondary px-3 text-sm font-medium text-foreground">
          <ArrowLeft className="size-4" aria-hidden />{currentDay ? `К дню ${currentDay.dayNumber}` : "К маршруту"}
        </button>
        {!walkDay && !roadOpen && offlineButton}
        {tiles.fallback && !tiles.failed && <button className="min-h-11 text-xs" type="button" onClick={tiles.retry}>Запасной слой · Вернуть</button>}
        {allPlaces.length > 0 && (
          <span>
            Посещено {visitedCount} из {allPlaces.length}
          </span>
        )}
        {photoCount > 0 && (
          <span>
            · {photoCount} {plural(photoCount, "фото", "фото", "фото")} на карте
          </span>
        )}
        <span className="ml-auto opacity-70">{MAP_CREDIT}</span>
      </div>

      <DistancePanel onBuildDay={day => {
        const places = flatRoutePlaces([day]);
        if (places.length > MAX_WALK_POINTS) walkThrough(day);
        else if (places.length > 1) road.show({day, destination:places[places.length-1], allDay:true});
      }} active={active && !denied} open={active && distanceOpen} onOpenChange={setDistanceOpen}
        userId={session?.user?.id} tripId={tripId} days={days ?? []} selectedDay={selectedDay}
        currentDay={route?.meta.currentDayNumber} onPosition={setMyLoc} onRecordingChange={setRecordingDay} />

      <AddPlaceSheet open={active && addOpen} onOpenChange={setAddOpen} initial={addData} onCreated={(place) => {
        const day = days?.find((d) => d.id === place.dayId);
        if (day) setSelectedDay(day.dayNumber);
        if (filters.onlyPhotos || filters.onlyChill || (mapCityFilter && mapCityFilter !== day?.cityKey)) resetFilters();
        pickPoint(null, false);
        canvasRef.current?.focusOn(place);
      }} />

      <PlaceDialog
        place={active ? selectedPlace : null}
        currency={currencySymbol(route?.meta.currency)}
        onClose={() => setSelectedPlace(null)}
      />

      <FiltersSheet
        open={filtersOpen}
        onOpenChange={setFiltersOpen}
        cities={cities}
        filters={filters}
        onChange={patchFilters}
        photoCount={photoCount}
        placeCount={allPlaces.length}
        visitedCount={visitedCount}
        note={mapNote}
      />

      <LayersSheet
        open={layersOpen}
        onOpenChange={setLayersOpen}
        autoTheme={autoTheme}
        onAutoTheme={setAutoTheme}
        manualLayer={manualLayer}
        onManualLayer={(l) => {
          setManualLayer(l);
          setAutoTheme(false);
        }}
        activeLayer={tileLayer}
        isDarkTheme={resolvedTheme === "dark"}
        note={mapNote}
      />

      {/* Полноэкранный просмотр фото */}
      {fullscreenPhoto && typeof document !== "undefined" && createPortal(
        <div
          className="fixed inset-0 z-[300] bg-black/95 flex flex-col items-center justify-center p-4"
          onClick={() => setFullscreenPhoto(null)}
        >
          <button
            className="absolute top-4 right-4 size-11 rounded-full bg-white/10 text-white grid place-items-center hover:bg-white/20 z-10"
            onClick={() => setFullscreenPhoto(null)}
            aria-label="Закрыть"
          >
            <X className="size-5" />
          </button>
          <img
            src={fullscreenPhoto.url}
            alt={fullscreenPhoto.caption || ""}
            className="max-w-full max-h-[75vh] object-contain rounded-lg shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
          <div className="mt-4 text-center max-w-md">
            {fullscreenPhoto.caption && <div className="text-white font-medium text-sm">{fullscreenPhoto.caption}</div>}
            {fullscreenPhoto.address && (
              <div className="text-white/60 text-xs mt-1 flex items-center justify-center gap-1">
                <MapPin className="size-3" /> {fullscreenPhoto.address}
              </div>
            )}
            <div className="text-white/50 text-xs mt-1">
              {fullscreenPhoto.user?.emoji} {fullscreenPhoto.user?.name} · День {fullscreenPhoto.day?.dayNumber}
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}

/** Плавающая круглая кнопка на карте */
function MapFab({
  children,
  label,
  onClick,
  primary,
  badge,
  busy,
  className,
  desktopOnly,
}: {
  children: ReactNode;
  label: string;
  onClick: () => void;
  primary?: boolean;
  badge?: number;
  busy?: boolean;
  className?: string;
  /** Скрыть на мобильных (там есть pinch-zoom) */
  desktopOnly?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className={cn(
        "relative size-11 rounded-full grid place-items-center shadow-lg border transition-all active:scale-90",
        primary
          ? "bg-primary text-primary-foreground border-primary/50 shadow-primary/30"
          : "bg-card/90 text-foreground border-border hover:bg-accent",
        desktopOnly && "max-sm:hidden",
        className
      )}
    >
      {children}
      {badge != null && badge > 0 && (
        <span className="absolute -top-1 -right-1 min-w-[1.15rem] h-[1.15rem] px-1 rounded-full bg-primary text-primary-foreground text-[10px] font-bold grid place-items-center border-2 border-card">
          {badge}
        </span>
      )}
    </button>
  );
}

function CityChip({
  children,
  active,
  accent,
  onClick,
}: {
  children: ReactNode;
  active: boolean;
  accent?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "flex items-center min-h-11 px-3 rounded-full text-xs font-medium whitespace-nowrap transition-colors shadow-sm border",
        active ? "text-white border-transparent" : "bg-card/90 border-border text-foreground hover:bg-accent"
      )}
      style={active ? { background: accent ? `color-mix(in oklab, ${accent} 64%, black)` : "var(--primary)" } : undefined}
    >
      {children}
    </button>
  );
}
