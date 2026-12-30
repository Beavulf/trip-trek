"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { Marker, useMap } from "react-leaflet";
import L from "leaflet";
import type { NearbyPlace } from "@/lib/nearby-places";
import { validLocation, type MapLocation } from "@/lib/map-location";
import { spacedPins, visibleMapFrame } from "@/lib/map-discovery";

type Props = {
  enabled: boolean;
  restoreView: boolean;
  point: MapLocation | null;
  places: NearbyPlace[];
  selected: NearbyPlace | null;
  searching: boolean;
  radius: number;
  onPoint(point: MapLocation | null): void;
  onMove(point: MapLocation | null): void;
  onSelect(place: NearbyPlace): void;
};

function frame(map: L.Map) {
  const panel = map.getContainer().parentElement?.querySelector<HTMLElement>("[data-explore-panel]");
  const { x, y } = map.getSize();
  return visibleMapFrame(x, y, panel?.offsetWidth ?? 0, panel?.offsetHeight ?? 0);
}

function pin(n: number, active: boolean) {
  const size = active ? 38 : 32;
  // Данные стороннего сервиса не попадают в HTML маркера.
  return L.divIcon({
    className: "explore-poi" + (active ? " is-active" : ""),
    html: "<span>" + n + "</span>",
    iconSize: [size, size], iconAnchor: [size / 2, size / 2],
  });
}

const locationPin = L.divIcon({
  className: "explore-location", html: "<span></span>", iconSize: [28, 35], iconAnchor: [14, 34],
});

export function ExploreLayer({ enabled, restoreView, point, places, selected, searching, radius, onPoint, onSelect, onMove }: Props) {
  const map = useMap();
  const original = useRef<{ center: L.LatLng; zoom: number } | null>(null);
  const icons = useMemo(() => places.map((p, i) => pin(i + 1, p.id === selected?.id)), [places, selected?.id]);
  const subscribeZoom = useCallback((notify: () => void) => {
    map.on("zoomend", notify);
    return () => { map.off("zoomend", notify); };
  }, [map]);
  const level = useSyncExternalStore(subscribeZoom, () => map.getZoom());
  const shown = useMemo(() => spacedPins(
    places.map(p => map.project([p.lat, p.lng], level)),
    places.findIndex(p => p.id === selected?.id)
  ), [map, places, selected?.id, level]);
  const active = !!point && enabled;
  const lastTap = useRef(0);
  const dragged = useRef(false);
  const callbackRef = useRef({ onMove, onPoint });
  useLayoutEffect(() => { callbackRef.current = { onMove, onPoint }; });

  useEffect(() => {
    if (!enabled) return;
    const dblclick = () => {
      // Leaflet уже приближает карту. Не возвращаем её к виду до первого щелчка.
      if (Date.now() - lastTap.current < 550) {
        original.current = null;
        callbackRef.current.onPoint(null);
      }
    };
    const drag = () => { dragged.current = true; };
    const pick = (event: L.LeafletMouseEvent) => {
      if (event.originalEvent.defaultPrevented || event.originalEvent.detail > 1) return;
      const picked = event.latlng.wrap();
      if (!validLocation(picked)) return;
      lastTap.current = Date.now();
      callbackRef.current.onPoint({ lat: picked.lat, lng: picked.lng });
    };
    const moved = () => {
      if (!dragged.current) return;
      dragged.current = false;
      if (!point) return;
      const { x, y } = frame(map);
      const c = map.containerPointToLatLng([x, y]).wrap();
      const different = map.distance(c, [point.lat, point.lng]) > Math.max(50, radius * 0.18);
      callbackRef.current.onMove(different && validLocation(c) ? { lat: c.lat, lng: c.lng } : null);
    };
    map.on("click", pick);
    map.on("dblclick", dblclick);
    map.on("dragstart", drag);
    map.on("moveend", moved);
    return () => {
      map.off("click", pick);
      map.off("dblclick", dblclick);
      map.off("dragstart", drag);
      map.off("moveend", moved);
    };
  }, [enabled, map, point, radius]);

  useLayoutEffect(() => {
    if (!point) {
      const previous = original.current;
      original.current = null;
      if (previous && enabled && restoreView) map.setView(previous.center, previous.zoom, { animate: false });
      return;
    }
    if (!active) return;
    original.current ??= { center: map.getCenter(), zoom: map.getZoom() };
    let frameId = 0;
    // Сама панель появляется сразу, но не двигаем карту между двумя
    // щелчками. Если пользователь начал тянуть карту, сохраняем его положение.
    let delayed: number | undefined;
    const cancel = () => { cancelAnimationFrame(frameId); window.clearTimeout(delayed); };
    const centerPanel = () => {
      cancelAnimationFrame(frameId);
      frameId = requestAnimationFrame(() => {
        if (!map.getContainer().clientWidth) return;
        callbackRef.current.onMove(null);
        const { x, y, w, h } = frame(map);
        const size = map.getSize();
        const target = selected ?? point;
        const center = L.latLng(target.lat, target.lng);
        let zoom = map.getZoom();
        if (selected) zoom = Math.max(zoom, 16);
        else if (searching) {
          const bounds = center.toBounds(radius * 2);
          const padding = L.point(size.x - w, size.y - h);
          zoom = Math.max(radius <= 300 ? 16 : radius <= 800 ? 15 : 13, Math.min(17, map.getBoundsZoom(bounds, false, padding)));
        }
        // Точка попадает в центр свободной части карты над панелью или справа от списка.
        const corrected = map.unproject(map.project(center, zoom).add([size.x / 2 - x, size.y / 2 - y]), zoom);
        map.setView(corrected, zoom, { animate: false });
      });
    };
    const fit = () => {
      cancel();
      const wait = searching ? 0 : 280 - (Date.now() - lastTap.current);
      if (wait > 0) delayed = window.setTimeout(centerPanel, wait);
      else centerPanel();
    };
    fit();
    map.on("dragstart", cancel);
    const panel = map.getContainer().parentElement?.querySelector<HTMLElement>("[data-explore-panel]");
    const observer = new ResizeObserver(fit);
    if (panel) observer.observe(panel);
    map.on("resize", fit);
    return () => {
      cancel();
      map.off("dragstart", cancel);
      observer.disconnect();
      map.off("resize", fit);
    };
  }, [map, active, point, selected, searching, radius, restoreView, enabled]);

  if (!enabled || !point) return null;
  return <>
    <Marker icon={locationPin} position={[point.lat, point.lng]} interactive={false} keyboard={false} zIndexOffset={1310} />
    {shown.map(i => {
      const place = places[i];
      return <Marker key={place.id} position={[place.lat, place.lng]} icon={icons[i]}
        title={place.name} alt={place.name} zIndexOffset={place.id === selected?.id ? 1700 : 1400}
        eventHandlers={{ click: () => onSelect(place) }} />;
    })}
  </>;
}
