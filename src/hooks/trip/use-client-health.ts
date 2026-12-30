"use client";

import { useEffect, useRef } from "react";
import type { HealthEvent } from "@/lib/client-health";
import { useTripStore, type TripTab } from "@/lib/trip-store";

let started = false;
function available() {
  return navigator.onLine && navigator.doNotTrack !== "1" &&
    !(navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl;
}

function report(item: HealthEvent) {
  // Адрес страницы, текст ошибок, содержимое и идентификаторы поездки не отправляются.
  if (!available() || ("ms" in item && item.ms > 120000)) return;
  void fetch("/api/client-health", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(item),
    referrerPolicy: "no-referrer", priority: "low",
  }).catch(() => undefined);
}
function mobile() { return matchMedia("(max-width: 760px)").matches; }

export function useClientHealth(shown: TripTab | undefined, pending: boolean) {
  const change = useRef<{ section: TripTab; at: number } | null>(null);
  useEffect(() => {
    let last = -Infinity;
    const fault = (event: "error" | "reject") => {
      if (performance.now() - last < 3000) return;
      last = performance.now();
      report({ section: useTripStore.getState().activeTab, mobile: mobile(), event });
    };
    const error = () => fault("error");
    const rejection = () => fault("reject");
    const hide = () => {
      if (document.hidden) {
        change.current = null;
        started = true;
      }
    };
    const stop = useTripStore.subscribe((s, prev) => {
      if (s.activeTab !== prev.activeTab) change.current = { section:s.activeTab, at:performance.now() };
    });
    window.addEventListener("error", error);
    window.addEventListener("unhandledrejection", rejection);
    document.addEventListener("visibilitychange", hide);
    return () => {
      stop();
      window.removeEventListener("error", error);
      window.removeEventListener("unhandledrejection", rejection);
      document.removeEventListener("visibilitychange", hide);
    };
  }, []);

  useEffect(() => {
    if (!shown || pending || document.hidden) return;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        if (document.hidden || shown !== useTripStore.getState().activeTab) return;
        const mark = change.current;
        if (started && mark?.section !== shown) return;
        const event = started ? "tab" : "ready";
        const ms = Math.round(performance.now() - (started && mark ? mark.at : 0));
        started = true;
        change.current = null;
        report({ event, ms, section: shown, mobile: mobile() });
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [pending, shown]);
}
