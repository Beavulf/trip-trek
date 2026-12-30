"use client";

import { useLayoutEffect } from "react";

// При переходе между окнами время их жизни пересекается. Только последнее
// закрытое окно должно возвращать прокрутку и точные исходные inline-стили.
let locks = 0;
let restore: (() => void) | null = null;

export function useBodyScrollLock(active: boolean) {
  useLayoutEffect(() => {
    if (!active) return;
    if (locks++ === 0) {
      const body = document.body;
      const { overflow, paddingRight } = body.style;
      const width = window.innerWidth - document.documentElement.clientWidth;
      if (width > 0) {
        body.style.paddingRight = `${parseFloat(getComputedStyle(body).paddingRight) + width}px`;
      }
      body.style.overflow = "hidden";
      restore = () => {
        body.style.overflow = overflow;
        body.style.paddingRight = paddingRight;
      };
    }

    return () => {
      if (--locks === 0) {
        restore?.();
        restore = null;
      }
    };
  }, [active]);
}
