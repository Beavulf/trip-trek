"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** После возврата в открытую вкладку проверяем доступ, не скачивая весь журнал повторно. */
export function usePublicAccess(token: string, initial: { privacyKey?: number; expiresAt?: string | null; allowDownload: boolean; photosTotal: number }) {
  const [unavailable, setUnavailable] = useState<"closed" | "changed" | null>(null);
  const [expiresAt, setExpiresAt] = useState(initial.expiresAt);
  const [allowDownload, setDownload] = useState(initial.allowDownload);
  const inFlight = useRef<Promise<boolean> | null>(null);
  const check = useCallback(() => {
    if (inFlight.current) return inFlight.current;
    const request = fetch(`/p/${token}/photos`, { method: "HEAD", cache: "no-store" })
      .then((r) => {
        if (r.status === 404) setUnavailable("closed");
        if (!r.ok) return false;
        const privacy = r.headers.get("X-Share-Privacy");
        if ((privacy !== null && initial.privacyKey !== undefined && Number(privacy) !== initial.privacyKey) ||
            (r.headers.has("X-Photos-Count") && Number(r.headers.get("X-Photos-Count")) < initial.photosTotal)) {
          setUnavailable("changed");
          return false;
        }
        setExpiresAt(r.headers.get("X-Share-Expires") || null);
        const enabled = r.headers.get("X-Photos-Download") === "true";
        setDownload(enabled);
        return enabled;
      })
      .catch(() => false)
      .finally(() => { inFlight.current = null; });
    inFlight.current = request;
    return request;
  }, [token, initial.photosTotal, initial.privacyKey]);

  useEffect(() => {
    if (unavailable) return;
    const onReturn = () => { if (!document.hidden) void check(); };
    const timer = setInterval(onReturn, 60_000);
    window.addEventListener("focus", onReturn);
    window.addEventListener("online", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", onReturn);
      window.removeEventListener("online", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, [check, unavailable]);

  useEffect(() => {
    if (!expiresAt || unavailable) return;
    const left = Date.parse(expiresAt) - Date.now();
    if (left > 2_147_483_647) return; // Перепроверяем не реже раза в минуту при активной вкладке.
    const timer = setTimeout(() => setUnavailable("closed"), Math.max(0, left));
    return () => clearTimeout(timer);
  }, [expiresAt, unavailable]);

  return { check, unavailable, setUnavailable, allowDownload };
}
