"use client";

import { keepPreviousData, queryOptions, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useTripStore, type TripTab } from "@/lib/trip-store";
import { TabVisit, type Visits } from "@/components/trip/tab-memory";
import { SharedIdea } from "@/components/trip/shared-idea";
import { useClientHealth } from "@/hooks/trip/use-client-health";
import { AppShell } from "@/components/trip/app-shell";
import { InfoPanel } from "@/components/trip/info";
import { OfflineMapTab } from "@/components/trip/info/OfflineMapTab";
import { useIsOnline } from "@/hooks/use-is-online";
import { Dashboard } from "@/components/trip/dashboard";
import { DashboardSkeleton } from "@/components/trip/dashboard/DashboardSkeleton";
import { SessionError } from "@/components/auth/session-error";
import { useRouter } from "next/navigation";
import { memo, useCallback, useEffect, useLayoutEffect, useState, type ComponentType } from "react";
import { useAuth } from "@/hooks/use-auth";
import { getTripId, setTripId, useCurrentTripId } from "@/hooks/trip/trip-id";
import { tripOptions } from "@/hooks/trip/use-trip";
import { routeOptions } from "@/hooks/trip/use-route";
import { tripListOptions } from "@/components/trip/trip-switcher";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { uploadExpenses, pendingExpenses, rejectedExpense } from "@/lib/budget/offline-expenses";
import { finishLaunch } from "@/lib/launch-fetch";
import { routeTabs } from "./launch-script";
import { boardOptions } from "@/hooks/trip/use-board";
import { expensesOptions } from "@/hooks/trip/use-expenses";
import { foodsOptions } from "@/hooks/trip/use-foods";
import { journalOptions } from "@/hooks/trip/use-journal";
import { lodgingsOptions } from "@/hooks/trip/use-lodgings";
import { photosOptions } from "@/hooks/trip/use-photos";
import { phrasesOptions } from "@/hooks/trip/use-phrases";

// Код вкладки хранится отдельно от данных поездки. Предзагрузка и открытие
// используют один запрос. Повторный вход не ждёт ещё один import() и спиннер.
type TabModule = { key: TripTab; View: ComponentType<{ active?: boolean }> };
const loaders = {
  timeline: () => import("@/components/trip/timeline").then(m => m.Timeline),
  itinerary: () => import("@/components/trip/itinerary").then(m => m.Itinerary),
  lodging: () => import("@/components/trip/lodging").then(m => m.LodgingTab),
  gallery: () => import("@/components/trip/gallery").then(m => m.Gallery),
  budget: () => import("@/components/trip/budget").then(m => m.Budget),
  rest: () => import("@/components/trip/rest-chill").then(m => m.RestChill),
  journal: () => import("@/components/trip/journal").then(m => m.Journal),
  ai: () => import("@/components/trip/ai-summary").then(m => m.AISummary),
  phrases: () => import("@/components/trip/phrasebook").then(m => m.Phrasebook),
  weather: () => import("@/components/trip/weather-panel").then(m => m.WeatherPanel),
  food: () => import("@/components/trip/food-guide").then(m => m.FoodGuide),
  achievements: () => import("@/components/trip/achievements").then(m => m.Achievements),
  board: () => import("@/components/trip/board").then(m => m.Board),
  map: () => import("@/components/trip/trip-map").then(m => m.default),
  dashboard: () => Dashboard,
  info: () => InfoPanel,
  // У старых сессий могла сохраниться удалённая вкладка.
  transport: () => Dashboard,
} satisfies Record<TripTab, () => TabModule["View"] | Promise<TabModule["View"]>>;

function tabOptions(key: TripTab) {
  return queryOptions<TabModule>({
    queryKey: ["tab-code", key],
    queryFn: async () => ({ key, View: await loaders[key]() }),
    initialData: key === "dashboard" || key === "info" ? { key, View: loaders[key]() } : undefined,
    // Обзор и справка уже в оболочке. Остальные чанки могут быть в кэше SW без сети.
    networkMode: "always",
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
  });
}

function warmTab(client: QueryClient, key: TripTab) {
  if (key === "dashboard" || key === "info") return;
  const network = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (navigator.onLine && !network?.saveData && !/2g/.test(network?.effectiveType ?? "")) {
    void client.prefetchQuery(tabOptions(key));
  }
}

// Запрашиваем данные только после выбора раздела, параллельно с его кодом.
// Наведение подгружает только JS. Ключи и проверка ответов общие с хуками экранов.
function prefetchTabData(client: QueryClient, key: TripTab, tripId: string) {
  if (routeTabs.includes(key)) void client.prefetchQuery(routeOptions(tripId));
  switch (key) {
    case "food": void client.prefetchQuery(foodsOptions(tripId)); break;
    case "phrases": void client.prefetchQuery(phrasesOptions(tripId)); break;
    case "board": void client.prefetchQuery(boardOptions(tripId)); break;
    case "budget": void client.prefetchQuery(expensesOptions(tripId)); break;
    case "journal": void client.prefetchQuery(journalOptions(tripId)); break;
    case "gallery": void client.prefetchQuery(photosOptions(tripId)); break;
    case "lodging":
    case "itinerary": void client.prefetchQuery(lodgingsOptions(tripId)); break;
    case "timeline":
      void client.prefetchQuery(expensesOptions(tripId));
      void client.prefetchQuery(journalOptions(tripId));
      void client.prefetchQuery(photosOptions(tripId));
      void client.prefetchQuery(lodgingsOptions(tripId));
      break;
  }
}

// Не перерисовываем весь старый экран только ради индикатора загрузки.
const SectionView = memo(function SectionView({ View, active }: { View: TabModule["View"]; active?: boolean }) {
  return <View active={active} />;
});

function TripContent({ tripId }: { tripId: string }) {
  const client = useQueryClient();
  const activeTab = useTripStore((s) => s.activeTab);
  // Жизненный цикл ограничен парой пользователь + поездка. Учитываем и
  // восстановленную вкладку, когда setActiveTab вообще не вызывался.
  const [mapEverOpened, keepMap] = useState(false);
  const online = useIsOnline();
  // Сохраняем уже открытую карту и активную прогулку при кратком обрыве связи.
  // Для холодного запуска без сети данные маршрута в памяти недоступны.
  const savedMap = activeTab === "map" && !online &&
    (!mapEverOpened || !client.getQueryData(routeOptions(tripId).queryKey));
  const tab = useQuery({ ...tabOptions(savedMap ? "info" : activeTab), placeholderData: keepPreviousData });
  // Сохраняем вид карты после первого посещения. Подписка сама ничего не загружает.
  const MapView = useQuery({ ...tabOptions("map"), enabled: false }).data?.View;
  const shown = savedMap ? "map" : tab.data?.key;
  const View = tab.data?.View;
  const pending = tab.isPlaceholderData || tab.isPending;
  useClientHealth(shown, pending);
  if (shown === "map" && !savedMap && !mapEverOpened) keepMap(true);

  // Подписки первой открытой вкладки уже забрали свои ответы. Остатки
  // не должны пригодиться при возврате из другого раздела или после правок.
  useEffect(() => {
    if (!pending) queueMicrotask(finishLaunch);
  }, [pending]);

  useEffect(() => {
    if (pending && tripId && navigator.onLine) prefetchTabData(client, activeTab, tripId);
  }, [activeTab, client, pending, tripId]);

  const [visits] = useState<Visits>(() => new Map());
  useLayoutEffect(() => {
    if (shown === "map") window.scrollTo({ top: 0, behavior: "instant" });
  }, [shown]);

  return (
    <>
      {tripId && <SharedIdea tripId={tripId} />}
      {pending && (
        <div className="tab-progress" role="status" aria-label="Загрузка раздела" />
      )}
      <div inert={pending} aria-busy={pending}>
        {savedMap && <OfflineMapTab />}
        {(mapEverOpened || (shown === "map" && !savedMap)) && MapView && (
          <div className={cn((shown !== "map" || savedMap) && "hidden")} aria-hidden={shown !== "map" || savedMap}>
            <SectionView View={MapView} active={shown === "map" && !savedMap} />
          </div>
        )}
        {shown && shown !== "map" && View && (
          <div className="trip-tab" data-section={shown} key={shown}>
            <TabVisit tab={shown} visits={visits}><SectionView View={View} /></TabVisit>
          </div>
        )}
      </div>
      {!View && (tab.isError ? (
        <section className="py-12 text-center space-y-3" role="alert">
          <h1 className="text-xl font-semibold">Не удалось открыть раздел</h1>
          <p className="text-sm text-muted-foreground">Проверьте подключение и повторите попытку. Сохранённая справка доступна без сети.</p>
          <div className="flex flex-wrap justify-center gap-2">
            <button type="button" className="min-h-11 rounded-xl bg-primary px-4 font-medium text-primary-foreground" onClick={() => void tab.refetch()}>Повторить</button>
            <button type="button" className="min-h-11 rounded-xl border px-4 font-medium" onClick={() => useTripStore.getState().setActiveTab("info")}>Справка</button>
          </div>
        </section>
      ) : <DashboardSkeleton />)}
    </>
  );
}

// Если данные уже пришли, отдаём их React вместе с сессией. Так шапка
// не меняет ширину после появления счётчиков и приглашения. Укладываемся
// в один кадр при 60 Гц, не блокируем навигацию при медленном ответе.
function primeLaunch(client: QueryClient, userId: string) {
  const launch = window.__tripLaunch;
  if (!launch?.has("/api/trips")) return;
  const prepare = client.fetchQuery(tripListOptions(userId)).then(async (trips) => {
    if (window.__tripLaunch !== launch || !trips.length || useTripStore.getState().pendingTripId) return;
    const selected = getTripId();
    const id = trips.find(entry => entry.id === selected)?.id ?? trips[0].id;
    if (id !== selected) setTripId(id);
    const summary = client.prefetchQuery(tripOptions(id));
    const tab = useTripStore.getState().activeTab;
    if (routeTabs.includes(tab)) {
      await Promise.all([summary, client.prefetchQuery(routeOptions(id))]);
    } else {
      await summary;
    }
  }).catch(() => {
    // Ошибку списка показывает TripListError с кнопкой повтора.
  });
  return Promise.race([prepare, new Promise<void>(resolve => setTimeout(resolve, 16))]);
}

export function MainApp() {
  const client = useQueryClient();
  const router = useRouter();
  useLayoutEffect(() => {
    const search = window.location.search;
    const store = useTripStore.getState();
    const dayLink = /^\?day=[1-9]\d{0,4}$/.test(search);
    // Вне сети ленивые вкладки и API могут быть недоступны. «В дорогу»
    // входит в основную сборку и читает номер дня из ссылки на сохранённый план.
    if (search === "?tab=map") {
      store.setActiveTab("map");
      window.history.replaceState(window.history.state, "", "/" + window.location.hash);
      return;
    }
    if (!navigator.onLine && (dayLink || (!search && store.activeTab !== "dashboard" && store.activeTab !== "map"))) {
      store.setActiveTab("info");
      return;
    }
    if (search !== "?tab=info" && search !== "?tab=itinerary") return;
    // После запуска ярлык отработал. Перезагрузка уже должна помнить текущую вкладку.
    useTripStore.getState().setActiveTab(search === "?tab=info" || !navigator.onLine ? "info" : "itinerary");
    window.history.replaceState(window.history.state, "", "/" + window.location.hash);
  }, []);
  // Пока проверяется сессия, разрешено греть только код выбранного экрана.
  useLayoutEffect(() => {
    warmTab(client, useTripStore.getState().activeTab);
  }, [client]);
  const { data: session, status, sessionError, retrySession } = useAuth(primeLaunch);
  const tripId = useCurrentTripId();

  const userId = session?.user?.id;
  useEffect(() => {
    if (!userId || !tripId || status !== "authenticated") return;
    let active = true;
    let running = false;
    const flush = async () => {
      if (running || !navigator.onLine || !pendingExpenses(userId, tripId).some(row => !rejectedExpense(row))) return;
      running = true;
      const sent = await uploadExpenses(userId, tripId);
      running = false;
      if (!active) return;
      if (sent) {
        void client.invalidateQueries({ queryKey: ["expenses", tripId] });
        void client.invalidateQueries({ queryKey: ["trip", tripId] });
        toast.success(`Отправлено трат · ${sent}`);
      }
      const remaining = pendingExpenses(userId, tripId);
      if (remaining.length) toast.error(remaining.some(rejectedExpense)
        ? "Проверьте отклонённые траты в разделе «Справка»."
        : "Остались неотправленные траты. Повторите в разделе «Справка».");
    };
    void flush();
    const events = ["online", "pageshow", "focus", "triptrek:sync-expenses"];
    events.forEach(event => window.addEventListener(event, flush));
    return () => {
      active = false;
      events.forEach(event => window.removeEventListener(event, flush));
    };
  }, [client, status, tripId, userId]);

  const prepareTab = useCallback((key: TripTab) => warmTab(client, key), [client]);
  useEffect(() => {
    if (sessionError || status === "unauthenticated") finishLaunch();
  }, [sessionError, status]);
  useEffect(() => finishLaunch, []);

  // При первой установке SW навигация и основные скрипты могли загрузиться до его запуска.
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || status !== "authenticated" ||
      !("serviceWorker" in navigator) || !navigator.onLine) return;
    let cancelled = false;
    void navigator.serviceWorker.ready.then(({ active }) => {
      if (cancelled || !active) return;
      const assets = performance.getEntriesByType("resource")
        .map((resource) => resource.name)
        .filter((name) => name.startsWith(location.origin + "/_next/static/"));
      active.postMessage({ type: "PREPARE_SHELL", assets });
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [status]);

  // Редирект только в useEffect (не во время рендера!)
  useEffect(() => {
    if (status === "unauthenticated") {
      router.replace("/login");
    }
  }, [status, router]);

  if (sessionError) return <SessionError onRetry={retrySession} />;

  if (status !== "authenticated" || !session?.user) {
    return (
      <div className="min-h-dvh bg-background" role="status" aria-label="Открываем поездки">
        <div className="h-[calc(107px+env(safe-area-inset-top))] border-b border-border bg-card/60" />
        <div className="mx-auto w-full max-w-7xl px-3 py-4 sm:px-4">
          <DashboardSkeleton />
        </div>
      </div>
    );
  }

  return (
    <AppShell onTabIntent={prepareTab}>
      {/* При смене аккаунта или поездки предыдущий экран нельзя даже временно
          показывать под новой шапкой. Состояние карты тоже принадлежит поездке. */}
      <TripContent tripId={tripId} key={`${session.user.id}:${tripId}`} />
    </AppShell>
  );
}
