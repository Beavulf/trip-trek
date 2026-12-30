"use client";

import { useIsOnline } from "@/hooks/use-is-online";
import { useHeaderDay } from "@/hooks/trip/use-header-day";
import { useTrip, useCurrentTripId } from "@/hooks/use-trip";
import { useTripStore, type TripTab } from "@/lib/trip-store";
import { cn, haptic } from "@/lib/utils";
import { useTripLook } from "@/hooks/trip/use-trip-look";
import { AnimatePresence, MotionConfig, useReducedMotion } from "framer-motion";
import {
  LayoutDashboard,
  ChevronLeft,
  ChevronRight,
  ListPlus,
  BedDouble,
  ListChecks,
  Map as MapIcon,
  Images,
  Wallet,
  Coffee,
  BookOpen,
  Info,
  Sparkles,
  Languages,
  CloudSun,
  UtensilsCrossed,
  Trophy,
  MessagesSquare,
  Rss,
  Plus,
  Moon,
  Sun,
  Monitor,
  Search,
  LayoutGrid,
  UserPlus,
  Share2,
  Crown,
  MoreHorizontal,
  MessageSquarePlus,
  Shield,
  UserRound,
  CircleHelp,
  GraduationCap,
} from "lucide-react";
import { memo, type ButtonHTMLAttributes, Fragment, useState, useEffect, useRef, useCallback, type ReactNode } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { MobileBottomSheet } from "./mobile-bottom-sheet";
import { closeThenNavigate } from "@/lib/back-stack";
import { useDialogA11y } from "@/hooks/use-dialog-a11y";
import { DashboardSkeleton } from "./dashboard/DashboardSkeleton";
import { useTheme } from "next-themes";
import { useAuth as useSession } from "@/hooks/use-auth";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useWebSocket } from "@/hooks/use-websocket";
import { GlobalSearch } from "./global-search";
import { TripListError, TripSwitcher, useTripList } from "./trip-switcher";
import { NotificationsBell } from "./notifications-bell";
import { PWAUpdateNotification } from "./pwa-update";
import { deferredSheet } from "./deferred-sheet";
import { TripHelp } from "./onboarding/trip-help";
import { toast } from "sonner";
import { useTourStore } from "@/lib/tour-store";
import { useAdminFeedbackCount } from "@/hooks/use-admin-stats";
import { useFeedbackUnread } from "@/hooks/use-feedback";
import { startUploadQueue } from "@/lib/upload-queue/browser";
import { FabUploadRing, UploadTray } from "./upload/UploadTray";
import { formatTripDate } from "@/lib/trip-days";
import { useReportTimeZone } from "@/hooks/use-report-time-zone";
import { usePullToRefresh } from "@/hooks/use-pull-to-refresh";
import { invalidateRouteData } from "@/lib/query-keys";
import { PullRefreshIndicator } from "./pull-refresh-indicator";

// Оверлеи, открываемые действием юзера, грузим по требованию — в первичном
// бандле им делать нечего (аудит 2026-09-13: qrcode/react в InviteFriends,
// exifar-цепочка в QuickAddSheet и т.д.)
const QuickAddSheet = deferredSheet("quick", () => import("./quick-add").then((m) => m.QuickAddSheet));
const TripInfoSheet = deferredSheet("trip-info", () => import("./trip-info-sheet").then((m) => m.TripInfoSheet));
const PremiumModal = dynamic(() => import("./premium-modal").then((m) => m.PremiumModal), { ssr: false });
const InviteFriends = dynamic(() => import("./invite-friends").then((m) => m.InviteFriends), { ssr: false });
const ShareCard = dynamic(() => import("./share-card").then((m) => m.ShareCard), { ssr: false });
const FeedbackSheet = dynamic(() => import("./feedback/feedback-sheet").then((m) => m.FeedbackSheet), { ssr: false });

// Вкладки в одной рейке читались как сплошная лента — группируем по смыслу,
// между группами рисуется тонкий разделитель (порядок нигде больше не используется).
const TABS = [
  // Планирование
  { key: "dashboard", label: "Обзор", icon: LayoutDashboard, group: "plan" },
  { key: "itinerary", label: "Маршрут", icon: ListChecks, group: "plan" },
  { key: "lodging", label: "Жильё", icon: BedDouble, group: "plan" },
  { key: "map", label: "Карта", icon: MapIcon, group: "plan" },
  { key: "budget", label: "Бюджет", icon: Wallet, group: "plan" },
  // Воспоминания
  { key: "timeline", label: "Лента", icon: Rss, group: "memories" },
  { key: "gallery", label: "Галерея", icon: Images, group: "memories" },
  { key: "journal", label: "Дневник", icon: BookOpen, group: "memories" },
  { key: "achievements", label: "Награды", icon: Trophy, group: "memories" },
  // В поездке
  { key: "food", label: "Еда", icon: UtensilsCrossed, group: "onroad" },
  { key: "rest", label: "Отдых", icon: Coffee, group: "onroad" },
  { key: "weather", label: "Погода", icon: CloudSun, group: "onroad" },
  { key: "phrases", label: "Фразы", icon: Languages, group: "onroad" },
  { key: "ai", label: "ИИ-помощник", icon: Sparkles, group: "onroad" },
  // Вместе
  { key: "board", label: "Чат", icon: MessagesSquare, group: "together" },
  { key: "info", label: "Справка", icon: Info, group: "together" },
] as const;

export function AppShell({ children, onTabIntent }: { children: ReactNode; onTabIntent: (key: TripTab) => void }) {
  const router = useRouter();
  // Шит быстрого добавления в сторе: его открывают и тосты («Вернуть»), и плашка загрузки
  const quickOpen = useTripStore((s) => s.quickAddOpen);
  const setQuickOpen = useTripStore((s) => s.setQuickAddOpen);
  const feedbackOpen = useTripStore((s) => s.feedbackOpen);
  const feedbackId = useTripStore((s) => s.feedbackId);
  const openFeedback = useTripStore((s) => s.openFeedback);
  const setFeedbackOpen = useTripStore((s) => s.setFeedbackOpen);
  const qc = useQueryClient();
  // Pull-to-refresh: тянешь вниз от верхнего края — перечитываем данные обзора
  // (маршрут/поездка, траты, фото); неактивные вкладки помечаются устаревшими
  // и сами перечитаются при заходе
  const refreshOnPull = useCallback(async () => {
    invalidateRouteData(qc);
    await qc.invalidateQueries({ queryKey: ["expenses"] });
    await qc.invalidateQueries({ queryKey: ["photos"] });
  }, [qc]);
  const { phase, distance } = usePullToRefresh(refreshOnPull);
  const [searchOpen, setSearchOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [premiumOpen, setPremiumOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const { data: session } = useSession();
  useReportTimeZone(session?.user?.id);
  const isPremium = !!session?.user?.isPremium;
  const list = useTripList(session?.user?.id);
  const tripId = useCurrentTripId();
  const choosingTrip = !tripId && (!list.data || list.data.length > 0);
  const listFailed = !list.data && (list.isError || list.isPaused);
  const isAdmin = session?.user?.isAdmin === true;
  // Бейдж новых отзывов для админа (неадминам эндпоинт недоступен — не опрашиваем)
  const { data: feedbackNew = 0 } = useAdminFeedbackCount(isAdmin);
  // Непрочитанные ответы на мои обращения: точка у «Обратной связи»
  const { data: feedbackUnread = 0 } = useFeedbackUnread(!!session?.user);
  // «?»: тур текущей вкладки (у каждой вкладки он есть); Центр обучения — из меню «Ещё» и «Первых шагов»
  const openTour = useTourStore((s) => s.openTour);
  const setCenterOpen = useTourStore((s) => s.setCenterOpen);
  const openTabHelp = async () => {
    const tab = useTripStore.getState().activeTab;
    try {
      const { tourForTab } = await import("@/lib/onboarding");
      if (tab !== useTripStore.getState().activeTab) return;
      const def = tourForTab(tab);
      if (def) openTour(def.id);
      else setCenterOpen(true);
    } catch {
      toast.error("Не удалось загрузить подсказки. Проверьте подключение и повторите.");
    }
  };
  // Ссылка из пуша/уведомления «/?feedback=<id>»: открыть обращение и убрать параметр из адреса
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("feedback");
    if (!id) return;
    openFeedback(id);
    const url = new URL(window.location.href);
    url.searchParams.delete("feedback");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  }, [openFeedback]);
  const online = useIsOnline();
  const summary = useTrip();
  const tripLoading = summary.isLoading;
  const denied = summary.error && "status" in summary.error && [401, 403, 404].includes(Number(summary.error.status));
  const trip = denied ? undefined : summary.data;
  // Полномочие выдаёт сервер вместе с кодом. Зрителям приглашения недоступны.
  const myRole = trip?.participants.find(
    (p) => p.id === (session?.user as { id?: string } | undefined)?.id
  )?.role;
  const canInvite = !!trip?.settings.inviteCode && !!myRole && myRole !== "viewer";
  // Зритель — read-only: FAB быстрых добавлений ему не нужен (API всё равно 403)
  const canEdit = myRole === "owner" || myRole === "member";
  const headerRef = useRef<HTMLElement>(null);
  useWebSocket(trip?.settings.tripId || "");

  // Фоновая очередь загрузки фото: поднимается с входом пользователя, доотправляет то, что не
  // успело уйти до закрытия приложения, и держит связь с жизненным циклом страницы (сворачивание,
  // сеть). Живёт в оболочке, а не в шите — закрытие шита загрузку не трогает
  const { look } = useTripLook();
  const sessionUserId = (session?.user as { id?: string } | undefined)?.id;
  useEffect(() => {
    if (!sessionUserId) return;
    return startUploadQueue(qc, sessionUserId);
  }, [qc, sessionUserId]);

  // Реальная высота липкого хедера — в CSS-переменную: её используют
  // sticky-элементы контента (линейка дней и т.п.) вместо захардкоженных пикселей
  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const sync = () =>
      document.documentElement.style.setProperty("--header-h", `${Math.round(el.getBoundingClientRect().height)}px`);
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        setSearchOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  // Hero «Обзора» открывает приглашение через событие (состояние шапки сюда не тащим)
  useEffect(() => {
    const openInvite = () => setInviteOpen(true);
    window.addEventListener("triptrek-open-invite", openInvite);
    return () => window.removeEventListener("triptrek-open-invite", openInvite);
  }, []);

  // «Загрузка…» — только пока запрос реально идёт; без поездки пишем как есть,
  // иначе новый юзер вечно видит «загрузку» и думает, что что-то сломалось.
  // До старта currentDayNumber = 0 — дата вылета вместо «День 0».
  const startLine = trip
    ? `Старт ${formatTripDate(trip.settings.startDate)}`
    : null;
  const shownDay = useHeaderDay(trip);
  const shownCity = trip?.days.find(d => d.dayNumber === shownDay)?.city;
  const dayLine = trip
    ? shownDay < 1
      ? startLine
      : `День ${shownDay}/${trip.settings.totalDays}${shownCity ? ` · ${shownCity}` : ""}`
    : !online || summary.isPaused || list.isPaused
      ? "без сети"
      : tripLoading || choosingTrip
        ? listFailed ? "нет связи" : "загрузка…"
        : "нет активной поездки";

  return (
    <MotionConfig reducedMotion={look.calm ? "always" : "user"}>
    <div data-landscape={look.landscape} data-calm={look.calm} className="trip-shell min-h-dvh flex flex-col bg-background relative">
      <div
        className="fixed inset-0 pointer-events-none opacity-[0.03]"
        style={{
          backgroundImage:
            "radial-gradient(circle at 20% 0%, var(--primary) 0%, transparent 50%), radial-gradient(circle at 80% 100%, #8b5cf6 0%, transparent 50%)",
        }}
      />

      <header ref={headerRef} className="sticky top-0 z-40 bg-card border-b border-border/80 pt-safe">
        <div className="mx-auto max-w-7xl px-3 sm:px-4 h-14 flex items-center gap-1.5 sm:gap-3">
          <div className="hidden min-[440px]:flex items-center gap-2 shrink-0">
            <div className="size-9 rounded-xl bg-[url('/icon-192.png')] bg-cover" aria-hidden />
            <div className="hidden lg:block">
              <div className="font-bold text-base leading-tight">TripTrek</div>
              <div className="max-w-48 text-xs text-muted-foreground truncate">{dayLine}</div>
            </div>
          </div>

          <div className="flex-1 min-w-0 flex justify-start">
            <TripSwitcher list={list} />
          </div>

          <div className="flex items-center gap-0.5 sm:gap-1">
            <Link href="/split" className="hidden md:inline-flex items-center gap-2 min-h-11 px-3 rounded-xl text-sm font-medium hover:bg-accent transition-colors">
              <Wallet className="size-4 text-emerald-500" aria-hidden /> Сочтёмся
            </Link>
            {canInvite && (
              <button type="button" onClick={() => setInviteOpen(true)} className="hidden lg:inline-flex items-center gap-2 min-h-11 px-3 rounded-xl text-sm font-medium hover:bg-accent transition-colors">
                <UserPlus className="size-4" aria-hidden /> Пригласить друзей
              </button>
            )}
            <HeaderIconBtn onClick={() => setSearchOpen(true)} label="Поиск" large>
              <Search className="size-5" />
            </HeaderIconBtn>
            <HeaderIconBtn onClick={openTabHelp} label="Подсказки раздела" className="hidden md:grid" large>
              <CircleHelp className="size-5" />
            </HeaderIconBtn>
            <NotificationsBell authed={!!session?.user} large />
            <div className="relative">
              <HeaderIconBtn
                onClick={() => setMoreOpen((v) => !v)}
                label="Ещё"
                large
                aria-expanded={moreOpen}
              >
                <MoreHorizontal className="size-5" />
              </HeaderIconBtn>
              {(feedbackNew > 0 || feedbackUnread > 0) && (
                <span
                  className={cn(
                    "absolute -top-0.5 -right-0.5 size-2.5 rounded-full ring-2 ring-background pointer-events-none",
                    feedbackNew > 0 ? "bg-amber-500" : "bg-primary"
                  )}
                  aria-hidden
                />
              )}
              <MobileMoreSheet open={moreOpen}
                isPremium={!!isPremium}
                isAdmin={isAdmin}
                feedbackNew={feedbackNew}
                feedbackUnread={feedbackUnread}
                canInvite={canInvite}
                onClose={() => setMoreOpen(false)}
                onPremium={() => setPremiumOpen(true)}
                onInvite={() => setInviteOpen(true)}
                onShare={() => setShareOpen(true)}
                onReportBug={() => openFeedback()}
                onAdmin={() => router.push("/admin")}
                onTripInfo={() => setInfoOpen(true)}
                onSplit={() => router.push("/split")}
                onTabHelp={openTabHelp}
                onTourCenter={() => setCenterOpen(true)}
              />
            </div>
            <ParticipantAvatars large />
          </div>
        </div>

        <TripNavigation trip={trip} canEdit={canEdit} onTabIntent={onTabIntent} />
      </header>

      {/* PTR-пилюля: между шапкой и контентом, поверх — fixed и pointer-events-none */}
      <PullRefreshIndicator phase={phase} distance={distance} />

      <main className="flex-1 mx-auto w-full max-w-7xl px-3 sm:px-4 py-4 pb-8 sm:pb-10 relative z-0">
        {denied ? (
          <div className="space-y-3 py-12 text-center" role="alert">
            <h1 className="text-xl font-semibold">Поездка недоступна</h1>
            <p className="text-sm text-muted-foreground">Проверьте доступ или выберите другую поездку.</p>
            <button type="button" className="min-h-11 rounded-xl bg-primary px-4 font-medium text-primary-foreground"
              onClick={() => { void summary.refetch(); void list.refetch(); }}>Повторить</button>
          </div>
        ) : choosingTrip
          ? listFailed ? <TripListError retry={() => void list.refetch()} /> : <DashboardSkeleton />
          : children}
      </main>

      {!tripLoading && !choosingTrip && (
        <footer className="mt-auto border-t border-border bg-card/30 pb-safe">
          <div className="mx-auto max-w-7xl px-4 py-3 flex items-center justify-center gap-2 text-[11px] text-muted-foreground">
            <span className="font-medium">TripTrek</span>
            {trip ? (
              <>
                <span className="opacity-40">·</span>
                <span className="truncate max-w-[60vw]">{trip.settings.title}</span>
                <span className="opacity-40">·</span>
                <span>{trip.settings.totalDays} дн.</span>
              </>
            ) : (
              <>
                <span className="opacity-40">·</span>
                <span>планируй путешествия легко</span>
              </>
            )}
          </div>
        </footer>
      )}

      {/* После первого открытия не размонтируем форму до завершения анимации. */}
      {canEdit && <QuickAddSheet key={tripId} open={quickOpen} onOpenChange={setQuickOpen} />}
      <UploadTray />
      <GlobalSearch key={`${sessionUserId}:${tripId}`} open={searchOpen} onOpenChange={setSearchOpen} />
      <AnimatePresence>{inviteOpen && <InviteFriends key="invite" open onOpenChange={setInviteOpen} />}</AnimatePresence>
      <TripInfoSheet
        key={tripId}
        open={infoOpen}
        onOpenChange={setInfoOpen}
        onInvite={() => setInviteOpen(true)}
        onShare={() => setShareOpen(true)}
      />
      <AnimatePresence>
        {shareOpen && <ShareCard key="share" open onOpenChange={setShareOpen} />}
        {premiumOpen && <PremiumModal key="premium" open onOpenChange={setPremiumOpen} />}
        {feedbackOpen && <FeedbackSheet key={feedbackId ?? "new"} open initialId={feedbackId} onOpenChange={setFeedbackOpen} />}
      </AnimatePresence>
      {/* Обучение: знакомство при первом входе, туры вкладок, Центр обучения */}
      {!denied && !choosingTrip && (
        <TripHelp key={sessionUserId} auto={!session?.user?.onboardingState?.hintsOff && (!tripId || !!trip)} />
      )}
      <PWAUpdateNotification />
    </div>
    </MotionConfig>
  );
}

type Intent = (key: TripTab) => void;

// На переключение реагируют полоса разделов и сам экран. Колокольчик,
// список поездок и формы не зависят от выбранного раздела.
const TripNavigation = memo(function TripNavigation({ trip, canEdit, onTabIntent }: {
  trip: ReturnType<typeof useTrip>["data"];
  canEdit: boolean;
  onTabIntent: Intent;
}) {
  // Наведение мышью и клавиатура дают фору до нажатия. Перелистывание
  // ленты на сенсорном экране не должно загружать все вкладки под пальцем.
  const intentTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelIntent = useCallback(() => {
    if (intentTimer.current) clearTimeout(intentTimer.current);
  }, []);
  useEffect(() => cancelIntent, [cancelIntent]);
  const prepare = useCallback((key: TripTab) => ({
    onPointerEnter: (event: React.PointerEvent) => {
      if (event.pointerType !== "mouse" || event.buttons !== 0) return;
      cancelIntent();
      intentTimer.current = setTimeout(() => onTabIntent(key), 90);
    },
    onPointerLeave: cancelIntent,
    onFocus: (event: React.FocusEvent) => {
      if (event.currentTarget.matches(":focus-visible")) onTabIntent(key);
    },
    onPointerDown: () => { cancelIntent(); onTabIntent(key); },
  }), [cancelIntent, onTabIntent]);
  const [sectionsOpen, setSectionsOpen] = useState(false);
  const sectionsRef = useDialogA11y(sectionsOpen, () => setSectionsOpen(false));
  const reduceMotion = useReducedMotion();
  const activeTab = useTripStore((s) => s.activeTab);
  const setActiveTab = useTripStore((s) => s.setActiveTab);
  const summaryLoaded = !!trip;
  const setQuickOpen = useTripStore((s) => s.setQuickAddOpen);
  // На «Бюджете» FAB работает на вкладку: сразу полная форма траты (быстрая не умеет «кто заплатил»)
  const onBudgetTab = activeTab === "budget";
  // Без загруженной поездки форме вкладки не на что опираться: «+» работает как везде
  const fabOpensBudget = onBudgetTab && !!trip;
  const setBudgetAddOpen = useTripStore((s) => s.setBudgetAddOpen);
  const tabScrollRef = useRef<HTMLDivElement>(null);
  const scrollTabs = (direction: 1 | -1) => {
    const rail = tabScrollRef.current;
    if (rail) rail.scrollBy({ left: direction * rail.clientWidth * 0.75, behavior: reduceMotion ? "instant" : "smooth" });
  };

  // Не увозим уже видимую кнопку из-под пальца. При открытии через меню
  // или из карточки прокручиваем только саму рейку, не всю страницу.
  useEffect(() => {
    const rail = tabScrollRef.current;
    if (!rail) return;
    const reveal = () => {
      const btn = rail.querySelector<HTMLElement>('[aria-current="page"]');
      if (!btn) return;
      const r = rail.getBoundingClientRect();
      const b = btn.getBoundingClientRect();
      if (b.left >= r.left && b.right <= r.right - 8) return;
      rail.scrollBy({ left: b.left + b.width / 2 - r.left - r.width / 2, behavior: reduceMotion ? "instant" : "smooth" });
    };
    // Маска и стрелки меняются без перерисовки содержимого при каждом движении.
    const edges = () => {
      const nav = rail.parentElement;
      if (!nav) return;
      nav.toggleAttribute("data-start", rail.scrollLeft <= 1);
      nav.toggleAttribute("data-end", rail.scrollLeft + rail.clientWidth >= rail.scrollWidth - 1);
    };
    const id = requestAnimationFrame(() => { reveal(); edges(); });
    const resize = new ResizeObserver(edges);
    resize.observe(rail);
    rail.addEventListener("scroll", edges, { passive: true });
    window.addEventListener("resize", reveal);
    return () => {
      cancelAnimationFrame(id);
      resize.disconnect();
      rail.removeEventListener("scroll", edges);
      window.removeEventListener("resize", reveal);
    };
  }, [activeTab, reduceMotion, summaryLoaded]);

  return (
    <>
      <nav aria-label="Разделы поездки" className="trip-nav mx-auto max-w-7xl px-2 sm:px-4 pb-1.5 relative flex gap-1 items-center">
        <button type="button" className="rail-prev hidden lg:grid place-items-center h-11 w-8 shrink-0 rounded-lg text-muted-foreground hover:bg-accent"
          aria-label="Предыдущие разделы" onClick={() => scrollTabs(-1)}>
          <ChevronLeft className="size-5" />
        </button>
        <div
          className="trip-rail flex flex-1 min-w-0 gap-1 overflow-x-auto no-scrollbar pr-1"
          ref={tabScrollRef}
        >
          {TABS.map((t, i) => {
            return (
              <Fragment key={t.key}>
                {i > 0 && TABS[i - 1].group !== t.group && (
                  <span aria-hidden="true" className="shrink-0 self-center w-px h-5 mx-1 bg-border" />
                )}
                <TabButton t={t} active={activeTab === t.key} badge={getTabBadge(t.key, trip)}
                  prepare={prepare} reduceMotion={!!reduceMotion} />
              </Fragment>
            );
          })}
        </div>
        <button type="button" className="rail-next hidden lg:grid place-items-center h-11 w-8 shrink-0 rounded-lg text-muted-foreground hover:bg-accent"
          aria-label="Следующие разделы" onClick={() => scrollTabs(1)}>
          <ChevronRight className="size-5" />
        </button>
        <button type="button" title="Все разделы" aria-label="Все разделы" aria-expanded={sectionsOpen} aria-haspopup="dialog"
          onClick={() => setSectionsOpen(true)}
          data-active={!(["dashboard", "itinerary", "map"] as TripTab[]).includes(activeTab)}
          className="dock-all shrink-0 flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-xl bg-secondary sm:px-3 text-sm font-medium hover:bg-accent">
          <LayoutGrid className="size-5" aria-hidden />
          <span className="hidden sm:inline">Все разделы</span>
          <span className="dock-label" aria-hidden>Разделы</span>
        </button>
        {/* Рядом с разделами кнопка всегда доступна и не перекрывает
            маршрут, суммы и кнопки в правом нижнем углу. */}
        {trip && canEdit && (
          <button type="button"
            onClick={() => (fabOpensBudget ? setBudgetAddOpen(true) : setQuickOpen(true))}
            onPointerDown={() => {
              if (fabOpensBudget) return;
              void import("./quick-add").catch(() => undefined);
              void import("./quick-add/PhotoForm").catch(() => undefined);
              void import("exifr").catch(() => undefined);
            }}
            className="dock-add relative grid size-11 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 active:scale-95"
            title={fabOpensBudget ? "Добавить трату" : "Добавить фото, трату или заметку"}
            aria-label={fabOpensBudget ? "Добавить трату" : "Быстрое добавление"}
            aria-haspopup="dialog"
          >
            <FabUploadRing />
            {activeTab === "map" ? <ListPlus className="size-6" /> : <Plus className="size-6" strokeWidth={2.5} />}
          </button>
        )}
      </nav>
      <MobileBottomSheet open={sectionsOpen} onOpenChange={setSectionsOpen} panelRef={sectionsRef}
        role="dialog" ariaLabel="Все разделы" title="Все разделы" maxWidthClass="sm:max-w-xl" contentClassName="space-y-4">
        {([["plan", "План поездки"], ["together", "Общение и справка"], ["onroad", "В пути"], ["memories", "Впечатления"]] as const).map(([group, title]) => (
          <section key={group}>
            <h3 className="mb-1 px-2 text-xs font-semibold text-muted-foreground">{title}</h3>
            <div className="grid grid-cols-2 gap-1 sm:grid-cols-3">
              {TABS.filter((tab) => tab.group === group).map(({ key, label, icon: Icon }) => (
                <button key={key} type="button" aria-current={key === activeTab ? "page" : undefined}
                  {...prepare(key)}
                  onClick={() => closeThenNavigate(true, () => setSectionsOpen(false), () => setActiveTab(key, true))}
                  className={cn("flex items-center gap-2 rounded-xl px-2 min-h-11 text-sm font-medium text-left hover:bg-accent", key === activeTab && "bg-primary/10 text-primary")}>
                  <Icon aria-hidden className="size-4 shrink-0" />
                  {label}
                </button>
              ))}
            </div>
          </section>
        ))}
      </MobileBottomSheet>
    </>
  );
});

const TabButton = memo(function TabButton({ t, active, badge, prepare, reduceMotion }: {
  t: (typeof TABS)[number];
  active: boolean;
  badge: number | null;
  prepare: (key: TripTab) => ButtonHTMLAttributes<HTMLButtonElement>;
  reduceMotion: boolean;
}) {
  const Icon = t.icon;
  return (
    <button
      type="button"
      data-tab={t.key}
      {...prepare(t.key)}
      aria-current={active ? "page" : undefined}
      onClick={() => {
        if (!active) {
          haptic(10);
          useTripStore.getState().setActiveTab(t.key, true);
        } else {
          window.scrollTo({ top: 0, behavior: reduceMotion ? "instant" : "smooth" });
        }
      }}
      className={cn(
        // transition-colors, не transition-all: чипы скроллятся в рейке,
        // и all тянет за собой layout-свойства — дешевле красить цвет,
        // а scale нажатия оставить мгновенным
        "relative flex items-center gap-1.5 px-2 sm:px-3 min-h-11 rounded-xl text-sm font-medium whitespace-nowrap transition-colors duration-100 active:scale-95 shrink-0",
        active
          ? "bg-primary text-primary-foreground"
          : "text-muted-foreground hover:text-foreground hover:bg-accent/60"
      )}
    >
      <Icon className={cn("size-4 relative z-10", active && "scale-110")} />
      <span className="relative z-10">{t.label}</span>
      {badge !== null && (
        <span
          className={cn(
            "relative z-10 ml-0.5 min-w-4 h-4 px-1 rounded-full text-[10px] font-bold grid place-items-center",
            active ? "bg-black/10 text-primary-foreground" : "bg-primary/15 text-primary"
          )}
        >
          {badge}
        </span>
      )}
    </button>
  );
});

function MobileMoreSheet({
  open,
  isPremium,
  isAdmin,
  feedbackNew,
  feedbackUnread,
  canInvite,
  onClose,
  onPremium,
  onInvite,
  onShare,
  onReportBug,
  onAdmin,
  onTripInfo,
  onSplit,
  onTabHelp,
  onTourCenter,
}: {
  open: boolean;
  isPremium: boolean;
  isAdmin: boolean;
  feedbackNew: number;
  feedbackUnread: number;
  canInvite: boolean;
  onClose: () => void;
  onPremium: () => void;
  onInvite: () => void;
  onShare: () => void;
  onReportBug: () => void;
  onAdmin: () => void;
  onTripInfo: () => void;
  onSplit: () => void;
  onTabHelp: () => void;
  onTourCenter: () => void;
}) {
  const { theme, setTheme } = useTheme();
  const panelRef = useDialogA11y(open, onClose);
  const themeOptions = [
    { value: "light", label: "Светлая", icon: Sun },
    { value: "dark", label: "Тёмная", icon: Moon },
    { value: "system", label: "Авто", icon: Monitor },
  ] as const;
  return (
    <MobileBottomSheet open={open} onOpenChange={(value) => { if (!value) onClose(); }}
      panelRef={panelRef} role="dialog" ariaLabel="Ещё" title="Ещё" maxWidthClass="sm:max-w-sm" contentClassName="p-2 sm:p-2">
      <div className="px-3 pt-1 pb-2">
        <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Тема</span>
        <div className="grid grid-cols-3 gap-1.5 mt-1.5 p-1 rounded-2xl bg-muted">
          {themeOptions.map((o) => {
            const Icon = o.icon;
            const active = (theme ?? "system") === o.value;
            return (
              <button
                key={o.value}
                type="button"
                onClick={() => setTheme(o.value)}
                className={cn(
                  "flex flex-col items-center justify-center gap-1 min-h-14 rounded-xl text-[11px] font-semibold transition-all",
                  active ? "bg-card shadow text-foreground" : "text-muted-foreground hover:text-foreground"
                )}
                aria-pressed={active}
              >
                <Icon className="size-4" />
                {o.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="p-2">
        <MoreItem
          icon={<Wallet className="size-4 text-emerald-500" />}
          label="Сочтёмся — общие траты"
          onClick={() => closeThenNavigate(open, onClose, onSplit)}
        />
        <MoreItem
          icon={<Info className="size-4" />}
          label="О поездке"
          onClick={() => {
            onClose();
            onTripInfo();
          }}
        />
        <MoreItem
          icon={<CircleHelp className="size-4" />}
          label="Подсказки этого раздела"
          onClick={() => {
            onClose();
            onTabHelp();
          }}
        />
        <MoreItem
          icon={<GraduationCap className="size-4" />}
          label="Все обучения"
          onClick={() => {
            onClose();
            onTourCenter();
          }}
        />
        <MoreItem
          icon={<MessageSquarePlus className="size-4" />}
          label={feedbackUnread > 0 ? "Обратная связь · новый ответ" : "Обратная связь"}
          onClick={() => {
            onClose();
            onReportBug();
          }}
        />
        {isAdmin && (
          <MoreItem
            icon={<Shield className="size-4" />}
            label={feedbackNew > 0 ? `Админ-панель · ${feedbackNew} нов.` : "Админ-панель"}
            onClick={() => closeThenNavigate(open, onClose, onAdmin)}
          />
        )}
        {canInvite && (
          <MoreItem
            icon={<UserPlus className="size-4" />}
            label="Пригласить друзей"
            onClick={() => {
              onClose();
              onInvite();
            }}
          />
        )}
        <MoreItem
          icon={<Share2 className="size-4" />}
          label="Карточка поездки"
          onClick={() => {
            onClose();
            onShare();
          }}
        />
        <MoreItem
          icon={<Crown className="size-4" />}
          label={isPremium ? "Premium активен ✓" : "Premium — больше лимитов"}
          onClick={() => {
            onClose();
            onPremium();
          }}
        />
      </div>
    </MobileBottomSheet>
  );
}

function HeaderIconBtn({
  children,
  onClick,
  label,
  className,
  large,
  ...rest
}: {
  children: ReactNode;
  onClick: () => void;
  label: string;
  className?: string;
  large?: boolean;
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={cn(
        "rounded-xl grid place-items-center text-foreground hover:bg-accent transition-colors shrink-0",
        large ? "size-11" : "size-9 sm:size-8",
        className
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

function MoreItem({
  icon,
  label,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full flex items-center gap-3 px-3 min-h-11 text-sm text-left hover:bg-accent transition-colors"
    >
      <span className="text-muted-foreground">{icon}</span>
      {label}
    </button>
  );
}

function ParticipantAvatars({ large }: { large?: boolean }) {
  const { data, isError } = useTrip();
  const trip = isError ? undefined : data;
  const setCurrentUserId = useTripStore((s) => s.setCurrentUserId);
  const { data: session } = useSession();
  const router = useRouter();

  const size = large ? "size-11" : "size-9 sm:size-8";
  const authedUser = session?.user;
  if (authedUser) {
    const current = trip?.participants.find((p) => p.id === (authedUser as { id?: string }).id);
    // Кнопка профиля — у авторизованного всегда: и пока поездки нет (новый юзер),
    // и если участник ещё не приехал в списке — иначе в профиль не попасть
    if (!current) {
      return (
        <button
          onClick={() => router.push("/profile")}
          title="Профиль"
          aria-label="Профиль"
          className={cn(size, "grid place-items-center rounded-full border-2 border-background bg-primary/15 text-primary ring-2 ring-primary shrink-0")}
        >
          <UserRound className={large ? "size-5" : "size-4"} />
        </button>
      );
    }
    return (
      <div className="flex items-center gap-1.5">
        <button
          onClick={() => router.push("/profile")}
          title={`${current.name} — профиль`}
          aria-label="Профиль"
          className={cn(size, "rounded-full grid place-items-center text-sm border-2 border-background ring-1 ring-border hover:ring-primary shrink-0")}
          style={{ background: current.color }}
        >
          <span>{current.emoji}</span>
        </button>
      </div>
    );
  }

  if (!trip) return null;
  const current = trip.participants.find((p) => p.id === trip.settings.currentUserId) || trip.participants[0];

  return (
    <div className="flex items-center -space-x-2">
      {trip.participants.map((p) => {
        const isCurrent = p.id === current?.id;
        return (
          <button
            key={p.id}
            onClick={() => setCurrentUserId(p.id)}
            title={p.name}
            className={cn(
              size,
              "rounded-full grid place-items-center text-sm border-2 transition-transform",
              isCurrent ? "border-background ring-2 ring-primary z-10" : "border-background opacity-70"
            )}
            style={{ background: p.color }}
          >
            <span>{p.emoji}</span>
          </button>
        );
      })}
    </div>
  );
}

function getTabBadge(key: string, trip: ReturnType<typeof useTrip>["data"]): number | null {
  if (!trip) return null;
  switch (key) {
    case "itinerary": {
      const unvisited = trip.totalPlaces - trip.visitedPlaces;
      return unvisited > 0 ? unvisited : null;
    }
    case "gallery":
      return trip.totalPhotos > 0 ? trip.totalPhotos : null;
    case "journal":
      return trip.totalJournals > 0 ? trip.totalJournals : null;
    default:
      return null;
  }
}
