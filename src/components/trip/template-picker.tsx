"use client";

import { MapPin, Wallet, Calendar, Loader2, Sparkles, Check, UtensilsCrossed } from "lucide-react";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { MobileBottomSheet } from "./mobile-bottom-sheet";
import { setTripId } from "@/hooks/use-trip";
import { TRIP_TEMPLATES } from "@/lib/trip-templates";
import { useTripStore } from "@/lib/trip-store";
import { cn } from "@/lib/utils";
import { useDialogA11y } from "@/hooks/use-dialog-a11y";
import { localTodayKey } from "@/lib/lodging";
import { trackTripCreated } from "@/lib/trip-analytics";

interface TemplatePickerProps {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}

export function TemplatePicker({ open, onOpenChange }: TemplatePickerProps) {
  const panelRef = useDialogA11y<HTMLDivElement>(open, () => onOpenChange(false));
  const qc = useQueryClient();
  const [selectedTemplate, setSelectedTemplate] = useState<string | null>(null);
  const [customTitle, setCustomTitle] = useState("");
  const [startDate, setStartDate] = useState(() => localTodayKey());

  const createFromTemplate = useMutation({
    networkMode: "always",
    mutationFn: async (templateId: string) => {
      const r = await fetch("/api/trips/from-template", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          templateId,
          customTitle: customTitle.trim() || undefined,
          startDate: startDate || undefined,
        }),
      });
      if (r.status === 403) {
        const err = await r.json();
        throw new Error(err.upgrade ? "LIMIT_REACHED" : err.error);
      }
      if (!r.ok) throw new Error("create failed");
      return r.json();
    },
    onError: (error) => {
      if (error.message === "LIMIT_REACHED") {
        toast.error("Лимит поездок исчерпан", {
          description: "Перейдите на Premium для безлимитных поездок",
        });
      } else {
        toast.error("Не удалось создать поездку");
      }
    },
    onSuccess: (data) => {
      trackTripCreated("template");
      useTripStore.getState().setPendingTripId(data.id);
      setTripId(data.id);
      qc.invalidateQueries({ queryKey: ["trips"] });
      qc.invalidateQueries({ queryKey: ["trip"] });
      qc.invalidateQueries({ queryKey: ["route"] });
      toast.success(data.message || "Поездка создана! 🎉");
      onOpenChange(false);
      setSelectedTemplate(null);
      setCustomTitle("");
      useTripStore.getState().setActiveTab("itinerary");
    },
  });

  const selected = TRIP_TEMPLATES.find((t) => t.id === selectedTemplate) ?? null;

  return (
    <MobileBottomSheet
      open={open} onOpenChange={onOpenChange} panelRef={panelRef}
      title="Шаблоны поездок" titleIcon={<Sparkles className="size-5 text-primary" />}
      zIndexClass="z-[200]" maxWidthClass="sm:max-w-lg" contentClassName="pb-0"
    >
      <div className="space-y-3 pb-4">
        <p className="text-sm text-muted-foreground text-center">
          Выберите маршрут. Места, блюда и фразы появятся в поездке автоматически.
        </p>

        {/* Templates */}
        <div className="space-y-3">
          {TRIP_TEMPLATES.map((template) => {
            const isSelected = selectedTemplate === template.id;
            const placesCount = template.days.reduce((n, d) => n + d.places.length, 0);
            return (
              <button
                type="button"
                key={template.id}
                disabled={createFromTemplate.isPending}
                onClick={() => setSelectedTemplate(isSelected ? null : template.id)}
                aria-pressed={isSelected}
                className={cn(
                  "relative w-full text-left rounded-2xl border-2 overflow-hidden transition-all",
                  isSelected ? "border-primary shadow-lg" : "border-border hover:border-primary/40"
                )}
              >
                {/* Cover */}
                <div
                  className="relative h-20 flex items-center justify-center"
                  style={{
                    background: `linear-gradient(135deg, ${template.coverColor}dd, ${template.coverColor}88)`,
                  }}
                >
                  <div className="absolute inset-0 opacity-20" style={{
                    backgroundImage: "radial-gradient(circle at 30% 50%, white 0%, transparent 50%), radial-gradient(circle at 70% 50%, white 0%, transparent 50%)",
                  }} />
                  <span className="text-4xl relative z-10 drop-shadow-lg">{template.coverEmoji}</span>
                  {isSelected && (
                    <div className="absolute top-2 right-2 size-7 rounded-full bg-white grid place-items-center shadow-lg">
                      <Check className="size-4 text-green-600" />
                    </div>
                  )}
                </div>

                {/* Info */}
                <div className="p-3.5">
                  <h3 className="font-bold text-sm leading-tight mb-1">{template.title}</h3>
                  <p className="text-xs text-muted-foreground mb-2.5 line-clamp-2">{template.description}</p>

                  {/* Stats */}
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    <span className="flex items-center gap-1">
                      <Calendar className="size-3" /> {template.totalDays} дн
                    </span>
                    <span className="flex items-center gap-1">
                      <Wallet className="size-3" /> ${template.totalBudget}
                    </span>
                    <span className="flex items-center gap-1">
                      <MapPin className="size-3" /> {placesCount} мест
                    </span>
                    <span className="flex items-center gap-1">
                      <UtensilsCrossed className="size-3" /> {template.foods.length} блюд
                    </span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
      {selected && (
        <form
          className="sticky bottom-0 z-10 -mx-4 sm:-mx-5 border-t bg-card px-4 py-3 space-y-3 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-150"
          onSubmit={(event) => {
            event.preventDefault();
            if (!createFromTemplate.isPending) createFromTemplate.mutate(selected.id);
          }}
        >
          <div className="grid grid-cols-1 min-[440px]:grid-cols-[minmax(0,1fr)_auto] gap-2">
            <label className="text-xs text-muted-foreground">
              Название поездки
              <input value={customTitle} maxLength={100} onChange={(e) => setCustomTitle(e.target.value)}
                placeholder={selected.title}
                className="mt-1 w-full min-w-0 rounded-xl border border-input bg-background px-3 py-2.5 text-base text-foreground input-mobile" />
            </label>
            <label className="text-xs text-muted-foreground">
              Дата начала
              <input type="date" required value={startDate} onChange={(e) => setStartDate(e.target.value)}
                className="mt-1 w-full min-w-0 rounded-xl border border-input bg-background px-3 py-2.5 text-base text-foreground input-mobile" />
            </label>
          </div>
          <button type="submit" disabled={createFromTemplate.isPending}
            className="w-full min-h-12 rounded-xl bg-primary text-primary-foreground text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-50">
            {createFromTemplate.isPending ? (
              <>
                <Loader2 className="size-4 animate-spin" />
                Создаём поездку…
              </>
            ) : (
              <>
                <Sparkles className="size-4" />
                Создать поездку
              </>
            )}
          </button>
        </form>
      )}
    </MobileBottomSheet>
  );
}
