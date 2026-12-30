"use client";

// «Первые шаги» на Обзоре: обучение делом. Пункты отмечаются сами по данным поездки
// (место, друг, трата, фото) и каждый ведёт кнопкой прямо к действию. Зрителю не показывается.

import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Check, ChevronDown } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { useOnboarding } from "@/hooks/use-onboarding";
import { useTourActions } from "@/hooks/use-tour-actions";
import { buildChecklist, checklistProgress, checklistVisible } from "@/lib/onboarding-checklist";
import type { TourRole } from "@/lib/onboarding-content";
import { useTourStore } from "@/lib/tour-store";
import type { TripSummary } from "@/lib/types";
import { cn } from "@/lib/utils";

export function FirstSteps({ trip, canInvite }: { trip: TripSummary; canInvite: boolean }) {
  const { data: session } = useAuth();
  const { state, commit, status } = useOnboarding();
  const run = useTourActions();
  const setCenterOpen = useTourStore((s) => s.setCenterOpen);
  const userId = session?.user?.id ?? "";

  const myRole = trip.participants.find((p) => p.id === userId)?.role;
  const role: TourRole | null = !myRole ? null : myRole === "owner" ? "owner" : myRole === "viewer" ? "viewer" : "member";
  const visible = status === "authenticated" && checklistVisible(role, state.checklistHidden);

  // Ключ ИИ — из профиля (в нём только маска, сам ключ наружу не отдаётся)
  const { data: profile } = useQuery<{ aiKeyTail?: string | null }>({
    queryKey: ["user-profile", userId],
    queryFn: async () => {
      const r = await fetch("/api/user");
      if (!r.ok) throw new Error("fetch profile");
      return r.json();
    },
    enabled: visible && !!userId,
    staleTime: 60_000,
  });

  if (!visible) return null;

  const items = buildChecklist({
    role,
    totalPlaces: trip.totalPlaces,
    participants: trip.participants.length,
    totalSpent: trip.totalSpent,
    totalPhotos: trip.totalPhotos,
    canInvite,
    hasAiKey: profile ? !!profile.aiKeyTail : null,
  });
  const { done, total, complete } = checklistProgress(items);

  return (
    <details className="group rounded-2xl border bg-card px-4">
      <summary className="flex min-h-16 cursor-pointer list-none items-center gap-3 py-3 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1 text-sm font-semibold">
          {complete ? "Основы освоены" : "Первые шаги"}
          <span className="mt-1.5 block h-1 overflow-hidden rounded-full bg-muted">
            <span className="block h-full rounded-full bg-primary motion-safe:transition-[width]" style={{ width: (done / total) * 100 + "%" }} />
          </span>
        </span>
        <span className="text-xs tabular-nums text-muted-foreground">{done} из {total}</span>
        <ChevronDown className="size-4 text-muted-foreground motion-safe:transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <p className="text-xs leading-relaxed text-muted-foreground">
        {complete ? "Все основные действия выполнены." : "Выберите действие. Мы отметим его, когда вы закончите."}
      </p>
      <ul className="my-2 space-y-0.5">
        {items.map((item) => {
          const content = (
            <>
              <span className={cn("grid size-5 shrink-0 place-items-center rounded-full border",
                item.done ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400" : "border-muted-foreground/30")}>
                {item.done && <><Check className="size-3.5" strokeWidth={3} /><span className="sr-only">Готово</span></>}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">{item.title}{item.optional && <span className="ml-1 text-xs text-muted-foreground">по желанию</span>}</span>
                {!item.done && <span className="block text-xs leading-relaxed text-muted-foreground">{item.hint}</span>}
              </span>
            </>
          );
          const action = item.action;
          return (
            <li key={item.id}>
              {!item.done && action ? (
                <button type="button" onClick={() => run(action)} className="flex min-h-11 w-full items-center gap-3 rounded-lg py-2 text-left hover:bg-accent">
                  {content}
                  <ArrowRight className="size-4 shrink-0 text-primary" aria-hidden />
                </button>
              ) : (
                <span className="flex items-center gap-3 py-1.5 text-muted-foreground">{content}</span>
              )}
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap items-center justify-between border-t py-1 text-xs font-medium">
        <button type="button" onClick={() => setCenterOpen(true)} className="min-h-11 px-1 text-primary hover:underline">Все обучения</button>
        <button type="button" onClick={() => void commit({ checklistHidden: true })} className="min-h-11 px-1 text-muted-foreground hover:text-foreground">
          {complete ? "Готово" : "Скрыть список"}
        </button>
      </div>
    </details>
  );
}
