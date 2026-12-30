"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useBodyScrollLock } from "@/hooks/use-body-scroll-lock";

// Растягиваем существующую карту без пересоздания Leaflet. В браузерах с
// Fullscreen API разворачиваем весь документ, чтобы диалоги в body остались видны.
export function useMapFullscreen(active: boolean) {
  const [expanded, setExpanded] = useState(false);
  const own = useRef(false);
  const full = active && expanded;
  if (!active && expanded) setExpanded(false);
  useBodyScrollLock(full);
  useEffect(() => {
    const changed = () => {
      if (own.current && !document.fullscreenElement) {
        own.current = false;
        setExpanded(false);
      }
    };
    document.addEventListener("fullscreenchange", changed);
    return () => document.removeEventListener("fullscreenchange", changed);
  }, []);
  useLayoutEffect(() => {
    if (!full) return;
    document.body.classList.add("map-fs");
    return () => {
      document.body.classList.remove("map-fs");
      if (own.current && document.fullscreenElement === document.documentElement) {
        void document.exitFullscreen().catch(() => {});
      }
      own.current = false;
    };
  }, [full]);

  function toggle() {
    setExpanded(!full);
    if (full || !document.fullscreenEnabled || document.fullscreenElement) return;
    own.current = true;
    void document.documentElement.requestFullscreen({ navigationUI: "hide" }).then(() => {
      if (!own.current && document.fullscreenElement === document.documentElement) {
        void document.exitFullscreen().catch(() => {});
      }
    }).catch(() => { own.current = false; }); // Остаётся режим на всю область окна.
  }

  return { full, toggle, close: () => setExpanded(false) };
}
