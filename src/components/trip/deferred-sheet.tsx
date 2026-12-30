"use client";

import { type ComponentType, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { MobileBottomSheet } from "./mobile-bottom-sheet";

type SheetProps = { open: boolean; onOpenChange: (open: boolean) => void };

// Храним только загруженный компонент, без содержимого форм. После первого
// показа панель сама управляет выходом и черновиками. Недоступный чанк
// не должен оставлять путешественника без всей страницы.
export function deferredSheet<P extends SheetProps>(key: string, load: () => Promise<ComponentType<P>>) {
  return function DeferredSheet(props: P) {
    const { data: View, isError, refetch } = useQuery({
      queryKey: ["sheet-code", key],
      queryFn: load,
      enabled: props.open,
      staleTime: Infinity,
      gcTime: Infinity,
      networkMode: "always",
      retry: false,
    });
    const { open, onOpenChange } = props;
    useEffect(() => {
      if (!open || View || isError) return;
      const cancel = (event: KeyboardEvent) => {
        if (event.key === "Escape") onOpenChange(false);
      };
      window.addEventListener("keydown", cancel);
      return () => window.removeEventListener("keydown", cancel);
    }, [open, onOpenChange, View, isError]);
    if (View) return <View {...props} />;
    if (!props.open) return null;
    if (!isError) return <div className="tab-progress" role="status" aria-label="Открываем окно" />;
    return (
      <MobileBottomSheet open onOpenChange={props.onOpenChange} title="Не удалось открыть окно">
        <p className="mb-3 text-sm text-muted-foreground">Проверьте подключение к интернету и попробуйте ещё раз.</p>
        <button type="button" className="min-h-11 rounded-xl bg-primary px-4 font-medium text-primary-foreground" onClick={() => void refetch()}>
          Повторить
        </button>
      </MobileBottomSheet>
    );
  };
}
