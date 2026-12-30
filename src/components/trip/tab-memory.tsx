"use client";

import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from "react";
import { useTripStore, type TripTab } from "@/lib/trip-store";

interface Visit {
  values: Map<string, unknown>;
  top: number;
}

export type Visits = Map<TripTab, Visit>;
const TabContext = createContext<Visit | null>(null);

// Один экземпляр на показ раздела. В памяти только поля интерфейса, без копий
// запроса и дерева компонентов. Смена поездки или аккаунта размонтирует TripContent.
export function TabVisit({ tab, visits, children }: { tab: TripTab; visits: Visits; children: ReactNode }) {
  const [visit] = useState<Visit>(() => {
    const saved = useTripStore.getState().resumeTab && visits.get(tab);
    return saved || { values: new Map(), top: 0 };
  });

  useLayoutEffect(() => {
    visits.set(tab, visit);
    // Восстанавливаем до покраски. При укоротившемся списке браузер ограничит
    // смещение сам, без запоздалого прыжка после взаимодействия с новым экраном.
    window.scrollTo({ top: visit.top, behavior: "instant" });
    return useTripStore.subscribe((next, prev) => {
      // После замены высокого списка на короткий браузер уже мог сбросить scrollY.
      if (prev.activeTab === tab && next.activeTab !== tab) visit.top = Math.max(0, window.scrollY);
    });
  }, [tab, visit, visits]);

  return <TabContext.Provider value={visit}>{children}</TabContext.Provider>;
}

export function useTabState<T>(key: string, initial: T | (() => T)) {
  const visit = useContext(TabContext);
  const [value, setValue] = useState<T>(() => {
    if (visit?.values.has(key)) return visit.values.get(key) as T;
    return typeof initial === "function" ? (initial as () => T)() : initial;
  });
  useLayoutEffect(() => { visit?.values.set(key, value); }, [visit, key, value]);
  return [value, setValue] as const;
}
