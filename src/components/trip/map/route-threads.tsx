"use client";

import { useLayoutEffect, useMemo, useRef } from "react";
import L from "leaflet";
import { Polyline, useMap } from "react-leaflet";
import type { DayRoad } from "@/hooks/trip/use-day-road";
import type { Day, Place } from "@/lib/types";
import { buildRouteThreads } from "@/lib/route-threads";
import type { MapLocation } from "@/lib/map-location";

const pair = (p: MapLocation): L.LatLngTuple => [p.lat, p.lng];

// Подгоняем вид только при входе в день. Если после запроса выяснилось,
// что дорога огибает препятствие, расширяем границы до первого жеста.
export function DayFrame({ road, active }: { road: DayRoad; active: boolean }) {
  const map = useMap();
  const fitted = useRef(false);
  const moved = useRef(false);
  const { stops, legs } = road;
  useLayoutEffect(() => {
    const remember = () => { if (fitted.current) moved.current = true; };
    const element = map.getContainer();
    element.addEventListener("pointerdown", remember);
    element.addEventListener("wheel", remember);
    map.on("movestart", remember);
    return () => {
      element.removeEventListener("pointerdown", remember);
      element.removeEventListener("wheel", remember);
      map.off("movestart", remember);
    };
  }, [map]);
  useLayoutEffect(() => {
    if (!active || moved.current || !stops.length) return;
    const frame = requestAnimationFrame(() => {
      const element = map.getContainer();
      if (moved.current || !element.clientWidth) return;
      const panel = element.parentElement?.querySelector<HTMLElement>(".map-walk-controls");
      const {x, y} = map.getSize();
      const bottom = Math.min(y - 154, (panel?.offsetHeight ?? 160) + 32);
      const positions = [...stops.map(pair), ...legs.flatMap(leg => leg?.path.map(pair) ?? [])];
      if (fitted.current && positions.every(p => {
        const pos = map.latLngToContainerPoint(p);
        return pos.x >= 18 && pos.x <= x - 56 && pos.y >= 72 && pos.y <= y - bottom + 12;
      })) return;
      map.fitBounds(L.latLngBounds(positions), {
        paddingTopLeft: [28, 94], paddingBottomRight: [70, bottom],
        maxZoom: stops.length === 1 ? 16 : 18, animate: false,
      });
      moved.current = false;
      fitted.current = true;
    });
    return () => cancelAnimationFrame(frame);
  }, [active, stops, legs, map]);
  return null;
}

export function RouteThreads({ places, day, road, index }: {
  places: { place: Place; day: Day }[];
  day: Day;
  road: DayRoad;
  index?: number;
}) {
  const { legs, stops } = road;
  const lines = useMemo(() => {
    // Фильтр может скрыть B, но это не повод соединять A и C напрямую.
    const visible = new Set(places.map(item => item.place.id));
    const segments = buildRouteThreads(stops.map(place => ({place, day})));
    return segments.flatMap((s, i) => {
      const leg = legs[i];
      if (!leg || !visible.has(s.a.id) || !visible.has(s.b.id)) return [];
      return [{ ...s, i, positions: leg.path.map(pair) }];
    });
  }, [day, places, stops, legs]);

  return <>
    {lines.map(s => <Polyline key={"halo-" + s.i} positions={s.positions} interactive={false}
      className="day-road-halo" pathOptions={{color:"#fff", opacity:0.88, weight:8}} />)}
    {lines.map(s => {
      const next = index !== undefined && s.i === Math.max(0, index - 1);
      return <Polyline key={s.a.id + "-" + s.b.id} positions={s.positions} interactive={false}
        className="day-road" smoothFactor={0.5}
        pathOptions={{color: s.done ? "#047857" : next ? "#0369a1" : s.color,
          opacity: 1, weight: next ? 5.5 : 4.5, lineCap: "round", lineJoin: "round"}} />;
    })}
  </>;
}
