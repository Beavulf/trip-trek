"use client";

import { Compass, RefreshCw, WifiOff } from "lucide-react";
import { useTrip, useCurrentTripId } from "@/hooks/use-trip";
import { useRouteDays } from "@/hooks/trip/use-route";
import { useIsOnline } from "@/hooks/use-is-online";
import { useAuth } from "@/hooks/use-auth";
import { useTodayKey } from "@/hooks/use-today-key";
import { useTripStore } from "@/lib/trip-store";
import { currencySymbol } from "@/lib/currencies";
import { calculateCurrentDayNumber } from "@/lib/trip-days";
import { DashboardHero } from "./DashboardHero";
import { FirstSteps } from "./FirstSteps";
import { DashboardStats } from "./DashboardStats";
import { NextPlaceWidget } from "./NextPlaceWidget";
import { DashboardSkeleton } from "./DashboardSkeleton";
import { DailyTip } from "./DashboardWidgets";
import { RouteRail } from "./RouteRail";
import { PlanChanges } from "./PlanChanges";
import { Tonight } from "./RoadActions";
import { TodayList } from "./TodayList";
import { TripFinale } from "./trip-finale";
import { overviewPeriod, pickNextStep, requiresFreshAccess } from "./dashboard-plan";

export function Dashboard() {
  const tripId = useCurrentTripId();
  const online = useIsOnline();
  const summary = useTrip();
  const route = useRouteDays();
  const { data: session } = useAuth();
  const today = useTodayKey();
  const setActiveTab = useTripStore((s) => s.setActiveTab);
  const setTripSwitcherOpen = useTripStore((s) => s.setTripSwitcherOpen);

  if (!tripId) {
    return (
      <section className="mx-auto max-w-md px-4 py-12 text-center sm:py-20">
        <Compass className="mx-auto size-11 text-primary" aria-hidden />
        <h1 className="mt-4 text-2xl font-bold tracking-tight">Куда поедем?</h1>
        <p className="mx-auto mt-2 max-w-xs text-sm leading-relaxed text-muted-foreground">
          Начните с пустого маршрута или выберите готовый шаблон. Если вас уже пригласили, введите код поездки.
        </p>
        <button
          type="button"
          onClick={() => setTripSwitcherOpen(true)}
          className="mt-5 min-h-11 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
        >
          Создать или присоединиться
        </button>
      </section>
    );
  }

  const trip = summary.data;
  const denied = requiresFreshAccess(summary.error) || requiresFreshAccess(route.error);
  const retry = () => {
    if (summary.isError || summary.isPaused || denied) void summary.refetch();
    if (route.isError || route.isPaused || denied) void route.refetch();
  };
  if (!denied && !trip && (!online || summary.isPaused)) {
    return (
      <section className="mx-auto max-w-md space-y-3 px-4 py-12 text-center">
        <WifiOff className="mx-auto size-9 text-muted-foreground" aria-hidden />
        <h1 className="text-xl font-semibold">Нет связи</h1>
        <p className="text-sm text-muted-foreground">Обзор обновится при подключении. В разделе «В дорогу» можно посмотреть материалы, сохранённые на этом устройстве.</p>
        <button type="button" aria-label="Справка и чек-лист" onClick={() => setActiveTab("info")} className="min-h-11 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground">В дорогу · Справка и чек-лист</button>
      </section>
    );
  }
  if (denied || (!trip && (summary.isError || summary.isPaused))) {
    return (
      <section className="mx-auto max-w-md space-y-3 px-4 py-12 text-center">
        <h1 className="text-xl font-semibold">{denied ? "Поездка недоступна" : "Не удалось загрузить обзор"}</h1>
        <p className="text-sm text-muted-foreground">
          {denied ? "Проверьте, остался ли у вас доступ, или выберите другую поездку." : "Проверьте подключение к интернету и попробуйте ещё раз."}
        </p>
        <div className="flex flex-wrap justify-center gap-2">
          <button type="button" onClick={retry} className="min-h-11 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground">Повторить</button>
          <button type="button" onClick={() => setTripSwitcherOpen(true)} className="min-h-11 rounded-xl border px-4 text-sm font-medium hover:bg-accent">Мои поездки</button>
        </div>
      </section>
    );
  }
  if (!trip) return <DashboardSkeleton />;

  const period = overviewPeriod(trip.settings, today, trip.trip?.status);
  const isAfter = period.phase === "after";
  const dayNumber = calculateCurrentDayNumber(trip.settings.startDate, trip.settings.totalDays);
  // Город, заголовок и погода уже доступны в сводке, их не нужно менять при догрузке мест.
  const day = period.phase === "during" ? trip.days.find((d) => d.dayNumber === dayNumber) : undefined;
  const todayRoute = day && route.data?.find((d) => d.dayNumber === dayNumber);
  const step = !isAfter && route.data ? pickNextStep(route.data, dayNumber) : null;
  const role = trip.participants.find((p) => p.id === session?.user?.id)?.role;
  const summaryFailed = summary.isError || summary.isPaused;
  const routeFailed = route.isError || route.isPaused;
  const canEdit = !summaryFailed && (role === "owner" || role === "member");
  const canInvite = !!role && !summaryFailed && !!(trip.trip?.inviteCode ?? trip.settings.inviteCode);
  const sym = currencySymbol(trip.settings.currency);

  // Маршрут читает ?day из адреса при монтировании. Старый выбор не должен затереть переход с Обзора.
  const openDay = (number: number | null) => {
    const url = new URL(window.location.href);
    if (number === null) url.searchParams.delete("day");
    else url.searchParams.set("day", String(number));
    window.history.replaceState(window.history.state, "", url);
    const store = useTripStore.getState();
    store.setSelectedDay(number);
    store.setActiveTab("itinerary");
  };

  return (
    <div key={tripId} className="space-y-4">
      {(summaryFailed || routeFailed) && (
        <div role="status" className="flex flex-wrap items-center gap-x-3 rounded-xl border bg-card px-3 py-1 text-sm">
          <WifiOff className="size-4 text-muted-foreground" aria-hidden />
          <span className="min-w-40 flex-1 py-1">
            {routeFailed && !route.data ? "Не удалось загрузить места маршрута." : "Не удалось обновить данные. Показана последняя сохранённая версия."}
          </span>
          <button type="button" onClick={retry} className="inline-flex min-h-11 items-center gap-1.5 px-2 font-semibold text-primary">
            <RefreshCw className="size-4" aria-hidden /> Повторить
          </button>
        </div>
      )}
      <DashboardHero trip={trip} day={day} period={period} dayNumber={dayNumber} canInvite={canInvite} canEdit={canEdit} canEditDates={canEdit && role === "owner"} />
      {session?.user?.id && role && !summaryFailed && !routeFailed && route.data && (
        <PlanChanges days={route.data} user={session.user.id} trip={tripId} onOpen={openDay} />
      )}

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.8fr)_minmax(20rem,1fr)] lg:gap-5">
        <div className="min-w-0 space-y-4">
          {isAfter && trip.trip?.status !== "completed" && !summaryFailed && <TripFinale />}
          {!isAfter && !route.data && !routeFailed && (
            <div
              className="rounded-2xl shimmer"
              style={{ height: day?.placesCount ? 78 + Math.min(day.placesCount, 12) * 66 : 96 }}
              aria-busy="true"
              aria-label="Загрузка плана"
            />
          )}
          {step && !(step.kind === "next" && step.dayNumber === todayRoute?.dayNumber) && (
            <NextPlaceWidget step={step} onOpen={openDay} canEdit={canEdit && !routeFailed} before={period.phase === "before"} />
          )}
          {todayRoute && todayRoute.places.length > 0 && (
            <TodayList
              currentDay={todayRoute}
              nextPlaceId={step?.kind === "next" ? step.place.id : undefined}
              sym={sym}
              canEdit={canEdit && !routeFailed}
              onOpen={() => openDay(dayNumber)}
            />
          )}
          {period.phase === "during" && <Tonight today={today} />}
          <RouteRail trip={trip} dayNumber={dayNumber} isAfter={isAfter} onOpen={openDay} />
        </div>
        <div className="min-w-0 space-y-4">
          <DashboardStats trip={trip} period={period} onOpenRoute={() => openDay(null)} />
          {canEdit && !isAfter && <FirstSteps trip={trip} canInvite={canInvite} />}
          {day && <DailyTip day={day} />}
        </div>
      </div>
    </div>
  );
}
