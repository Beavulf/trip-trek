"use client";

import { useTabState } from "./tab-memory";

import { buildMemories } from "@/lib/memories";
import { deferredSheet } from "./deferred-sheet";
import { SectionCover } from "./section-cover";

import { useTrip, useExpenses, usePhotos, useJournal, useLodgings, useCurrentTripId } from "@/hooks/use-trip";
import { useRouteDays } from "@/hooks/trip/use-route";
import { CATEGORY_META, EXPENSE_CATEGORIES, type Day, type Photo } from "@/lib/types";
import { useTripStore, type TripTab } from "@/lib/trip-store";
import { BookOpen, ChevronRight, Images, MapPin, Rss, Wallet } from "lucide-react";
import { useReducedMotion } from "framer-motion";
import { useMemo, useState } from "react";
import { cn, plural } from "@/lib/utils";
import { currencySymbol as curSym } from "@/lib/currencies";
import { addDaysKey, nightsOf, toDateKey } from "@/lib/lodging";
import { MobileBottomSheet } from "./mobile-bottom-sheet";
import { EmptyHero } from "./empty-hero";
import { UserAvatar } from "./user-avatar";

import { useTodayKey } from "@/hooks/use-today-key";
import { indexTimeline, timelineDays, type EventType, type TimelineDay } from "./timeline-events";

interface TimelineEvent {
  id: string;
  type: EventType;
  timestamp: string;
  title: string;
  subtitle?: string;
  meta?: string;
  color: string;
  emoji?: string;
  photoUrl?: string;
  photoThumb?: string;
  /** Куда вести по тапу «перейти»; у служебных событий (вступление в поездку) перехода нет */
  targetTab?: TripTab;
  dayNumber?: number;
  /** Плановый день маршрута (для мест) — показываем в деталях */
  plannedDay?: number;
  /** Кто совершил действие — аватар с эмодзи и цветом участника */
  actor?: { name: string; emoji: string; color: string; avatarUrl?: string | null };
  categoryLabel?: string;
  /** Полный текст для диалога деталей (описание места, запись дневника) */
  fullText?: string | null;
  address?: string | null;
  amount?: number;
  originalAmount?: number | null;
  originalCurrency?: string | null;
  mood?: string | null;
}

const FILTERS: { key: EventType | "all"; label: string; emoji: string }[] = [
  { key: "all", label: "Все", emoji: "✨" },
  { key: "place", label: "Места", emoji: "📍" },
  { key: "photo", label: "Фото", emoji: "📸" },
  { key: "expense", label: "Траты", emoji: "💸" },
  { key: "journal", label: "Дневник", emoji: "📔" },
  { key: "lodging", label: "Жильё", emoji: "🏨" },
];

const TYPE_META: Record<EventType, { sheetTitle: string; cta: string; emptyTitle: string; emptyHint: string }> = {
  place: {
    sheetTitle: "Место посещено",
    cta: "Открыть маршрут",
    emptyTitle: "Посещённых мест пока нет",
    emptyHint: "Отметьте первое место на маршруте — оно появится в хронике",
  },
  photo: {
    sheetTitle: "Новое фото",
    cta: "Открыть галерею",
    emptyTitle: "Фотографий пока нет",
    emptyHint: "Добавьте снимок в галерею — он сразу попадёт в хронику",
  },
  expense: {
    sheetTitle: "Трата",
    cta: "Открыть бюджет",
    emptyTitle: "Трат пока нет",
    emptyHint: "Запишите первую трату в бюджете — она появится в хронике",
  },
  journal: {
    sheetTitle: "Запись в дневнике",
    cta: "Открыть дневник",
    emptyTitle: "Записей пока нет",
    emptyHint: "Оставьте заметку в дневнике — она появится в хронике",
  },
  lodging: {
    sheetTitle: "Заселение",
    cta: "Открыть жильё",
    emptyTitle: "Заселений пока не было",
    emptyHint: "Добавьте жильё: день заезда появится в хронике",
  },
  member: {
    sheetTitle: "Новый участник",
    cta: "Открыть состав",
    emptyTitle: "Пока только вы",
    emptyHint: "Пригласите друзей по коду — их вход появится в хронике",
  },
};

const MAX_EVENTS = 50;

const clockFormat = new Intl.DateTimeFormat("ru-RU", { hour: "2-digit", minute: "2-digit" });
const weekdayFormat = new Intl.DateTimeFormat("ru-RU", { weekday: "short" });
const dateFormat = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short" });
const longDateFormat = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long" });
const longWeekdayFormat = new Intl.DateTimeFormat("ru-RU", { weekday: "long" });

/** Человекочитаемое время: «2 ч назад», «вчера, 18:40», «пн, 09:15», «12 авг» */
function relTime(ts: string): string {
  const d = new Date(ts);
  if (isNaN(d.getTime())) return "";
  const diffMin = Math.floor((Date.now() - d.getTime()) / 60000);
  if (diffMin < 1) return "только что";
  if (diffMin < 60) return `${diffMin} мин назад`;
  if (diffMin < 24 * 60) return `${Math.floor(diffMin / 60)} ч назад`;
  if (diffMin >= 7 * 24 * 60) return dateFormat.format(d);
  const hm = clockFormat.format(d);
  const now = new Date();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (sameDay(d, yesterday)) return `вчера, ${hm}`;
  return `${weekdayFormat.format(d)}, ${hm}`;
}

const MemorySheet = deferredSheet("memory", () => import("./memory-sheet").then(m => m.MemorySheet));

function TimelinePhoto({ src, alt, small = false }: {src: string; alt: string; small?: boolean}) {
  const [unavailable, setUnavailable] = useState(false);
  const size = small ? "size-12 rounded-lg shrink-0" : "w-full rounded-2xl border border-border";
  if (unavailable) return <div role="img" aria-label="Фото недоступно" className={cn(size, "bg-muted grid place-items-center min-h-12 text-muted-foreground")}>
    {small ? <Images className="size-5" /> : <span className="text-sm">Не удалось открыть фото</span>}
  </div>;
  return <img src={src} alt={alt} loading="lazy" decoding="async" className={cn(size, "object-cover")} onError={() => setUnavailable(true)} />;
}

export function Timeline() {
  const tripId = useCurrentTripId();
  const { data: trip, isLoading: tripLoading, isError: tripError, isPaused: tripPaused, refetch } = useTrip();
  // Дни с местами — модель чтения /api/route (у слим-дней из /api/trip мест нет)
  const routeQuery = useRouteDays();
  const expenseQuery = useExpenses();
  const photoQuery = usePhotos();
  const journalQuery = useJournal();
  const lodgingQuery = useLodgings();
  const routeDays = routeQuery.data;
  const expenses = expenseQuery.data;
  const photos = photoQuery.data;
  const journals = journalQuery.data;
  const lodgings = lodgingQuery.data;
  const { setActiveTab, openBudget, setSelectedDay } = useTripStore.getState();
  const [filter, setFilter] = useTabState<EventType | "all">("filter", "all");
  const [limit, setLimit] = useTabState("limit", MAX_EVENTS);
  const [sheetId, setSheetId] = useState<string | null>(null);
  const reduceMotion = useReducedMotion();

  const currencySymbol = curSym(trip?.settings?.currency || "USD");

  const feeds = [
    { key: "place", label: "маршрут", query: routeQuery },
    { key: "expense", label: "траты", query: expenseQuery },
    { key: "photo", label: "фото", query: photoQuery },
    { key: "journal", label: "дневник", query: journalQuery },
    { key: "lodging", label: "жильё", query: lodgingQuery },
  ];
  const loading = tripLoading || feeds.some(({ query }) => query.isLoading);
  const unavailable = feeds.filter(({ query }) => query.isError || query.isPaused);
  const partial = unavailable.length > 0;

  const todayKey = useTodayKey();
  const [memoryOpen, setMemoryOpen] = useState(false);
  const chapters = useMemo(() => loading ? [] : buildMemories(routeDays ?? [], photos ?? [], journals ?? [], todayKey),
    [routeDays, photos, journals, todayKey, loading]);
  const participants = trip?.participants;
  const { events, stats, todayCount } = useMemo(() => {
    const evts: TimelineEvent[] = [];
    // Пока виден скелетон, не собираем всю хронику после каждого из пяти ответов.
    if (loading || !participants || tripError) return indexTimeline(evts, todayKey);
    const photoList = Array.isArray(photos) ? photos : [];
    const expenseList = Array.isArray(expenses) ? expenses : [];
    const journalList = Array.isArray(journals) ? journals : [];

    routeDays?.forEach((day) => {
      day.places.forEach((p) => {
        if (p.status === "visited") {
          const meta = CATEGORY_META[p.category];
          evts.push({
            id: `place-${p.id}`,
            type: "place",
            timestamp: p.visitedAt || day.date,
            title: p.name,
            subtitle: p.description?.slice(0, 90),
            meta: day.city,
            color: meta?.color ?? "#f97316",
            emoji: meta?.emoji ?? "📍",
            targetTab: "itinerary",
            dayNumber: day.dayNumber,
            plannedDay: day.dayNumber,
            categoryLabel: meta?.label,
            fullText: p.description,
            address: p.address,
          });
        }
      });
    });

    photoList.forEach((p: Photo) => {
      evts.push({
        id: `photo-${p.id}`,
        type: "photo",
        timestamp: p.takenAt,
        title: p.caption || "Фото",
        subtitle: p.address?.slice(0, 60),
        meta: p.user?.name,
        color: "#06b6d4",
        emoji: "📸",
        photoUrl: p.url,
        photoThumb: p.thumbUrl || p.url,
        targetTab: "gallery",
        dayNumber: p.day?.dayNumber,
        actor: p.user ? { name: p.user.name, emoji: p.user.emoji, color: p.user.color, avatarUrl: p.user.avatarUrl } : undefined,
        address: p.address,
      });
    });

    expenseList.forEach((e) => {
      if (e.category === "settlement") return;
      const cat = EXPENSE_CATEGORIES[e.category];
      evts.push({
        id: `expense-${e.id}`,
        type: "expense",
        timestamp: e.createdAt,
        title: e.description,
        subtitle: `${currencySymbol}${e.amount.toFixed(2)}`,
        meta: e.paidBy?.name,
        color: "#10b981",
        emoji: cat?.emoji ?? "💸",
        targetTab: "budget",
        dayNumber: e.day?.dayNumber,
        actor: e.paidBy ? { name: e.paidBy.name, emoji: e.paidBy.emoji, color: e.paidBy.color, avatarUrl: e.paidBy.avatarUrl } : undefined,
        categoryLabel: cat?.label,
        amount: e.amount,
        originalAmount: e.originalAmount,
        originalCurrency: e.originalCurrency,
      });
    });

    // Лента — хроника: только заселения, которые уже случились
    (lodgings ?? []).forEach((l) => {
      if (toDateKey(l.checkIn) > todayKey) return;
      const nights = nightsOf(l);
      evts.push({
        id: `lodging-${l.id}`,
        type: "lodging",
        timestamp: l.checkIn,
        title: l.name,
        subtitle: nights > 0 ? `${nights} ${plural(nights, "ночь", "ночи", "ночей")}` : "Без ночёвки",
        meta: l.city ?? undefined,
        color: "#6366f1",
        emoji: "🏨",
        targetTab: "lodging",
        address: l.address,
      });
    });

    journalList.forEach((j) => {
      evts.push({
        id: `journal-${j.id}`,
        type: "journal",
        timestamp: j.createdAt,
        title: j.content.slice(0, 60) + (j.content.length > 60 ? "…" : ""),
        subtitle: j.mood || undefined,
        meta: j.user?.name,
        color: "#8b5cf6",
        emoji: "📔",
        targetTab: "journal",
        dayNumber: j.day?.dayNumber,
        actor: j.user ? { name: j.user.name, emoji: j.user.emoji, color: j.user.color, avatarUrl: j.user.avatarUrl } : undefined,
        fullText: j.content,
        mood: j.mood,
      });
    });

    // Вступление в поездку: от joinedAt участника. Владелец (первый день) тоже попадает —
    // это честная точка старта хроники «кто в компании»
    participants.forEach((p) => {
      if (!p.joinedAt) return;
      evts.push({
        id: `member-${p.id}`,
        type: "member",
        timestamp: p.joinedAt,
        title: `Новый участник · ${p.name}`,
        color: "#f59e0b",
        emoji: "👋",
        targetTab: undefined,
        actor: { name: p.name, emoji: p.emoji, color: p.color, avatarUrl: p.avatarUrl },
      });
    });

    return indexTimeline(evts, todayKey);
  }, [loading, participants, tripError, routeDays, expenses, photos, journals, lodgings, currencySymbol, todayKey]);

  const { groups, remaining } = useMemo(() => {
    const page = timelineDays(events, filter, limit);
    const yesterday = addDaysKey(todayKey, -1);
    const groups = page.groups.map((day) => {
      const date = new Date(`${day.key}T12:00:00`);
      const year = day.key.slice(0, 4);
      return {
        ...day,
        label: longDateFormat.format(date) + (year !== todayKey.slice(0, 4) ? ` ${year}` : ""),
        weekday: longWeekdayFormat.format(date),
        isToday: day.key === todayKey,
        isYesterday: day.key === yesterday,
      };
    });
    return { groups, remaining: page.remaining };
  }, [events, filter, limit, todayKey]);

  // Привязка календарного дня к «Дню N» поездки — по дате из модели чтения
  const dayByDate = useMemo(() => {
    const m = new Map<string, Day>();
    (routeDays ?? []).forEach((d) => {
      const k = (d.date || "").slice(0, 10);
      if (k) m.set(k, d);
    });
    return m;
  }, [routeDays]);

  const newest = events[0]?.event;
  const fresh = newest && Date.now() - events[0].time < 24 * 60 * 60 * 1000;
  const sheetEvent = sheetId ? events.find(({ event }) => event.id === sheetId)?.event : null;
  if (sheetId && !loading && !sheetEvent) setSheetId(null);

  const jump = (e: TimelineEvent) => {
    if (!e.targetTab) return;
    if (e.dayNumber != null) setSelectedDay(e.dayNumber);
    // Лента показывает конкретную трату: её ищут в истории, а не в сводке
    if (e.targetTab === "budget") openBudget("expenses");
    else setActiveTab(e.targetTab);
  };

  if (!tripId) {
    return (
      <EmptyHero
        emoji="📰"
        title="Нет активной поездки"
        text="Создай или присоединись к поездке"
        actionLabel="На главную →"
        onAction={() => setActiveTab("dashboard")}
      />
    );
  }

  if (tripError || (!trip && tripPaused)) {
    return (
      <div className="space-y-4 animate-fade-up pb-20">
        <div className="rounded-3xl p-5 bg-red-500/10 border border-red-500/20 text-center space-y-2">
          <div className="text-5xl mb-1">⚠️</div>
          <h1 className="text-lg font-bold">Не удалось открыть ленту</h1>
          <p className="text-muted-foreground text-sm">Проверь подключение и попробуй снова</p>
          <button
            type="button"
            onClick={() => refetch()}
            className="mt-2 inline-flex text-xs px-3 py-2 rounded-lg bg-primary text-primary-foreground min-h-11"
          >
            Повторить
          </button>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="space-y-4 animate-fade-up pb-20" aria-label="Загрузка ленты">
        <div className="h-44 rounded-3xl bg-muted animate-pulse" />
        <div className="h-16 rounded-xl bg-muted animate-pulse" />
        <div className="space-y-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-20 rounded-xl bg-card border border-border animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  const heroTitle =
    events.length === 0
      ? "Хроника начнётся здесь"
      : todayCount > 0
        ? `${todayCount} ${plural(todayCount, "действие", "действия", "действий")} сегодня`
        : "Хроника действий";

  const compositionLine = (g: TimelineDay<TimelineEvent>) => {
    const parts: string[] = [];
    if (g.counts.place) parts.push(`📍 ${g.counts.place}`);
    if (g.counts.photo) parts.push(`📸 ${g.counts.photo}`);
    if (g.spent) parts.push(`💸 ${currencySymbol}${g.spent.toFixed(g.spent % 1 === 0 ? 0 : 2)}`);
    if (g.counts.journal) parts.push(`📔 ${g.counts.journal}`);
    if (g.counts.lodging) parts.push(`🏨 ${g.counts.lodging}`);
    if (g.counts.member) parts.push(`👋 ${g.counts.member}`);
    return parts.join(" · ");
  };

  return (
    <div className="mx-auto max-w-3xl space-y-4 pb-20 [overflow-wrap:anywhere]">
      {partial && (
        <div role="status" className="flex flex-wrap items-center gap-2 rounded-2xl border bg-card px-4 py-2 text-sm">
          <p className="min-w-40 flex-1">Лента неполная. Не удалось обновить {unavailable.map((f) => f.label).join(", ")}.</p>
          <button type="button" className="min-h-11 px-2 font-semibold text-primary"
            onClick={() => unavailable.forEach(({ query }) => void query.refetch())}>Повторить</button>
        </div>
      )}
      <SectionCover scene="timeline" label="Лента поездки"
        title={partial ? "Доступные события" : heroTitle}
        caption={events.length && events.length !== todayCount ? `В ленте ${events.length} ${plural(events.length, "событие", "события", "событий")}` : undefined}>
          {/* Последнее действие — тап открывает детали */}
          {newest && (
            <button
              type="button"
              onClick={() => setSheetId(newest.id)}
              className="w-full min-h-11 flex items-center gap-2 rounded-xl bg-black/25 hover:bg-black/35 px-2.5 py-1.5 text-left transition-colors active:scale-[0.99] focus-visible:ring-2 focus-visible:ring-white/60"
            >
              <UserAvatar
                name={newest.actor?.name ?? ""}
                emoji={newest.actor?.emoji ?? newest.emoji ?? "✨"}
                color={newest.actor?.color ?? newest.color}
                avatarUrl={newest.actor?.avatarUrl}
                className="size-6 text-[11px]"
                textClassName="text-[11px]"
              />
              <span className="text-xs text-white/90 truncate">
                <span className="text-white/90">Последнее</span>{" "}
                {newest.actor && newest.type !== "member" && (
                  <>
                    <span className="font-medium">{newest.actor.name}</span> ·{" "}
                  </>
                )}
                {newest.title} · {relTime(newest.timestamp)}
              </span>
              <ChevronRight className="size-3.5 shrink-0 opacity-60" aria-hidden="true" />
            </button>
          )}

          {chapters.length > 0 && (
            <button type="button" onClick={() => setMemoryOpen(true)}
              className="mt-2 flex w-full min-h-11 items-center gap-2 rounded-xl bg-white/15 px-3 text-left text-sm font-medium hover:bg-white/25">
              <BookOpen className="size-4 shrink-0" />
              <span className="grow">Воспоминания</span>
              <span className="text-xs">{chapters.some(c => c.anniversary) ? "Год назад" : "По дням"}</span>
              <ChevronRight className="size-4 shrink-0" />
            </button>
          )}
          </SectionCover>
          {chapters.length > 0 && trip && <MemorySheet key={tripId} open={memoryOpen} onOpenChange={setMemoryOpen}
            chapters={chapters} title={trip.settings.title} partial={partial} />}
          {/* Фильтры: тап по активной пилюле возвращает «Все» */}
          <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6" role="group" aria-label="Фильтр действий">
            {FILTERS.map((f) => {
              const count = f.key === "all" ? events.length : stats[f.key];
              const active = filter === f.key;
              return (
                <button
                  key={f.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setFilter(active && f.key !== "all" ? "all" : f.key);
                    setLimit(MAX_EVENTS);
                  }}
                  className={cn(
                    "flex flex-wrap items-center justify-center gap-1 rounded-xl px-1 py-1.5 min-h-11 transition-colors active:scale-95",
                    active ? "bg-primary text-primary-foreground font-bold" : "border bg-card hover:bg-muted"
                  )}
                >
                  <span className="text-xs font-medium">{f.label}</span>
                  <span className="text-xs tabular-nums opacity-80">{count === 0 && unavailable.some((feed) => f.key === "all" || f.key === feed.key) ? "—" : count}</span>
                </button>
              );
            })}
          </div>

      {groups.length === 0 && partial ? <p className="py-6 text-center text-sm text-muted-foreground">Часть событий пока недоступна.</p> : groups.length === 0 ? (
        /* Пусто: разный текст для «совсем пусто» и «пусто в фильтре» */
        <div className="rounded-2xl border-2 border-dashed border-border py-12 px-4 text-center">
          {events.length === 0 || filter === "all" ? (
            <>
              <div className="text-4xl mb-3 opacity-50">📭</div>
              <p className="text-sm font-semibold">Хроника пока пуста</p>
              <p className="text-xs text-muted-foreground mt-1 mb-4">
                Отметьте посещённое место, добавьте фото или трату — действие сразу попадёт в ленту
              </p>
              <div className="flex flex-wrap gap-2 justify-center">
                {(
                  [
                    ["itinerary", MapPin, "Маршрут"],
                    ["gallery", Images, "Галерея"],
                    ["budget", Wallet, "Бюджет"],
                    ["journal", BookOpen, "Дневник"],
                  ] as const
                ).map(([tab, Icon, label]) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setActiveTab(tab)}
                    className="rounded-lg bg-secondary border border-border px-3 min-h-11 text-xs font-medium hover:bg-accent transition-colors active:scale-95 flex items-center gap-1"
                  >
                    <Icon className="size-3" /> {label}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <>
              <div className="text-4xl mb-3 opacity-50">{FILTERS.find((f) => f.key === filter)?.emoji}</div>
              <p className="text-sm font-semibold">{TYPE_META[filter as EventType].emptyTitle}</p>
              <p className="text-xs text-muted-foreground mt-1 mb-4">{TYPE_META[filter as EventType].emptyHint}</p>
              <button
                type="button"
                onClick={() => {
                  const ev = events.find(({ event }) => event.type === filter)?.event;
                  if (ev) jump(ev);
                  else
                    setActiveTab(
                      ({ place: "itinerary", photo: "gallery", expense: "budget", journal: "journal", lodging: "lodging" } as Record<EventType, TripTab>)[
                        filter as EventType
                      ]
                    );
                }}
                className="inline-flex items-center gap-1 rounded-xl bg-primary text-primary-foreground px-4 min-h-11 text-xs font-medium active:scale-95 transition-transform"
              >
                {TYPE_META[filter as EventType].cta} <ChevronRight className="size-3.5" />
              </button>
            </>
          )}
        </div>
      ) : (
        <div className="space-y-5">
          {groups.map((g) => {
            const tripDay = dayByDate.get(g.key);
            const dayNo = tripDay?.dayNumber ?? null;
            const comp = compositionLine(g);
            return (
              <div key={g.key}>
                {/* Заголовок-«талон»: День N · Сегодня/Вчера · дата · состав дня */}
                <div className="flex items-center gap-2 mb-1 flex-wrap">
                  {dayNo != null && (
                    <span className="px-1.5 py-0.5 rounded-md border border-primary/30 bg-primary/5 text-primary font-mono text-[10px] font-semibold tracking-wide">
                      День {dayNo}
                    </span>
                  )}
                  <span className="text-sm font-bold">{g.isToday ? "Сегодня" : g.isYesterday ? "Вчера" : g.label}</span>
                  {!g.isToday && !g.isYesterday && (
                    <span className="text-xs text-muted-foreground capitalize">{g.weekday}</span>
                  )}
                  <span className="ml-auto text-[11px] text-muted-foreground">
                    {g.count} {plural(g.count, "действие", "действия", "действий")}
                  </span>
                </div>
                {comp && <div className="text-[11px] text-muted-foreground mb-2">{comp}</div>}

                <div className="relative pl-4 ml-3 border-l-2 border-border space-y-2">
                  {g.events.map((e) => {
                    const isNewest = e.id === newest?.id;
                    return (
                      <button
                        key={e.id}
                        type="button"
                        onClick={() => setSheetId(e.id)}
                        className="relative block w-full text-left active:scale-[0.98] transition-transform focus-visible:ring-2 focus-visible:ring-ring rounded-xl"
                      >
                        <span className="absolute -left-[22px] top-2.5 z-10" aria-hidden="true">
                          {isNewest && fresh && !reduceMotion && (
                            <span className="absolute -inset-1 rounded-full bg-current opacity-20 animate-ping" style={{ color: e.color }} />
                          )}
                          <span
                            className={cn("block size-3 rounded-full border-2 border-background relative", isNewest && fresh && "size-3.5")}
                            style={{ background: e.color }}
                          />
                        </span>
                        <div className="rounded-xl bg-card border border-border p-3 card-hover w-full">
                          <div className="flex items-start gap-2.5">
                            {/* Аватар автора действия (или иконка категории) */}
                            <UserAvatar
                              name={e.actor?.name ?? ""}
                              emoji={e.actor?.emoji ?? e.emoji ?? "✨"}
                              color={e.actor?.color ?? e.color}
                              avatarUrl={e.actor?.avatarUrl}
                              className="size-9 border border-black/5"
                              textClassName="text-sm"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-start justify-between gap-2">
                                <span className="text-sm font-medium leading-tight line-clamp-2">{e.title}</span>
                                {e.type === "expense" && (
                                  <span className="text-sm font-bold text-emerald-600 shrink-0 tabular-nums">
                                    {currencySymbol}
                                    {e.amount?.toFixed(2)}
                                  </span>
                                )}
                              </div>
                              {e.subtitle && e.type !== "expense" && (
                                <span className="block text-xs text-muted-foreground mt-0.5 line-clamp-2">{e.subtitle}</span>
                              )}
                              <span className="flex items-center gap-1.5 text-[10px] text-muted-foreground mt-1 flex-wrap">
                                {e.actor ? (
                                  <span className="font-medium text-foreground/70">{e.actor.name}</span>
                                ) : (
                                  <span className="font-medium text-foreground/70">{e.meta}</span>
                                )}
                                <span aria-hidden="true">·</span>
                                <span className="tabular-nums">{relTime(e.timestamp)}</span>
                                {e.type === "expense" && e.originalAmount && e.originalCurrency && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="tabular-nums">
                                      {e.originalAmount} {e.originalCurrency}
                                    </span>
                                  </>
                                )}
                              </span>
                            </div>
                            {e.type === "photo" && e.photoThumb ? (
                              <TimelinePhoto key={e.photoThumb} src={e.photoThumb} alt={e.title || "Фото"} small />
                            ) : (
                              <ChevronRight className="size-3.5 shrink-0 opacity-40 mt-1" aria-hidden="true" />
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}

          {remaining > 0 && (
            <button
              type="button"
              onClick={() => setLimit((n) => n + MAX_EVENTS)}
              className="w-full rounded-xl border-2 border-dashed border-border py-3 text-sm font-medium text-muted-foreground hover:border-primary hover:text-primary transition-colors active:scale-95 min-h-11"
            >
              Показать ещё {Math.min(MAX_EVENTS, remaining)} из {remaining}
            </button>
          )}
        </div>
      )}

      {/* Диалог деталей: полный контекст действия + переход к разделу */}
      <MobileBottomSheet
        open={!!sheetEvent}
        onOpenChange={(v) => !v && setSheetId(null)}
        title={sheetEvent ? TYPE_META[sheetEvent.type].sheetTitle : ""}
        titleIcon={sheetEvent ? <span aria-hidden="true">{sheetEvent.emoji}</span> : undefined}
      >
        {sheetEvent && <EventSheet event={sheetEvent} currencySymbol={currencySymbol} onJump={() => { const ev = sheetEvent; setSheetId(null); jump(ev); }} />}
      </MobileBottomSheet>
    </div>
  );
}

function EventSheet({
  event: e,
  currencySymbol,
  onJump,
}: {
  event: TimelineEvent;
  currencySymbol: string;
  onJump: () => void;
}) {
  const full = new Date(e.timestamp);
  const dateStr = isNaN(full.getTime())
    ? "—"
    : full.toLocaleString("ru-RU", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });

  return (
    <div className="space-y-4">
      {/* Автор и время действия */}
      <div className="flex items-center gap-2.5">
        <UserAvatar
          name={e.actor?.name ?? ""}
          emoji={e.actor?.emoji ?? e.emoji ?? "✨"}
          color={e.actor?.color ?? e.color}
          avatarUrl={e.actor?.avatarUrl}
          className="size-10 border border-black/5"
          textClassName="text-base"
        />
        <div className="min-w-0">
          <div className="text-sm font-semibold">{e.actor?.name ?? e.meta ?? TYPE_META[e.type].sheetTitle}</div>
          <div className="text-xs text-muted-foreground tabular-nums">{dateStr}</div>
        </div>
      </div>

      {e.type === "photo" && e.photoUrl && (
        <TimelinePhoto key={e.photoUrl} src={e.photoUrl} alt={e.title || "Фото"} />
      )}

      {e.type === "expense" ? (
        <div className="rounded-2xl bg-muted/50 border border-border p-4">
          <div className="text-3xl font-bold text-emerald-600 tabular-nums">
            {currencySymbol}
            {e.amount?.toFixed(2)}
          </div>
          {e.originalAmount && e.originalCurrency && (
            <div className="text-xs text-muted-foreground mt-0.5 tabular-nums">
              {e.originalAmount} {e.originalCurrency} в оригинале
            </div>
          )}
          {e.categoryLabel && <div className="text-xs text-muted-foreground mt-2">{e.categoryLabel}</div>}
        </div>
      ) : (
        <div className="space-y-2">
          <h3 className="text-lg font-bold leading-snug">{e.title}</h3>
          {e.categoryLabel && <div className="text-xs text-muted-foreground">{e.categoryLabel}</div>}
          {e.plannedDay != null && (
            <div className="text-xs text-muted-foreground">
              {e.plannedDay}-й день маршрута{e.meta ? ` · ${e.meta}` : ""}
            </div>
          )}
          {e.mood && <div className="text-sm">Настроение: {e.mood}</div>}
          {e.fullText && <p className="text-sm text-foreground/90 whitespace-pre-line leading-relaxed">{e.fullText}</p>}
          {e.address && <div className="text-xs text-muted-foreground">📍 {e.address}</div>}
        </div>
      )}

      <button
        type="button"
        onClick={onJump}
        disabled={!e.targetTab}
        className={cn(
          "w-full min-h-11 rounded-xl text-sm font-medium flex items-center justify-center gap-1.5 active:scale-[0.98] transition-transform focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1",
          e.targetTab ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
        )}
      >
        {e.targetTab ? <>{TYPE_META[e.type].cta} <ChevronRight className="size-4" aria-hidden="true" /></> : "Событие состава поездки"}
      </button>
    </div>
  );
}
