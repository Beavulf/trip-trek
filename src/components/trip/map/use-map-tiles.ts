"use client";

import { useMemo, useState } from "react";
import type { MapLayerKey } from "@/lib/map-layers";

/** Leaflet считает слой загруженным и после ошибок. Считаем только текущую серию,
 * иначе одиночные пропуски на длинном маршруте вынудят сменить слой. */
export function useMapTiles(preferred: MapLayerKey, automatic: boolean) {
  const [attempt, setAttempt] = useState(0);
  const preference = `${preferred}-${automatic}-${attempt}`;
  const [fallbackFor, setFallbackFor] = useState("");
  const fallback = fallbackFor === preference;
  const layer: MapLayerKey = fallback ? (preferred === "voyager" ? "light" : "voyager") : preferred;
  const key = `${preference}-${layer}`;
  const [failedFor, setFailedFor] = useState("");
  const failed = failedFor === key;

  const handlers = useMemo(() => {
    let failures = 0;
    let loaded = 0;
    return {
      loading() { failures = 0; loaded = 0; },
      tileload() { loaded++; },
      tileerror() { failures++; },
      load() {
        if (failures && !loaded) {
          if (automatic && !fallback) setFallbackFor(preference);
          else setFailedFor(key);
        } else if (loaded) {
          setFailedFor("");
        }
      },
    };
  }, [automatic, fallback, preference, key]);

  return { layer, tileKey: key, handlers, failed, fallback, retry: () => setAttempt((n) => n + 1) };
}
