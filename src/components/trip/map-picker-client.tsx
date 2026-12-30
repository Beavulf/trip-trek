"use client";

// CSS Leaflet едет вместе с этим чанком (см. trip-map.tsx)
import "leaflet/dist/leaflet.css";
import { useEffect, useMemo } from "react";
import { MapContainer, TileLayer, Marker, useMapEvents, useMap } from "react-leaflet";
import L from "leaflet";
import { TILE_LAYERS } from "@/lib/map-layers";
import type { useMapTiles } from "./map/use-map-tiles";

function makePickerIcon() {
  return L.divIcon({
    className: "trip-map-picker-pin",
    html: `<div style="width:32px;height:32px;border-radius:50% 50% 50% 0;background:#f97316;transform:rotate(-45deg);border:3px solid white;box-shadow:0 2px 8px rgba(0,0,0,0.4);"></div>`,
    iconSize: [32, 32],
    iconAnchor: [16, 32],
  });
}

export default function PickerClient({
  pos,
  setPos,
  tiles,
}: {
  pos: { lat: number; lng: number };
  setPos: (p: { lat: number; lng: number }) => void;
  tiles: ReturnType<typeof useMapTiles>;
}) {
  const icon = useMemo(() => makePickerIcon(), []);

  return (
    <MapContainer
      center={[pos.lat, pos.lng]}
      zoom={15}
      className="w-full h-full"
      zoomControl={true}
    >
      <TileLayer
        key={tiles.tileKey}
        url={TILE_LAYERS[tiles.layer].url}
        attribution={TILE_LAYERS[tiles.layer].attr}
        eventHandlers={tiles.handlers}
        maxNativeZoom={tiles.layer === "light" ? 16 : 19}
      />
      <PickerMarker pos={pos} setPos={setPos} icon={icon} />
      <RecenterOn pos={pos} />
    </MapContainer>
  );
}

function PickerMarker({
  pos,
  setPos,
  icon,
}: {
  pos: { lat: number; lng: number };
  setPos: (p: { lat: number; lng: number }) => void;
  icon: L.DivIcon | null;
}) {
  useMapEvents({
    click(e) {
      setPos({ lat: e.latlng.lat, lng: e.latlng.wrap().lng });
    },
  });
  if (!icon) return null;
  return (
    <Marker
      position={[pos.lat, pos.lng]}
      icon={icon}
      draggable={true}
      eventHandlers={{
        dragend: (e) => {
          const ll = e.target.getLatLng().wrap();
          setPos({ lat: ll.lat, lng: ll.lng });
        },
      }}
    />
  );
}

function RecenterOn({ pos }: { pos: { lat: number; lng: number } }) {
  const map = useMap();
  useEffect(() => {
    map.invalidateSize();
    map.panTo([pos.lat, pos.lng], { animate: false });
  }, [pos.lat, pos.lng, map]);
  useEffect(() => {
    const observer = new ResizeObserver(() => map.invalidateSize());
    observer.observe(map.getContainer());
    return () => observer.disconnect();
  }, [map]);
  return null;
}
