"use client";

import { useLayoutEffect, useMemo, useRef } from "react";
import L from "leaflet";
import { CircleMarker, Marker, Polyline, useMap } from "react-leaflet";
import { planStops } from "@/lib/walking-plan";
import type { WalkingView } from "@/hooks/trip/use-walking-route";
import type { MapLocation } from "@/lib/map-location";

function numbered(index: number) {
  return L.divIcon({ className: "explore-poi", html: "<span>" + (index + 1) + "</span>",
    iconSize: [32, 32], iconAnchor: [16, 16] });
}

export function RoadLayer({ road, active }: { road: WalkingView; active: boolean }) {
  const map = useMap();
  const { data, request, step } = road;
  const path = useMemo(() => data?.path.map(p => [p.lat, p.lng] as L.LatLngTuple), [data]);
  const points = useMemo(() => {
    if (request) return request.stops;
    const plan = road.plan;
    if (!plan) return [];
    if (plan.allDay) return planStops(plan.day);
    return plan.origin ? [plan.origin, plan.destination] : [plan.destination];
  }, [request, road.plan]);
  const icons = useMemo(() => points?.map((_, i) => numbered(i)), [points]);
  // Вход и ближайшая пешеходная дорожка могут быть на расстоянии десятков метров.
  const bounds = useMemo(() => path?.length
    ? L.latLngBounds(path).extend(L.latLngBounds(points.map(p => [p.lat, p.lng] as L.LatLngTuple)))
    : null, [path, points]);
  const selected = data && step != null ? data.path[data.steps[step]?.pathIndex] : null;
  const original = useRef<{center: L.LatLng; zoom: number} | null>(null);
  useLayoutEffect(() => {
    original.current = {center: map.getCenter(), zoom: map.getZoom()};
    return () => {
      const was = original.current;
      if (map.getContainer().isConnected && was) map.setView(was.center, was.zoom, {animate: false});
    };
  }, [map]);
  useLayoutEffect(() => {
    if (!active || !bounds) return;
    const panel = map.getContainer().parentElement?.querySelector<HTMLElement>("[data-road-panel]");
    let frameId = 0;
    const fit = () => {
      cancelAnimationFrame(frameId);
      frameId = requestAnimationFrame(() => {
        if (!map.getContainer().clientWidth) return;
        const {x, y} = map.getSize();
        const side = !!panel && panel.offsetWidth < x * 0.8;
        const left = side ? (panel?.offsetWidth ?? 0) + 35 : 26;
        const bottom = side ? 30 : Math.min(y - 108, (panel?.offsetHeight ?? 0) + 30);
        const top = 60;
        const right = 32;
        // Выбранный манёвр остаётся над шторкой даже на узком экране.
        if (selected) {
          const zoom = Math.max(17, map.getZoom());
          const c = map.project([selected.lat, selected.lng], zoom).add([(right - left) / 2, (bottom - top) / 2]);
          map.setView(map.unproject(c, zoom), zoom, {animate: false});
        } else {
          map.fitBounds(bounds, { paddingTopLeft: [left, top],
            paddingBottomRight: [right, bottom], maxZoom: 18, animate: false });
        }
      });
    };
    fit();
    const observer = new ResizeObserver(fit);
    if (panel) observer.observe(panel);
    map.on("resize", fit);
    return () => {
      observer.disconnect();
      map.off("resize", fit);
      cancelAnimationFrame(frameId);
    };
  }, [bounds, selected, active, map]);

  if (!points || !icons) return null;
  const pair = (p: MapLocation): L.LatLngTuple => [p.lat, p.lng];
  return <>
    {path && <>
      <Polyline positions={path} interactive={false} className="walking-halo" pathOptions={{color: "#fff", opacity: 0.93, weight: 9}} />
      <Polyline positions={path} interactive={false} className="walking-line" pathOptions={{color: "#0369a1", opacity: 1, weight: 5}} />
    </>}
    {points.map((stop, i) => request?.round && i === points.length - 1 ? null :
      <Marker key={i} position={pair(stop)} title={stop.name} alt={stop.name} zIndexOffset={1750}
        icon={icons[i]} interactive={false} keyboard={false} />)}
    {selected && <CircleMarker center={pair(selected)} radius={10} interactive={false}
      pathOptions={{color:"#fff", fillColor:"#ea580c", weight:3, fillOpacity:1}} />}
  </>;
}
