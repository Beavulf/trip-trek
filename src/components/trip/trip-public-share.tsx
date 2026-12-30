"use client";

import { useState } from "react";
import { resolveShareAction } from "@/lib/share-action";
import { CalendarClock, Copy, Globe, RefreshCw, Share2, ExternalLink } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { usePublicShare, type PublicSharePatch } from "@/hooks/trip/use-public-share";

// Управление публичной страницей поездки (/p/<token> — журнал «только
// смотреть» для гостей). Живёт в «О поездке» и в шите «Поделиться» из
// «Маршрута»: настройка доступности поездки наружу. Данные — общий хук
// usePublicShare; управляет ссылкой только владелец (гард и в API),
// остальные участники (кроме зрителей) видят ссылку и копируют (canManage=false).

// Срок отсчитывается от момента нажатия: «ещё неделя» — удобнее, чем выбирать дату
const EXPIRY_OPTIONS: { days: number | null; label: string }[] = [
  { days: 1, label: "1 день" },
  { days: 7, label: "7 дней" },
  { days: 30, label: "30 дней" },
  { days: 90, label: "90 дней" },
  { days: null, label: "Бессрочно" },
];

const fmtDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("ru-RU", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }) : "";

export function PublicShareSettings({ tripId, canManage = true, tripTitle }: { tripId: string; canManage?: boolean; tripTitle?: string }) {
  const { state, url, update, updating, isError, refetch } = usePublicShare(tripId);
  const [confirm, setConfirm] = useState(false);
  const [copiedManually, setCopiedManually] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Ссылка скопирована");
    } catch {
      setCopiedManually(true);
    }
  };
  const share = async () => {
    if (resolveShareAction(navigator) === "clipboard") return copy();
    try {
      await navigator.share({ title: tripTitle || "TripTrek", url });
    } catch (e) {
      if ((e as DOMException)?.name !== "AbortError") await copy();
    }
  };
  const change = (patch: PublicSharePatch, success: string) => {
    if (!canManage || updating) return;
    update(patch, {
      onSuccess: (next) => {
        setConfirm(false);
        setCopiedManually(false);
        if (next.enabled && next.expired) toast.info("Чтобы открыть страницу, продлите срок ссылки");
        else toast.success(success);
      },
      onError: () => toast.error("Не удалось обновить настройки ссылки"),
    });
  };

  if (isError) return (
    <div role="status" className="flex items-center justify-between gap-2 rounded-2xl border p-3 text-sm">
      Не удалось проверить доступ к странице
      <button type="button" className="min-h-11 font-medium text-primary" onClick={() => void refetch()}>Повторить</button>
    </div>
  );
  if (!state) return <div className="min-h-28 rounded-2xl bg-muted/50" aria-label="Проверяем доступ к странице" role="status" />;
  const active = !!url;
  const status = !state.enabled ? "Закрыта" : state.expired ? "Срок ссылки истёк" : state.expiresAt ? `Открыта до ${fmtDate(state.expiresAt)}` : "Открыта бессрочно";
  return (
    <section className="space-y-3 rounded-2xl border border-border p-3">
      <div className="flex items-start gap-2.5">
        <Globe className="mt-1 size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold">Публичная страница</h3>
          <div className={cn("text-xs", active ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground")}>{status}</div>
        </div>
        {canManage && state.enabled && (
          <button type="button" aria-label="Выключить публичную страницу" disabled={updating} onClick={() => change({ enabled: false }, "Доступ по ссылке закрыт")}
            className="min-h-11 shrink-0 rounded-xl px-2 text-xs font-medium text-destructive hover:bg-destructive/10">Закрыть доступ</button>
        )}
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">
        Любой, у кого есть ссылка, увидит маршрут, даты, карту и открытые фото. Проверьте адреса и личные данные в описаниях, подписях и на самих снимках. Чат, бюджет и дневник останутся в поездке.
      </p>
      {active && (
        <>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-primary px-3 text-sm font-medium text-primary-foreground" onClick={tripTitle !== undefined ? share : copy}>
              {tripTitle !== undefined ? <><Share2 className="size-4" /> Поделиться…</> : <><Copy className="size-4" /> Скопировать ссылку</>}
            </button>
            {tripTitle !== undefined && <button className="grid size-11 place-items-center rounded-xl border hover:bg-muted" aria-label="Скопировать публичную ссылку" type="button" onClick={copy}><Copy className="size-4" /></button>}
            <a href={url} target="_blank" rel="noopener noreferrer" className="grid size-11 place-items-center rounded-xl border hover:bg-muted" aria-label="Открыть страницу глазами гостя" title="Открыть страницу глазами гостя">
              <ExternalLink className="size-4" />
            </a>
          </div>
          {copiedManually && (
            <label className="block text-xs text-muted-foreground">
              Скопируйте ссылку вручную
              <input readOnly className="mt-1 min-h-11 w-full rounded-lg border px-2" value={url} onFocus={(e) => e.currentTarget.select()} />
            </label>
          )}
        </>
      )}
      {!canManage ? (
        <p className="text-xs text-muted-foreground">{active ? "Доступом управляет владелец поездки." : "Попросите владельца открыть доступ к странице."}</p>
      ) : (
        <fieldset disabled={updating} className="space-y-3 disabled:opacity-70">
          {state.enabled ? (
            <div className="space-y-2 border-t pt-3">
              <div className="flex items-center gap-1.5 text-sm font-medium"><CalendarClock className="size-4" /> Срок действия ссылки</div>
              <p className="text-xs text-muted-foreground">{state.expired ? "Продлите срок, чтобы прежняя ссылка снова работала." : "Новый срок отсчитывается с момента выбора."}</p>
              <div className="flex flex-wrap gap-1.5">
                {EXPIRY_OPTIONS.map((o) => (
                  <button type="button" key={String(o.days)} onClick={() => change({ expiresInDays: o.days }, "Срок ссылки обновлён")}
                    className="min-h-10 rounded-full border bg-card px-3 text-xs font-medium transition-colors hover:bg-accent">{o.label}</button>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-1">
              <button type="button" className="min-h-11 w-full rounded-xl bg-primary px-3 text-sm font-medium text-primary-foreground"
                onClick={() => change({ enabled: true, expiresInDays: 7 }, "Ссылка действует 7 дней")}>
                Включить публичную страницу
              </button>
              <p className="text-xs leading-relaxed text-muted-foreground">Новая ссылка действует 7 дней. Срок можно изменить. После закрытия старый адрес больше не откроется.</p>
            </div>
          )}
          {([
            ["lodging", "Места проживания", "Места из категории «Отель» и точки, связанные с жильём. Данные бронирования не передаются."],
            ["photoGps", "Координаты съёмки", "Гости увидят точное место съёмки, если оно сохранено. Так можно раскрыть адрес жилья."],
          ] as const).map(([field, title, hint]) => (
            <button type="button" key={field} role="switch" aria-label={title} aria-checked={state[field]}
              onClick={() => change({ [field]: !state[field] }, state[field] ? "Скрыто от гостей" : "Разрешено для гостевой ссылки")}
              className="flex min-h-11 w-full items-center justify-between gap-3 rounded-xl bg-muted/60 p-3 text-left">
              <span className="text-sm font-medium">{title}
                <span className="mt-0.5 block text-xs font-normal text-muted-foreground">{hint}</span>
              </span>
              <span className={cn("flex h-6 w-11 shrink-0 items-center rounded-full p-1 transition-colors", state[field] ? "bg-primary" : "bg-muted-foreground/50")}>
                <span className={cn("size-4 rounded-full bg-white transition-transform", state[field] && "translate-x-5")} />
              </span>
            </button>
          ))}
          <button type="button" role="switch" aria-checked={state.allowDownload} onClick={() => change({ allowDownload: !state.allowDownload }, state.allowDownload ? "Кнопки скачивания скрыты" : "Скачивание включено")}
            className="flex min-h-11 w-full items-center justify-between gap-3 rounded-xl bg-muted/60 p-3 text-left">
            <span className="text-sm font-medium">Скачивание фото и ZIP
              <span className="mt-0.5 block text-xs font-normal text-muted-foreground">Гость всё равно сможет сохранить фото с экрана.</span>
            </span>
            <span className={cn("flex h-6 w-11 shrink-0 items-center rounded-full p-1 transition-colors", state.allowDownload ? "bg-primary" : "bg-muted-foreground/50")}>
              <span className={cn("size-4 rounded-full bg-white transition-transform", state.allowDownload && "translate-x-5")} />
            </span>
          </button>
          {state.token && (confirm ? (
            <div className="space-y-2 text-xs">
              <p>Прежняя ссылка перестанет работать для всех. Понадобится отправить новый адрес.</p>
              <div className="flex items-center gap-2">
                <button type="button" className="min-h-11 flex-1 rounded-xl bg-primary px-3 text-primary-foreground" onClick={() => change({ enabled: true, rotate: true }, "Старая ссылка закрыта")}>Создать новую ссылку</button>
                <button type="button" onClick={() => setConfirm(false)} className="min-h-11 px-2">Отмена</button>
              </div>
            </div>
          ) : (
            <button type="button" onClick={() => setConfirm(true)} className="inline-flex min-h-11 items-center gap-2 text-xs font-medium text-muted-foreground hover:text-foreground">
              <RefreshCw className="size-3.5" /> {state.enabled ? "Сменить ссылку" : "Открыть по новой ссылке"}
            </button>
          ))}
        </fieldset>
      )}
    </section>
  );
}
