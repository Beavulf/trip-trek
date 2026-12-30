"use client";

import { useEffect, useRef, useState } from "react";
import { saveTravelPack } from "@/lib/travel-pack";
import type { DayWalk } from "@/lib/offline-walk";

type Status = { busy?: boolean; error?: string; success?: string };

// Оба места сохранения используют одну процедуру и одни ограничения.
// При уходе со страницы закрываем запросы, чтобы они не вернули удалённую копию.
export function useSaveTravelPack(tripId: string, userId: string, canEdit: boolean) {
  const [status, set] = useState<Status>({});
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => {
    active.current?.abort();
    active.current = null;
  }, [tripId, userId]);

  async function save(walk?: DayWalk | null) {
    if (active.current) return false;
    const controller = active.current = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20_000);
    set({ busy: true });
    try {
      const result = await saveTravelPack(tripId, userId, controller.signal, canEdit, walk);
      if (active.current !== controller) return false;
      set({ success: result ? result.image
        ? "Путь и схема улиц доступны без сети в разделе «В дорогу»."
        : "Путь сохранён в разделе «В дорогу». Схема улиц недоступна."
        : "Копия сохранена на устройстве." });
      return true;
    } catch (e) {
      if (active.current !== controller) return false;
      const message = e instanceof Error ? e.message : "";
      set({ error: /^(Проверьте|План дня|Копия изменилась|Путь слишком длинный|Недостаточно места|Поездка недоступна)/.test(message)
        ? message : "Не удалось сохранить данные. Проверьте связь и попробуйте ещё раз." });
      return false;
    } finally {
      clearTimeout(timeout);
      if (active.current === controller) active.current = null;
    }
  }

  return { ...status, save };
}
