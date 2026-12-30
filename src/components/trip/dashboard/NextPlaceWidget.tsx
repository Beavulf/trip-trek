"use client";

import { CheckCircle2, ChevronRight, MapPin, MapPinned, Route } from "lucide-react";
import { clockLabel } from "@/lib/day-schedule";
import { timeLabel } from "@/lib/time-of-day";
import type { NextStep } from "./dashboard-plan";

import { PlaceActions } from "./RoadActions";

interface NextPlaceProps {
  step: NextStep;
  onOpen: (day: number | null) => void;
  canEdit: boolean;
  before: boolean;
}

export function NextPlaceWidget({ step, onOpen, canEdit, before }: NextPlaceProps) {
  const hasDay = "dayNumber" in step;
  const Icon = step.kind === "next" ? MapPin : step.kind === "complete" ? CheckCircle2 : step.kind === "no-days" ? Route : MapPinned;
  const label = step.kind === "next"
    ? [before ? "Первое место" : "Следующее место", "День " + step.dayNumber, step.city, step.place.startMinute != null ? clockLabel(step.place.startMinute) : timeLabel(step.place.timeOfDay)].filter(Boolean).join(" · ")
    : "Маршрут";
  const title =
    step.kind === "next" ? step.place.name :
    step.kind === "no-days" ? (canEdit ? "Добавьте первый день" : "В маршруте пока нет дней") :
    step.kind === "empty" ? (canEdit ? "Добавьте первое место" : "В маршруте пока нет мест") :
    step.kind === "missed" ? "Остались места за прошлые дни" : "Все места посещены";
  const hint =
    step.kind === "next" ? step.place.address :
    step.kind === "no-days" ? (canEdit ? "Откройте маршрут и выберите город для первого дня." : "Здесь появится план, когда его добавят участники.") :
    step.kind === "empty" ? (canEdit ? "Выберите «Добавить место» в плане дня." : "Пока можно посмотреть план по дням.") :
    step.kind === "missed" ? "Посмотреть места без отметки за день " + step.dayNumber : "Открыть маршрут по дням";

  return (
    <section className="rounded-2xl border bg-card">
    <button
      type="button"
      onClick={() => onOpen(hasDay ? step.dayNumber : null)}
      className="group flex w-full items-center gap-3 rounded-2xl p-4 text-left transition-colors hover:bg-accent/40 sm:p-5"
    >
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
        <Icon className="size-5" aria-hidden />
      </span>
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <span className="block text-xs font-semibold text-primary">{label}</span>
        <span className="mt-1 block text-base font-semibold leading-snug">{title}</span>
        {hint && <span className="mt-1 block text-sm text-muted-foreground">{hint}</span>}
      </span>
      <ChevronRight className="size-5 shrink-0 text-muted-foreground group-hover:text-primary" aria-hidden />
    </button>
    {step.kind === "next" && <PlaceActions place={step.place} />}
    </section>
  );
}
