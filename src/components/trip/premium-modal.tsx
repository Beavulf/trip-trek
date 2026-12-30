"use client";

import { Crown, Loader2 } from "lucide-react";
import { MobileBottomSheet } from "./mobile-bottom-sheet";
import { toast } from "sonner";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth as useSession } from "@/hooks/use-auth";

export function PremiumModal({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const { data: session } = useSession();
  const userId = (session?.user as { id?: string } | undefined)?.id || "";
  const qc = useQueryClient();
  const [loading, setLoading] = useState<"trip" | "yearly" | null>(null);

  const { data: limits, isError, isPaused, refetch } = useQuery({
    queryKey: ["limits", userId],
    queryFn: async () => {
      if (!userId) return null;
      const r = await fetch("/api/limits");
      if (!r.ok) throw new Error("limits failed");
      return r.json();
    },
    enabled: !!userId && open,
  });

  const isPremium = limits?.isPremium;

  const upgrade = async (plan: "trip" | "yearly") => {
    if (loading || !limits?.selfUpgradeEnabled) return;
    if (!userId) {
      toast.error("Войдите в аккаунт для оформления Premium");
      return;
    }
    setLoading(plan);
    try {
      const r = await fetch("/api/user/upgrade", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan }),
      });
      if (!r.ok) {
        // 403 из гейта selfUpgradeEnabled (аудит 2026-09-12): показываем
        // серверную причину, а не общий «не удалось»
        const err = await r.json().catch(() => ({}));
        if (r.status === 403) void refetch();
        throw new Error(err.error || "Не удалось подключить Premium");
      }
      const data = await r.json();
      toast.success(data.message || "Premium активирован! 🎉", {
        description: "Можно создавать поездки и приглашать участников без лимитов тарифа.",
      });
      qc.invalidateQueries({ queryKey: ["limits"] });
      qc.invalidateQueries({ queryKey: ["user-profile"] });
      qc.invalidateQueries({ queryKey: ["auth-session"] });
      onOpenChange(false);
    } catch (e) {
      toast.error((e as Error).message || "Не удалось активировать Premium");
    } finally {
      setLoading(null);
    }
  };

  return (
    <MobileBottomSheet open={open} onOpenChange={onOpenChange} title="TripTrek Premium"
      titleIcon={<Crown className="size-5 text-amber-500" />} zIndexClass="z-[200]" contentClassName="space-y-4">
      {isError || isPaused ? (
        <div role="alert" className="text-center text-sm">
          <p>Не удалось загрузить условия. Проверьте подключение к интернету.</p>
          <button type="button" className="mt-3 min-h-11 rounded-xl border px-4" onClick={() => void refetch()}>Повторить</button>
        </div>
      ) : !limits ? (
        <div className="h-40 rounded-2xl bg-muted" role="status" aria-label="Загружаем условия" />
      ) : isPremium ? (
        <section>
          <h3 className="font-bold">Premium активен</h3>
          <p className="mt-2 text-sm">Количество поездок и участников не ограничено.</p>
          {limits.planExpiry && (
            <p className="mt-2 text-sm text-muted-foreground">Действует до {new Date(limits.planExpiry).toLocaleDateString("ru-RU")}</p>
          )}
        </section>
      ) : (
        <>
          <div className="space-y-2">
            <h3 className="text-base font-bold">Ваш бесплатный тариф</h3>
            <dl className="divide-y rounded-2xl bg-muted/60 px-3 text-sm">
              <div className="flex items-center justify-between gap-2 py-3">
                <dt>Свои поездки</dt>
                <dd className="shrink-0 font-semibold tabular-nums">{limits.usage.trips} из {limits.limits.maxTrips}</dd>
              </div>
              <div className="flex items-center justify-between gap-2 py-3">
                <dt>Участники одной поездки</dt>
                <dd className="shrink-0 font-semibold">до {limits.limits.maxMembers}</dd>
              </div>
            </dl>
            <p className="text-xs text-muted-foreground">Зрители могут смотреть поездку и не занимают места.</p>
          </div>
          <section className="space-y-2">
            <h3 className="font-bold">Что меняется с Premium</h3>
            <p className="text-sm">Вы сможете создавать поездки и приглашать участников без ограничений по количеству.</p>
          </section>
          {limits.selfUpgradeEnabled ? (
            <section className="space-y-3">
              <p className="text-sm text-muted-foreground">Доступна бесплатная активация. Выберите срок, чтобы сразу подключить Premium для этого аккаунта.</p>
              <div className="grid gap-2 sm:grid-cols-2">
                {(["trip", "yearly"] as const).map((plan) => (
                  <button type="button" key={plan} onClick={() => void upgrade(plan)} disabled={loading !== null}
                    className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-primary px-3 text-sm font-medium text-primary-foreground disabled:opacity-60">
                    {loading === plan && <Loader2 className="size-4 animate-spin" />}
                    {plan === "trip" ? "На 30 дней" : "На 365 дней"}
                  </button>
                ))}
              </div>
            </section>
          ) : (
            <p className="rounded-xl bg-muted p-3 text-sm">Самостоятельное подключение сейчас закрыто. Уточнить условия можно в разделе «Обратная связь».</p>
          )}
        </>
      )}
    </MobileBottomSheet>
  );
}
