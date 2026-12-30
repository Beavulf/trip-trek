"use client";

// MapCanvas — глубокий модуль карты: владеет Leaflet-контейнером и всей хрупкой
// жизнью (готовность инстанса, полёты, invalidateSize после fullscreen, заморозка
// анимаций на drag). Вместо таймерного фольклора — очередь команд FIFO: полёты
// исполняются строго в порядке вызова, как только инстанс готов, поэтому порядок
// «mount-fitBounds, потом фокус» больше не зависит от миллисекунд.
// Наружу — императивный интерфейс (MapCanvasHandle) и children-слот для
// декларативных маркеров/попапов. Кандидат №3 аудита 2026-09-12, фаза 4d.
import {
  forwardRef,
  useCallback,
  useEffect,
  useLayoutEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { MapContainer, TileLayer } from "react-leaflet";
import L from "leaflet";
import type { useMapTiles } from "./use-map-tiles";
import { TILE_LAYERS } from "@/lib/map-layers";

export interface MapPoint {
  lat: number;
  lng: number;
}

export interface MapCanvasHandle {
  /** Полёт к точке; итоговый зум = max(текущий, zoomBoost). */
  focusOn(point: MapPoint, opts?: { zoomBoost?: number; duration?: number }): void;
  /** Подогнать вид под точки мгновенно (без анимации) — стартовый вид и «весь маршрут». */
  fitPoints(points: MapPoint[]): void;
  /** Полёт с автозумом под точки (город); одна точка — полёт к ней не ниже minZoom. */
  flyToPoints(points: MapPoint[], minZoom: number): void;
  /** Мгновенный шаг зума (кнопки +/−). */
  zoomBy(delta: number): void;
  /** Центр карты сейчас (прицел режима добавления). */
  getCenter(): MapPoint | null;
}

interface MapCanvasProps {
  tiles: ReturnType<typeof useMapTiles>;
  center: MapPoint;
  zoom: number;
  /** Полноэкранный режим: контейнер меняется — пересчитать размер после css-перехода */
  fullscreen?: boolean;
  /**
   * Вкладка видима. Карта живёт между вкладками спрятанной (display:none) —
   * у контейнера тогда нулевые размеры, и полёты по ней ломают вид. Пока active=false,
   * команды копятся в очереди; на возврат — invalidateSize и сброс очереди по порядку.
   */
  active?: boolean;
  className?: string;
  children?: ReactNode;
}

// Оставляем место под города сверху, кнопки справа и список мест снизу.
// Асимметричные поля сохраняют масштаб на узком экране.
const routePadding: L.FitBoundsOptions = {
  paddingTopLeft: [28, 102],
  paddingBottomRight: [78, 144],
};

/** Полёт к точкам с автозумом; одна точка — просто полёт не ниже minZoom. */
function flyToPts(map: L.Map, pts: MapPoint[], minZoom: number) {
  if (pts.length === 0) return;
  const animate = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (pts.length === 1) {
    map.flyTo([pts[0].lat, pts[0].lng], Math.max(map.getZoom(), minZoom), { duration: 0.8, animate });
    return;
  }
  map.flyToBounds(L.latLngBounds(pts.map((p) => [p.lat, p.lng] as [number, number])), {
    duration: 0.8, animate,
    ...routePadding,
  });
}

export const MapCanvas = forwardRef<MapCanvasHandle, MapCanvasProps>(function MapCanvas(
  { tiles, center, zoom, fullscreen, active = true, className, children },
  ref
) {
  const { layer } = tiles;
  const mapRef = useRef<L.Map | null>(null);
  const [instance, setInstance] = useState<L.Map | null>(null);
  const bindMap = useCallback((map: L.Map | null) => {
    mapRef.current = map;
    setInstance(map);
  }, []);
  // Готовность инстанса и очередь команд: до готовности команды копятся,
  // после — исполняются немедленно; порядок вызовов сохраняется.
  const queueRef = useRef<Array<(m: L.Map) => void>>([]);
  const readyRef = useRef(false);
  const activeRef = useRef(active);

  const flushQueue = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    const queued = queueRef.current;
    queueRef.current = [];
    queued.forEach((fn) => fn(map));
  }, []);

  // React Leaflet читает scrollWheelZoom только при создании карты. Смена ширины требует
  // явного переключения: прежний старт с false оставлял колесо выключенным и на компьютере.
  useEffect(() => {
    if (!instance) return;
    const mq = window.matchMedia("(min-width: 641px)");
    const sync = () => {
      if (mq.matches) instance.scrollWheelZoom.enable();
      else instance.scrollWheelZoom.disable();
    };
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, [instance]);

  // Возврат на вкладку: display:none обнулял размеры контейнера — пересчитываем
  // и только потом выпускаем накопленные за время скрытности команды (стартовый
  // fitBounds, фокус из шины map-bus) — иначе полёт считается по нулевым размерам.
  useEffect(() => {
    activeRef.current = active;
    if (!active) return;
    const map = mapRef.current;
    if (!map) return;
    map.invalidateSize();
    flushQueue();
  }, [active, flushQueue]);

  // Ссылка MapContainer появляется после создания контекста. Ожидание 250 мс
  // давало вспышку исходного масштаба перед подгонкой маршрута.
  useEffect(() => {
    const map = instance;
    if (!map) return;
    readyRef.current = true;
    const el = map.getContainer();
    const pause = () => el.classList.add("map-anim-paused");
    const resume = () => el.classList.remove("map-anim-paused");
    map.on("movestart", pause);
    map.on("moveend", resume);
    if (activeRef.current) flushQueue();
    return () => {
      map.off("movestart", pause);
      map.off("moveend", resume);
      readyRef.current = false;
    };
  }, [instance, flushQueue]);

  useImperativeHandle(ref, () => ({
    focusOn(point, opts) {
      const run = (m: L.Map) => {
        m.flyTo([point.lat, point.lng], Math.max(m.getZoom(), opts?.zoomBoost ?? 15), {
          duration: opts?.duration ?? 0.7,
          animate: !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
        });
      };
      if (readyRef.current && activeRef.current && mapRef.current) run(mapRef.current);
      else queueRef.current.push(run);
    },
    fitPoints(points) {
      const run = (m: L.Map) => {
        // сразу после выхода из полного экрана размер мог измениться,
        // а fitBounds считает его сам — пересчитываем принудительно
        m.invalidateSize();
        if (points.length === 0) return;
        if (points.length === 1) {
          m.setView([points[0].lat, points[0].lng], Math.max(m.getZoom(), 12), { animate: false });
          return;
        }
        m.fitBounds(L.latLngBounds(points.map((p) => [p.lat, p.lng] as [number, number])), {
          ...routePadding,
          animate: false,
        });
      };
      if (readyRef.current && activeRef.current && mapRef.current) run(mapRef.current);
      else queueRef.current.push(run);
    },
    flyToPoints(points, minZoom) {
      const run = (m: L.Map) => flyToPts(m, points, minZoom);
      if (readyRef.current && activeRef.current && mapRef.current) run(mapRef.current);
      else queueRef.current.push(run);
    },
    zoomBy(delta) {
      const m = mapRef.current;
      if (m) m.setZoom(m.getZoom() + delta, { animate: false });
    },
    getCenter() {
      const m = mapRef.current;
      if (!m) return null;
      const c = m.getCenter().wrap();
      return { lat: c.lat, lng: c.lng };
    },
  }), []);

  // Вращение устройства, панели браузера и fullscreen меняют размер
  // контейнера в разные моменты. Пересчитываем реальную область до отрисовки.
  useLayoutEffect(() => {
    if (!active || !instance) return;
    const element = instance.getContainer();
    const resize = () => {
      if (element.clientWidth && element.clientHeight) {
        instance.invalidateSize({ animate: false, debounceMoveend: true });
      }
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    return () => observer.disconnect();
  }, [fullscreen, active, instance]);

  return (
    <MapContainer
      ref={bindMap}
      center={[center.lat, center.lng]}
      zoom={zoom}
      scrollWheelZoom={false}
      zoomControl={false}
      maxZoom={19}
      // Штатная плашка Leaflet наезжала на рейку мест. Источники подписаны
      // в trip-map.tsx (MAP_CREDIT): без подписи OSM и Esri подложку использовать нельзя
      attributionControl={false}
      className={className ?? "w-full h-full bg-muted"}
    >
      <TileLayer
        key={tiles.tileKey}
        url={TILE_LAYERS[layer].url}
        keepBuffer={4}
        eventHandlers={tiles.handlers}
        maxZoom={19}
        maxNativeZoom={layer === "light" || layer === "dark" ? 16 : 19}
      />
      {/* Базовый серый слой Esri не содержит ни названий улиц, ни городов.
          Сбой подписей не должен переключать уже загруженную подложку. */}
      {(layer === "dark" || layer === "light") && <TileLayer
        key={layer + "-labels"}
        url={TILE_LAYERS[layer].url.replace("_Base/", "_Reference/")}
        keepBuffer={2}
        updateWhenIdle
        maxNativeZoom={16}
        maxZoom={19}
        zIndex={2}
      />}
      {children}
    </MapContainer>
  );
});
