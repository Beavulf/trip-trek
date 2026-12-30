"use client";

import { useState, useMemo, useEffect } from "react";
import { launchFetch } from "@/lib/launch-fetch";
import { offlineGeneration, syncTicketTrips } from "@/lib/offline-copy";
import { closeThenNavigate } from "@/lib/back-stack";
import { useDialogA11y } from "@/hooks/use-dialog-a11y";
import { MobileBottomSheet } from "./mobile-bottom-sheet";
import { validTripBudget } from "@/lib/budget/money";
import { keyToStoredDate, localTodayKey } from "@/lib/lodging";
import {
  Plus,
  ChevronRight,
  ChevronDown,
  Loader2,
  Globe,
  Users,
  Calendar,
  ArrowRight,
  Crown,
  Sparkles,
  Ticket,
  Search,
  Minus,
} from "lucide-react";
import { queryOptions, useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useAuth as useSession } from "@/hooks/use-auth";
import { toast } from "sonner";
import { setTripId, useCurrentTripId, useTrip } from "@/hooks/use-trip";
import { useRouter } from "next/navigation";
import { deferredSheet } from "./deferred-sheet";
import { cn } from "@/lib/utils";
import { useHeaderDay } from "@/hooks/trip/use-header-day";
import { useTripStore } from "@/lib/trip-store";
import { MAX_INITIAL_DAYS, calculateCurrentDayNumber, formatTripDate, tripDaysElapsed, tripRangeKeys } from "@/lib/trip-days";
import { trackTripCreated } from "@/lib/trip-analytics";

const PremiumModal = deferredSheet("premium", () => import("./premium-modal").then(m => m.PremiumModal));
const TemplatePicker = deferredSheet("template", () => import("./template-picker").then(m => m.TemplatePicker));

/** Фаза поездки по датам: ещё не началась / идёт / закончилась */
function tripPhase(startDate: string | Date, totalDays: number): "upcoming" | "active" | "done" {
  const diff = tripDaysElapsed(startDate); // 0 = первый день
  if (diff < 0) return "upcoming";
  if (diff >= totalDays) return "done";
  return "active";
}

/** Номер текущего дня поездки (1-based), зажат в 1..totalDays; 0 если ещё не началась */
function tripDayNo(startDate: string | Date, totalDays: number): number {
  return calculateCurrentDayNumber(startDate, totalDays);
}

const PHASE_STYLE = {
  upcoming: { label: "Скоро", color: "#0ea5e9" },
  active: { label: "В пути", color: "#10b981" },
  done: { label: "Завершена", color: "#94a3b8" },
} as const;

/** Повернутый штамп статуса — как печат ы в паспорте путешественника */
function StatusStamp({ phase }: { phase: keyof typeof PHASE_STYLE }) {
  const { label, color } = PHASE_STYLE[phase];
  return (
    <span
      className="shrink-0 -rotate-6 rounded-[4px] border-2 px-1.5 py-0.5 text-[8px] font-black uppercase tracking-[0.14em] leading-tight select-none"
      style={{ color, borderColor: color, background: `${color}12` }}
      aria-label={label}
    >
      {label}
    </span>
  );
}

function fmtDate(iso: string) {
  return formatTripDate(iso).replace(".", "");
}

function dateRangeLabel(startDate: string, totalDays: number) {
  const { lastKey } = tripRangeKeys({ startDate, totalDays });
  const year = Number(lastKey.slice(0, 4));
  return `${fmtDate(startDate)} – ${fmtDate(lastKey)}${year !== new Date().getFullYear() ? ` ${year}` : ""}`;
}

export function tripListOptions(userId?: string) {
  return queryOptions({
    queryKey: ["trips", userId],
    queryFn: async () => {
      const started = offlineGeneration();
      const r = await launchFetch("/api/trips");
      if (!r.ok) throw new Error("Не удалось загрузить поездки");
      const trips: TripCard[] = await r.json();
      if (userId && started === offlineGeneration()) syncTicketTrips(userId, trips);
      return trips;
    },
    enabled: !!userId,
  });
}

export function useTripList(userId?: string) {
  return useQuery(tripListOptions(userId));
}

export function TripListError({ retry }: { retry: () => void }) {
  return (
    <div role="alert" className="space-y-2 py-8 text-center">
      <p className="font-semibold">Не удалось загрузить поездки</p>
      <p className="text-sm text-muted-foreground">Проверьте соединение и попробуйте ещё раз.</p>
      <button type="button" onClick={retry} className="min-h-11 rounded-xl bg-primary px-4 text-sm font-medium text-primary-foreground">Повторить</button>
    </div>
  );
}

export function TripSwitcher({ list }: { list: ReturnType<typeof useTripList> }) {
  const open = useTripStore((s) => s.tripSwitcherOpen);
  const setOpen = useTripStore((s) => s.setTripSwitcherOpen);
  const [view, setView] = useState<"list" | "create">("list");
  const [filter, setFilter] = useState("");
  const [templateOpen, setTemplateOpen] = useState(false);
  const [premiumOpen, setPremiumOpen] = useState(false);
  const { data: session, status } = useSession();
  const router = useRouter();
  const qc = useQueryClient();
  const { data: currentTripData } = useTrip();
  const close = () => {
    setOpen(false);
    setView("list");
    setFilter("");
  };
  const closeThen = (action: () => void) => closeThenNavigate(open, close, action);

  const panelRef = useDialogA11y(open && !premiumOpen, close);

  const userId = (session?.user as { id?: string } | undefined)?.id;
  const isPremium = !!session?.user?.isPremium;
  const { data: trips, isLoading } = list;
  const firstTrip = trips?.length === 0;

  const currentTripId = useCurrentTripId();
  const currentTrip = trips?.find((t) => t.id === currentTripId) ?? (!currentTripId ? trips?.[0] : undefined);
  const pendingTripId = useTripStore((s) => s.pendingTripId);
  const setPendingTripId = useTripStore((s) => s.setPendingTripId);

  // Фильтр по названию/направлению (в JS — чтобы кириллица не зависела от регистра)
  const visibleTrips = useMemo(() => {
    if (!trips) return [];
    const q = filter.trim().toLowerCase();
    const byQuery = q
      ? trips.filter(
          (t) =>
            t.title.toLowerCase().includes(q) ||
            (t.destination || "").toLowerCase().includes(q),
        )
      : trips;
    const order = { active: 0, upcoming: 1, done: 2 } as const;
    return [...byQuery].sort((a, b) => {
      const ca = a.id === currentTripId;
      const cb = b.id === currentTripId;
      if (ca !== cb) return ca ? -1 : 1;
      const pa = order[tripPhase(a.startDate, a.totalDays)];
      const pb = order[tripPhase(b.startDate, b.totalDays)];
      if (pa !== pb) return pa - pb;
      return new Date(b.startDate).getTime() - new Date(a.startDate).getTime();
    });
  }, [trips, filter, currentTripId]);

  // Пустой или устаревший tripId → первая доступная; если поездок нет — очистить id
  useEffect(() => {
    if (!trips) return;
    // созданную поездку ждём в списке, чтобы эффект не сбросил выбор на первую попавшуюся
    if (pendingTripId) {
      if (trips.some((t) => t.id === pendingTripId)) setPendingTripId(null);
      return;
    }
    if (trips.length === 0) {
      if (currentTripId) {
        setTripId("");
        qc.invalidateQueries({ queryKey: ["trip"] });
      }
      return;
    }
    const known = trips.some((t) => t.id === currentTripId);
    if (currentTripId && known) return;
    setTripId(trips[0].id);
    qc.invalidateQueries({ queryKey: ["trip"] });
    qc.invalidateQueries({ queryKey: ["route"] });
    qc.invalidateQueries({ queryKey: ["expenses"] });
    qc.invalidateQueries({ queryKey: ["budget-plan"] });
    qc.invalidateQueries({ queryKey: ["photos"] });
  }, [currentTripId, trips, qc, pendingTripId, setPendingTripId]);

  // Создать поездку — через /api/limits с проверкой
  const createTrip = useMutation({
    networkMode: "always",
    mutationFn: async (data: CreateTripData) => {
      const r = await fetch("/api/limits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      if (r.status === 403) {
        const err = await r.json();
        throw new Error(err.upgrade ? "LIMIT_REACHED" : "create failed");
      }
      if (!r.ok) throw new Error("create failed");
      return r.json();
    },
    onError: (error) => {
      if (error.message === "LIMIT_REACHED") {
        setPremiumOpen(true);
      } else {
        toast.error("Не удалось создать поездку. Проверьте подключение и повторите попытку.");
      }
    },
    onSuccess: (data) => {
      trackTripCreated("blank");
      closeThen(() => {
        clearDayParam();
        setPendingTripId(data.id);
        setTripId(data.id);
        void qc.invalidateQueries({ queryKey: ["trips"] });
        useTripStore.getState().setActiveTab("itinerary");
        toast.success("Поездка создана!");
      });
    },
  });

  function clearDayParam() {
    // ?day относится к старой поездке и при загрузке новой подменял выбор в сторе.
    const url = new URL(window.location.href);
    if (!url.searchParams.has("day")) return;
    url.searchParams.delete("day");
    window.history.replaceState(window.history.state, "", url);
  }

  // Переключить поездку
  const switchTrip = (tripId: string) => {
    if (tripId === currentTripId) {
      setOpen(false);
      return;
    }
    clearDayParam();
    setTripId(tripId);
    qc.invalidateQueries({ queryKey: ["trip"] });
    qc.invalidateQueries({ queryKey: ["route"] });
    qc.invalidateQueries({ queryKey: ["expenses"] });
    qc.invalidateQueries({ queryKey: ["photos"] });
    qc.invalidateQueries({ queryKey: ["journal"] });
    qc.invalidateQueries({ queryKey: ["board"] });
    qc.invalidateQueries({ queryKey: ["checklist"] });
    qc.invalidateQueries({ queryKey: ["info"] });
    qc.invalidateQueries({ queryKey: ["phrases"] });
    qc.invalidateQueries({ queryKey: ["foods"] });
    qc.invalidateQueries({ queryKey: ["budget-plan"] });
    toast.success("Поездка переключена 🌏");
  };

  // В dev режиме показываем switcher даже без сессии
  // В prod — только если авторизован
  if (!userId && status !== "loading" && process.env.NODE_ENV === "production") return null;

  return (
    <>
      {/* Чип текущей поездки в шапке */}
      <HeaderTripChip onOpen={() => { setView("list"); setOpen(true); }} trip={currentTrip} tripData={currentTripData} />

      <MobileBottomSheet
        open={open}
        onOpenChange={(value) => { if (!value) close(); }}
        title={view === "create" ? "Новая поездка" : "Мои поездки"}
        titleIcon={<Globe className="size-4 text-primary" />}
        role="dialog"
        ariaLabel={view === "create" ? "Новая поездка" : "Мои поездки"}
        panelRef={panelRef}
        zIndexClass="z-[200]"
        maxHeightClass="max-h-[92dvh] [@media(max-height:740px)]:max-h-[97dvh]"
      >
        {view === "create" ? (
          <CreateTripForm
            userId={userId || ""}
            userName={session?.user?.name || "Я"}
            onSubmit={(data) => createTrip.mutate(data)}
            onCancel={() => setView("list")}
            loading={createTrip.isPending}
          />
        ) : (
          <>
            {/* Поиск по поездкам */}
            {trips && trips.length > 3 && (
              <div className="relative mb-3">
                <Search className="size-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
                <input
                  type="text"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  aria-label="Найти поездку по названию или направлению"
                  placeholder="Найти поездку…"
                  className="w-full rounded-xl border border-input bg-background pl-9 pr-3 py-2.5 text-base input-mobile"
                />
              </div>
            )}

            {/* Список поездок */}
            {!trips && (list.isError || list.isPaused) ? (
              <TripListError retry={() => void list.refetch()} />
            ) : isLoading ? (
              <div className="flex items-center justify-center gap-2 py-12 text-muted-foreground">
                <Loader2 className="size-5 animate-spin" /> Загрузка…
              </div>
            ) : visibleTrips.length > 0 ? (
              <div className="space-y-2">
                {visibleTrips.map((trip) => {
                  const phase = tripPhase(trip.startDate, trip.totalDays);
                  const dayNo = tripDayNo(trip.startDate, trip.totalDays);
                  const isCurrent = trip.id === currentTripId;
                  const isOwner = trip.myRole === "owner";
                  return (
                    <button
                      key={trip.id}
                      aria-current={isCurrent || undefined}
                      onClick={() => closeThen(() => switchTrip(trip.id))}
                      className={cn(
                        "relative w-full flex items-start gap-2 min-[380px]:gap-3 p-3 pl-4 rounded-2xl border-2 motion-safe:transition-colors text-left overflow-hidden",
                        isCurrent
                          ? "border-primary bg-primary/5 shadow-sm"
                          : "border-border hover:border-primary/40 hover:bg-accent/40"
                      )}
                    >
                      {/* Корешок под цвет обложки */}
                      <span
                        className="absolute left-0 top-0 bottom-0 w-1.5"
                        style={{ background: trip.coverColor || "#f97316" }}
                        aria-hidden
                      />
                      {/* Штамп-обложка */}
                      <div
                        className="size-11 rounded-xl grid place-items-center text-xl shrink-0 shadow-md border border-black/5"
                        style={{ background: trip.coverColor || "#f97316" }}
                      >
                        {trip.coverEmoji || "🌏"}
                      </div>
                      {/* Инфо */}
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                          <span className="font-semibold text-sm wrap-anywhere line-clamp-2">{trip.title}</span>
                          {isOwner && (
                            <span className="shrink-0 text-[10px] font-semibold text-amber-700 dark:text-amber-400 bg-amber-500/10 px-1 py-0.5 rounded">
                              владелец
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground mt-1">
                          <span className="inline-flex items-center gap-1">
                            <Calendar className="size-3 shrink-0" />
                            {dateRangeLabel(trip.startDate, trip.totalDays)}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Users className="size-3 shrink-0" />
                            {trip.members?.length ?? 0}
                          </span>
                        </div>
                        {/* Прогресс дней у активной поездки */}
                        {phase === "active" && (
                          <div className="flex items-center gap-2 mt-1.5">
                            <div className="h-1.5 flex-1 rounded-full bg-muted overflow-hidden">
                              <div
                                className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-400"
                                style={{ width: `${Math.round((dayNo / trip.totalDays) * 100)}%` }}
                              />
                            </div>
                            <span className="text-[10px] font-bold text-muted-foreground shrink-0">
                              день {dayNo}/{trip.totalDays}
                            </span>
                          </div>
                        )}
                      </div>
                      {/* Штамп статуса или «текущая» */}
                      <div className="flex flex-col items-end gap-1 shrink-0">
                        {isCurrent && (
                          <span className="text-[8px] font-black uppercase tracking-wider text-primary bg-primary/10 px-1 py-0.5 rounded rotate-0">
                            сейчас
                          </span>
                        )}
                        <StatusStamp phase={phase} />
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : trips && trips.length > 0 ? (
              <div className="text-center py-8 text-sm text-muted-foreground">
                Не нашлось по «{filter}»
              </div>
            ) : (
              <p className="text-sm text-muted-foreground leading-relaxed">
                Начните с пустого маршрута или возьмите готовый. Если вас уже пригласили, выберите «По коду».
              </p>
            )}

            {/* Действия: три плитки */}
            <div className={cn("grid gap-2 mt-4", firstTrip ? "grid-cols-2" : "grid-cols-3")}>
              <button
                onClick={() => setView("create")}
                className={cn(
                  "flex items-center justify-center gap-1.5 py-3.5 rounded-2xl font-semibold motion-safe:transition-colors",
                  firstTrip ? "col-span-2 bg-primary text-primary-foreground hover:bg-primary/90" : "flex-col border-2 border-dashed border-border hover:border-primary hover:text-primary text-xs"
                )}
              >
                <Plus className="size-5" />
                С нуля
              </button>
              <button
                onClick={() => closeThen(() => { clearDayParam(); setTemplateOpen(true); })}
                className="flex flex-col items-center justify-center gap-1.5 py-3.5 rounded-2xl bg-gradient-to-b from-primary/10 to-rose-500/10 border-2 border-primary/20 hover:border-primary/50 transition-colors"
              >
                <Sparkles className="size-5 text-primary" />
                <span className={cn("font-semibold leading-tight", firstTrip ? "text-sm" : "text-xs")}>По шаблону</span>
              </button>
              <button
                onClick={() => closeThen(() => router.push("/join"))}
                className="flex flex-col items-center justify-center gap-1.5 py-3.5 rounded-2xl bg-secondary hover:bg-accent transition-colors"
              >
                <Ticket className="size-5" />
                <span className={cn("font-semibold leading-tight", firstTrip ? "text-sm" : "text-xs")}>По коду</span>
              </button>
            </div>

            {/* Premium — только для бесплатного тарифа */}
            {!isPremium && (
              <button
                onClick={() => setPremiumOpen(true)}
                className="w-full flex items-center justify-center gap-2 min-h-11 rounded-xl text-muted-foreground hover:bg-accent hover:text-foreground mt-3"
              >
                <Crown className="size-4" />
                <span className="text-sm">{firstTrip ? "Возможности Premium" : "Premium без ограничений на поездки"}</span>
                <ChevronRight className="size-4" />
              </button>
            )}
          </>
        )}
      </MobileBottomSheet>

      <PremiumModal open={premiumOpen} onOpenChange={setPremiumOpen} />
      <TemplatePicker open={templateOpen} onOpenChange={setTemplateOpen} />
    </>
  );
}

/** Чип текущей поездки в шапке: эмодзи-штамп + название + день */
function HeaderTripChip({
  onOpen,
  trip,
  tripData,
}: {
  onOpen: () => void;
  trip?: TripCard;
  tripData: ReturnType<typeof useTrip>["data"];
}) {
  // До старта currentDayNumber = 0 — показываем дату вылета вместо «День 0»
  const shownDay = useHeaderDay(tripData);
  const dayLine = tripData
    ? shownDay < 1
      ? `Старт ${formatTripDate(tripData.settings.startDate)}`
      : `День ${shownDay}/${tripData.settings.totalDays}`
    : null;
  const title = trip?.title || tripData?.settings.title || "Мои поездки";
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group flex items-center gap-2 min-h-11 max-w-full sm:max-w-80 pl-1 pr-2 rounded-xl bg-secondary border border-border hover:bg-accent hover:border-primary/40 transition-colors min-w-0"
      title="Сменить поездку"
      aria-label={!trip && !tripData ? "Мои поездки" : dayLine ? `Текущая поездка: ${title}, ${dayLine}. Сменить` : `Текущая поездка: ${title}. Сменить поездку`}
    >
      <span
        className="hidden min-[380px]:grid size-7 rounded-lg place-items-center text-sm shrink-0 shadow-sm"
        style={{ background: trip?.coverColor || "#f97316" }}
        aria-hidden
      >
        {trip?.coverEmoji || "🌏"}
      </span>
      <span className="min-w-0 text-left leading-tight">
        <span className="block text-xs font-bold truncate">
          {!trip && !tripData ? <><span className="min-[380px]:hidden">Поездки</span><span className="hidden min-[380px]:inline">{title}</span></> : title}
        </span>
        <span className="block text-[10px] text-muted-foreground truncate">
          {dayLine || (trip ? "сменить поездку" : "открыть список")}
        </span>
      </span>
      <ChevronDown className="size-3.5 text-muted-foreground shrink-0 transition-transform group-hover:translate-y-0.5" />
    </button>
  );
}

// Форма создания поездки с нуля
function CreateTripForm({
  userId, userName, onSubmit, onCancel, loading,
}: {
  userId: string;
  userName: string;
  onSubmit: (data: CreateTripData) => void;
  onCancel: () => void;
  loading: boolean;
}) {
  const [title, setTitle] = useState("");
  const [destination, setDestination] = useState("");
  const [startDate, setStartDate] = useState(() => localTodayKey());
  const [daysInput, setDaysInput] = useState("12");
  const totalDays = Number(daysInput);
  const daysValid = /^\d{1,2}$/.test(daysInput) && Number.isInteger(totalDays) && totalDays >= 1 && totalDays <= MAX_INITIAL_DAYS;
  const [createDays, setCreateDays] = useState(true);
  const [totalBudget, setTotalBudget] = useState("");
  const [emoji, setEmoji] = useState("🌏");
  const [color, setColor] = useState("#f97316");
  const [coverOpen, setCoverOpen] = useState(false);
  const lastDay = daysValid && keyToStoredDate(startDate)
    ? formatTripDate(tripRangeKeys({ startDate, totalDays }).lastKey, { day: "numeric", month: "long", year: "numeric" })
    : null;

  const EMOJIS = ["🌏", "✈️", "🧳", "🗾", "🇨🇳", "🇯🇵", "🇹🇭", "🇻🇳", "🇰🇷", "🏖️", "🏔️", "🗽", "🗼", "🏯", "🎡", "⛺", "🚗", "🚂", "🏝️", "🌊", "🍥", "🥟", "🎬", "💃"];
  const COLORS = ["#f97316", "#06b6d4", "#8b5cf6", "#ec4899", "#10b981", "#f59e0b", "#ef4444", "#3b82f6"];

  const submit = () => {
    if (loading) return;
    if (!validTripBudget(Number(totalBudget))) return toast.error("Укажите бюджет от 0 до 1 000 000 000 $");
    if (!title.trim() || !keyToStoredDate(startDate)) {
      toast.error("Название и дата обязательны");
      return;
    }
    if (createDays && !daysValid) return;
    onSubmit({
      title: title.trim(),
      destination: destination.trim(),
      startDate,
      createDays,
      totalDays: createDays ? totalDays : 1,
      totalBudget: Number(totalBudget),
      userId,
      displayName: userName,
      emoji,
      color,
      coverEmoji: emoji,
      coverColor: color,
    });
  };

  return (
    <form className="space-y-3 [@media(max-height:740px)]:space-y-1.5" onSubmit={(event) => { event.preventDefault(); submit(); }}>
      <button type="button" autoFocus onClick={onCancel} className="text-sm text-muted-foreground hover:text-foreground min-h-11 flex items-center gap-1 -mt-2">
        <ArrowRight className="size-3.5 rotate-180" /> К списку поездок
      </button>

      {/* Превью + название одной строкой */}
      <div className="flex items-center gap-3">
        <div aria-hidden
          className="size-12 rounded-xl grid place-items-center text-2xl border border-black/5 shrink-0 self-end motion-safe:transition-colors"
          style={{ background: color }}
        >
          {emoji}
        </div>
        <div className="min-w-0 flex-1">
          <label htmlFor="trip-title" className="text-xs text-muted-foreground mb-1 block">Название *</label>
          <input
            type="text"
            id="trip-title" required maxLength={100}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Япония — Токио и Киото"
            className="w-full rounded-xl border border-input bg-background px-3 py-2.5 text-base font-semibold input-mobile"
          />
        </div>
      </div>

      {/* Страна */}
      <div>
        <label htmlFor="trip-destination" className="text-xs text-muted-foreground mb-1 block">Страна или город</label>
        <input
          type="text"
          value={destination}
          onChange={(e) => setDestination(e.target.value)}
          id="trip-destination" maxLength={100}
          placeholder="Например, Япония"
          className="w-full rounded-xl border border-input bg-background px-3 py-2.5 text-base input-mobile"
        />
      </div>

      {/* Дата старта */}
      <div>
        <label htmlFor="trip-start" className="text-xs text-muted-foreground mb-1 block">Дата начала *</label>
        <input
          type="date" id="trip-start" required
          value={startDate}
          onChange={(e) => setStartDate(e.target.value)}
          className="w-full rounded-xl border border-input bg-background px-3 py-2.5 text-base input-mobile"
        />
      </div>

      <label className="flex items-center gap-2 text-sm min-h-11 cursor-pointer">
        <input type="checkbox" className="size-5 accent-primary" checked={createDays} onChange={(e) => setCreateDays(e.target.checked)} />
        Создать дни маршрута сразу
      </label>
      <div className="grid grid-cols-2 gap-2">
        {createDays ? <div>
          <label htmlFor="trip-days" className="text-xs text-muted-foreground mb-1 block">Дней</label>
          <div className="flex items-center rounded-xl border border-input bg-background overflow-hidden">
            <button
              type="button"
              disabled={!daysValid || totalDays <= 1}
              onClick={() => setDaysInput(String(totalDays - 1))}
              className="size-11 grid place-items-center hover:bg-accent disabled:opacity-40 text-muted-foreground"
              aria-label="Меньше дней"
            >
              <Minus className="size-4" />
            </button>
            <input id="trip-days" type="text" inputMode="numeric" pattern="[0-9]{1,2}" required
              value={daysInput} onChange={(e) => setDaysInput(e.target.value)}
              onFocus={(e) => e.target.select()} aria-describedby="trip-days-hint" aria-invalid={!daysValid || undefined}
              className="min-w-0 flex-1 text-center text-base font-bold tabular-nums min-h-11 input-mobile" />
            <button
              type="button"
              disabled={!daysValid || totalDays >= MAX_INITIAL_DAYS}
              onClick={() => setDaysInput(String(totalDays + 1))}
              className="size-11 grid place-items-center hover:bg-accent disabled:opacity-40 text-muted-foreground"
              aria-label="Больше дней"
            >
              <Plus className="size-4" />
            </button>
          </div>
        </div> : <p className="text-xs text-muted-foreground self-center">Дни можно добавить по одному в разделе «Маршрут».</p>}
        <div>
          <label htmlFor="trip-budget" className="text-xs text-muted-foreground mb-1 block">Общий бюджет, $</label>
          <div className="flex items-center rounded-xl border border-input bg-background overflow-hidden focus-within:ring-1 focus-within:ring-ring">
            <span className="pl-3 text-sm text-muted-foreground">$</span>
            <input
              type="number"
              inputMode="decimal"
              id="trip-budget"
              placeholder="Без лимита"
              min={0} max={1_000_000_000} step="0.01"
              value={totalBudget}
              onChange={(e) => setTotalBudget(e.target.value)}
              className="w-full min-w-0 bg-transparent px-2 py-2.5 text-base outline-none input-mobile"
            />
          </div>
        </div>
      </div>

      {createDays && (
        <p id="trip-days-hint" aria-live="polite" className={cn("text-sm", daysValid ? "text-muted-foreground" : "text-red-700 dark:text-red-400")}>
          {!daysValid ? `Укажите от 1 до ${MAX_INITIAL_DAYS} дней.` : lastDay ? `Последний день — ${lastDay}` : "Укажите дату начала поездки."}
        </p>
      )}
      <button type="button" aria-expanded={coverOpen} aria-controls="trip-cover" onClick={() => setCoverOpen((open) => !open)}
        className="flex w-full min-h-11 items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
        Обложка поездки
        <ChevronDown className={cn("size-4 motion-safe:transition-transform", coverOpen && "rotate-180")} />
      </button>
      <div id="trip-cover" hidden={!coverOpen} className="space-y-3">
        <div className="flex gap-1.5 overflow-x-auto no-scrollbar -mx-1 px-1 py-1">
          {EMOJIS.map((e) => (
            <button
              type="button" aria-pressed={emoji === e}
              key={e}
              onClick={() => setEmoji(e)}
              className={cn(
                "size-10 rounded-xl text-xl grid place-items-center shrink-0 transition-all",
                emoji === e ? "bg-primary/20 ring-2 ring-primary scale-105" : "bg-muted hover:bg-accent"
              )}
              aria-label={`Эмодзи ${e}`}
            >
              {e}
            </button>
          ))}
        </div>
        {/* Цвет */}
        <div className="flex gap-2 justify-center flex-wrap">
          {COLORS.map((c) => (
            <button
              type="button" aria-pressed={color === c}
              key={c}
              onClick={() => setColor(c)}
              className={cn(
                "size-9 rounded-full transition-all",
                color === c ? "ring-2 ring-offset-2 ring-foreground scale-110" : "opacity-60 hover:opacity-100"
              )}
              style={{ background: c }}
              aria-label={`Цвет ${c}`}
            />
          ))}
        </div>
      </div>
      {/* Submit */}
      <button
        type="submit"
        disabled={loading || (createDays && !daysValid)}
        className="w-full rounded-xl bg-primary text-primary-foreground min-h-12 font-semibold flex items-center justify-center gap-2 disabled:opacity-50 active:scale-[0.98] transition-transform"
      >
        {loading ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
        {loading ? "Создаём…" : "Создать поездку"}
      </button>
    </form>
  );
}

interface TripCard {
  id: string;
  title: string;
  destination: string;
  inviteCode: string;
  coverColor: string;
  coverEmoji: string;
  startDate: string;
  totalDays: number;
  status: string;
  myRole?: string;
  members: { userId?: string; displayName: string; emoji: string; color: string }[];
  _count?: { places: number; photos: number; expenses: number; journals: number };
}

interface CreateTripData {
  title: string;
  destination: string;
  startDate: string;
  totalDays: number;
  totalBudget: number;
  createDays: boolean;
  userId: string;
  displayName: string;
  emoji: string;
  color: string;
  coverEmoji: string;
  coverColor: string;
}
