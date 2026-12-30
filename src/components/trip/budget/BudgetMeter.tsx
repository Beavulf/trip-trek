"use client";

import { cn } from "@/lib/utils";
import type { BudgetMeterData } from "@/lib/budget/overview";

interface BudgetMeterProps {
  meter: Pick<BudgetMeterData, "state" | "fillPct" | "limitPct">;
  /** Высота и цвет дорожки */
  className?: string;
  /** Заливка в пределах лимита */
  fillClassName?: string;
  /** Цвет заливки из данных (цвет категории) */
  fillColor?: string;
  /** Отрезок за лимитом */
  overClassName?: string;
}

/**
 * Шкала «потрачено против лимита» — общая у шапки, категорий и участников.
 * При перерасходе за зазором-лимитом идёт отдельный отрезок: сразу видно, насколько вышли за рамки.
 */
export function BudgetMeter({ meter, className, fillClassName, fillColor, overClassName }: BudgetMeterProps) {
  const over = meter.state === "over";

  return (
    <div className={cn("relative overflow-hidden rounded-full", className)} aria-hidden="true">
      <div
        className={cn("absolute inset-y-0 left-0 rounded-l-full motion-safe:transition-[width] motion-safe:duration-200", fillClassName)}
        style={{ width: `${over ? meter.limitPct : meter.fillPct}%`, background: fillColor }}
      />
      {over && (
        <div
          className={cn("absolute inset-y-0 right-0 rounded-r-full motion-safe:transition-[left] motion-safe:duration-200", overClassName)}
          style={{ left: `calc(${meter.limitPct}% + 3px)` }}
        />
      )}
    </div>
  );
}
