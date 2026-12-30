"use client";

import { useMemo, useSyncExternalStore } from "react";
import { useAuth } from "@/hooks/use-auth";
import { type Look, lookKey, readLook } from "@/lib/trip-look";
import { useCurrentTripId } from "./trip-id";

const event = "tt-look";
function subscribe(change: () => void) {
  window.addEventListener(event, change);
  window.addEventListener("storage", change);
  return () => {
    window.removeEventListener(event, change);
    window.removeEventListener("storage", change);
  };
}
const empty = () => null;

export function useTripLook() {
  const { data } = useAuth();
  const id = data?.user?.id;
  const trip = useCurrentTripId();
  const key = id && trip ? lookKey(id, trip) : null;
  const raw = useSyncExternalStore(subscribe, () => {
    try { return key && localStorage.getItem(key); } catch { return null; }
  }, empty);
  const look = useMemo(() => readLook(raw), [raw]);
  function save(next: Look) {
    if (!key) return false;
    try {
      localStorage.setItem(key, JSON.stringify(next));
      window.dispatchEvent(new Event(event));
      return true;
    } catch { return false; }
  }
  return { look, save, trip, key };
}
