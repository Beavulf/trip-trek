"use client";

import { Camera, ChevronRight, Coffee, MapPin, Rss, Users, Wallet } from "lucide-react";
import type { OverviewPeriod } from "./dashboard-plan";
import type { TripSummary } from "@/lib/types";
import { cn } from "@/lib/utils";
import { currencySymbol } from "@/lib/currencies";
import { useTripStore } from "@/lib/trip-store";
import { budgetMeter, moneyExact, moneyWhole } from "@/lib/budget";

interface DashboardStatsProps {
  trip: TripSummary;
  period: OverviewPeriod;
  onOpenRoute: () => void;
}

export function DashboardStats({ trip, period, onOpenRoute }: DashboardStatsProps) {
  const { phase, paceDays: daysRemaining } = period;
  const setActiveTab = useTripStore((s) => s.setActiveTab);
  const openBudget = useTripStore((s) => s.openBudget);
  const setRestView = useTripStore((s) => s.setRestView);
  const sym = currencySymbol(trip.settings.currency);
  const budget = trip.settings.totalBudget;
  const meter = budgetMeter(trip.totalSpent, budget);
  const hasBudget = meter.state !== "none";
  const showPace = daysRemaining > 0 && meter.remaining > 0;
  const overspent = meter.state === "over";

  return (
    <section aria-label="Сводка поездки" className="divide-y rounded-2xl border bg-card">
      <button
        type="button"
        onClick={() => openBudget("summary")}
        className="group w-full rounded-t-2xl p-4 text-left tabular-nums transition-colors hover:bg-muted/40 sm:p-5"
      >
        <span className="flex items-center gap-2 text-sm font-medium">
          <Wallet className="size-4 text-primary" aria-hidden /> Бюджет
          <ChevronRight className="ml-auto size-4 text-muted-foreground group-hover:text-primary" aria-hidden />
        </span>
        <span className="my-3 flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <span className="sr-only">Потрачено</span>
          <span className="text-[1.75rem] font-bold leading-tight tracking-tight">{moneyWhole(sym, trip.totalSpent)}</span>
          {hasBudget && <span className="text-sm text-muted-foreground">из {moneyWhole(sym, budget)}</span>}
        </span>
        {hasBudget ? (
          <>
            <span className="block h-1.5 overflow-hidden rounded-full bg-muted">
              <span className={cn("block h-full rounded-full motion-safe:transition-[width]", overspent ? "bg-destructive" : "bg-primary")}
                style={{ width: Math.min(100, meter.percent) + "%" }} />
            </span>
            <span className="mt-2 flex flex-wrap justify-between gap-1 text-xs text-muted-foreground">
              <span className={cn(overspent && "font-medium text-destructive")}>
                {overspent ? "Перерасход " + moneyExact(sym, meter.overBy) : "Осталось " + moneyWhole(sym, meter.remaining)}
              </span>
              {showPace && <span>≈ {moneyWhole(sym, meter.remaining / daysRemaining)} в день</span>}
            </span>
          </>
        ) : (
          <span className="block text-xs text-muted-foreground">Лимит расходов не задан</span>
        )}
      </button>

      <div className="grid grid-cols-3 divide-x py-3">
        <button type="button" className="flex flex-col items-center gap-1 px-1 text-sm hover:text-primary" onClick={onOpenRoute}>
          <MapPin className="size-[18px] text-primary" aria-hidden />
          <span className="font-semibold tabular-nums">{trip.totalPlaces ? `${trip.visitedPlaces}/${trip.totalPlaces}` : "Маршрут"}</span>
          <span className="text-xs text-muted-foreground">{trip.totalPlaces ? "Посещено" : "Нет мест"}</span>
        </button>
        <button type="button" className="flex flex-col items-center gap-1 px-1 text-sm hover:text-primary" onClick={() => setActiveTab("gallery")}>
          <Camera className="size-[18px] text-primary" aria-hidden />
          <span className="font-semibold tabular-nums">{trip.totalPhotos}</span>
          <span className="text-xs text-muted-foreground">Фото</span>
        </button>
        {phase === "during" ? (
          <button type="button" className="flex flex-col items-center gap-1 px-1 text-sm hover:text-primary"
            onClick={() => { setRestView("nearby"); setActiveTab("rest"); }}>
            <Coffee className="size-[18px] text-primary" aria-hidden />
            <span className="font-semibold">Рядом</span>
            <span className="text-xs text-muted-foreground">Кафе и бары</span>
          </button>
        ) : phase === "before" ? (
          <button type="button" className="flex flex-col items-center gap-1 px-1 text-sm hover:text-primary"
            onClick={() => setActiveTab("board")}>
            <Users className="size-[18px] text-primary" aria-hidden />
            <span className="font-semibold tabular-nums">{trip.participants.length}</span>
            <span className="text-xs text-muted-foreground">Общий чат</span>
          </button>
        ) : (
          <button type="button" className="flex flex-col items-center gap-1 px-1 text-sm hover:text-primary"
            onClick={() => setActiveTab("timeline")}>
            <Rss className="size-[18px] text-primary" aria-hidden />
            <span className="font-semibold">Лента</span>
            <span className="text-xs text-muted-foreground">По дням</span>
          </button>
        )}
      </div>
    </section>
  );
}
