"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTripLook } from "@/hooks/trip/use-trip-look";
import { photosOptions } from "@/hooks/trip/use-photos";
import { deferredSheet } from "../deferred-sheet";
import { Palette, BedDouble, BookOpen, CalendarDays, ImagePlus, Images, Languages, ListChecks, MapPin, Pencil, UserPlus, Wallet, WalletCards } from "lucide-react";
import type { TripDay, TripSummary } from "@/lib/types";
import { plural } from "@/lib/utils";
import { useWeather } from "@/hooks/use-trip";
import { useTripStore } from "@/lib/trip-store";
import { DatesEditor } from "./DatesEditor";
import { formatTripDate } from "@/lib/trip-days";
import { overviewActions, type OverviewPeriod } from "./dashboard-plan";

const LookPicker = deferredSheet("look", () => import("./LookPicker").then(m => m.LookPicker));

interface DashboardHeroProps {
  trip: TripSummary;
  day?: TripDay;
  period: OverviewPeriod;
  dayNumber: number;
  canInvite: boolean;
  canEdit: boolean;
  canEditDates: boolean;
}

export function DashboardHero({ trip, day, period, dayNumber, canInvite, canEdit, canEditDates }: DashboardHeroProps) {
  const [picker, setPicker] = useState({ open:false, turn:0 });
  const appearance = useTripLook();
  const [showDates, setShowDates] = useState(false);
  const { phase, startKey, lastKey, countdown } = period;
  const { title, totalDays } = trip.settings;
  const dates = startKey === lastKey ? formatTripDate(startKey) : formatTripDate(startKey) + " – " + formatTripDate(lastKey);
  const city = day?.city && day.city !== "Не задан" ? day.city : "";
  const dayTitle = day?.title && day.title !== "День " + dayNumber ? day.title : "";
  const status = phase === "before"
    ? countdown + " " + plural(countdown, "день", "дня", "дней") + " до начала"
    : phase === "after" ? (trip.trip?.status === "completed" ? "В архиве" : "Поездка завершена")
    : "День " + dayNumber + " из " + totalDays;

  return (
    <section className="relative isolate overflow-hidden rounded-3xl bg-[#302629] text-white">
      <Horizon />
      {appearance.look.photo && <CoverPhoto key={appearance.look.photo} trip={appearance.trip} id={appearance.look.photo} />}
      <LookPicker key={appearance.key + ":" + picker.turn} open={picker.open}
        onOpenChange={open => setPicker(current => ({ ...current, open }))} />
      <div className="relative px-4 pt-3 pb-4 sm:px-7 sm:py-5">
        <div className="flex min-h-11 items-center gap-2 text-sm font-medium">
          <div className="relative flex min-w-0 flex-1 flex-col items-start justify-center gap-x-3 gap-y-0.5 min-h-11 sm:flex-row sm:flex-wrap sm:items-center sm:justify-start">
            <span className="font-semibold text-white/95">{status}</span>
            <span className="inline-flex items-center gap-1 text-xs text-white/90 sm:text-sm">
              <CalendarDays className="size-3.5 shrink-0" aria-hidden /> {dates}
              {canEditDates && !showDates && <Pencil className="size-3 shrink-0" aria-hidden />}
            </span>
            {city && <span className="hidden min-w-0 items-center gap-1 sm:inline-flex"><MapPin className="size-4 shrink-0" aria-hidden /><span className="truncate">{city}</span></span>}
            {canEditDates && !showDates &&
              <button type="button" onClick={() => setShowDates(true)} title="Изменить даты" aria-label="Изменить даты"
                className="absolute inset-0 rounded-xl hover:bg-white/10 focus-visible:outline-white" />}
          </div>
          {day?.cityKey && <WeatherChip cityKey={day.cityKey} />}
          <button type="button" onClick={() => setPicker(current => ({ open:true, turn:current.turn+1 }))}
            title="Оформление поездки" aria-label="Оформление поездки"
            className="grid size-11 shrink-0 place-items-center rounded-xl bg-black/35 text-white transition-colors hover:bg-black/50 focus-visible:outline-white">
            <Palette className="size-5" />
          </button>
        </div>

        <div className="pt-2 pb-4 sm:max-w-[66%] sm:pt-3">
          <h1 className="text-[1.4rem] font-bold leading-[1.15] tracking-tight text-balance [overflow-wrap:anywhere] sm:text-[2rem]">
            {dayTitle || title}
          </h1>
          {(city || day?.summary) && (
            <p className="mt-1.5 max-w-xl text-[13px] leading-snug text-white/90 [overflow-wrap:anywhere] sm:text-sm">
              {city && <span className="font-semibold sm:hidden">{city}{day?.summary && " · "}</span>}
              {day?.summary}
            </p>
          )}
        </div>
        <OverviewActions phase={phase} canInvite={canInvite} canEdit={canEdit} />
        {showDates && canEditDates && <DatesEditor tripId={trip.settings.id} startStr={startKey} endStr={lastKey} onDone={() => setShowDates(false)} />}
      </div>
    </section>
  );
}

function OverviewActions({ phase, canEdit, canInvite }: Pick<DashboardHeroProps, "canInvite" | "canEdit"> & Pick<OverviewPeriod, "phase">) {
  const { setActiveTab, setInfoView, openBudget, openQuickAdd } = useTripStore.getState();
  const actions = {
    checklist: { icon: ListChecks, label: "Чек-лист", run: () => { setInfoView("checklist"); setActiveTab("info"); } },
    lodging: { icon: BedDouble, label: "Жильё", run: () => setActiveTab("lodging") },
    invite: { icon: UserPlus, label: "Позвать", run: () => window.dispatchEvent(new CustomEvent("triptrek-open-invite")) },
    budget: { icon: Wallet, label: phase === "after" ? "Расчёты" : "Бюджет", run: () => openBudget("summary") },
    expense: { icon: WalletCards, label: "Трата", run: () => openQuickAdd("expense") },
    photo: { icon: ImagePlus, label: "Фото", run: () => openQuickAdd("photo") },
    gallery: { icon: Images, label: "Альбом", run: () => setActiveTab("gallery") },
    journal: { icon: BookOpen, label: "Дневник", run: () => setActiveTab("journal") },
    phrases: { icon: Languages, label: "Фразы", run: () => setActiveTab("phrases") },
  };
  return (
    <div role="group" aria-label="Действия в поездке" className="grid grid-cols-3 gap-1.5 sm:flex sm:gap-2">
      {overviewActions(phase, canEdit, canInvite).map((id) => {
        const { icon: Icon, label, run } = actions[id];
        const title = id === "invite" ? "Позвать друзей" : id === "expense" ? "Добавить трату" : id === "photo" ? "Добавить фото" : label;
        return (
          <button type="button" key={id} onClick={run} data-overview-action={id} aria-label={title} title={title}
            className="inline-flex min-h-11 items-center justify-center gap-1 rounded-xl border border-white/25 bg-black/30 px-0.5 text-xs font-semibold transition-colors hover:bg-black/50 focus-visible:outline-white sm:gap-2 sm:px-3 sm:text-sm">
            <Icon className="hidden size-4 shrink-0 min-[360px]:block" aria-hidden />
            <span>{(id === "expense" || id === "photo") && "+ "}{label}{id === "invite" && <span className="hidden sm:inline"> друзей</span>}</span>
          </button>
        );
      })}
    </div>
  );
}

// Обложка встроена в первый кадр. Общий пейзаж подходит любому маршруту и не требует загрузки фото.
function CoverPhoto({ trip, id }: {trip: string; id: string}) {
  const { data } = useQuery({ ...photosOptions(trip), staleTime: 60000 });
  const photo = data?.find(p => p.id === id && !p.hiddenFromPublic);
  const [ready, setReady] = useState("");
  if (!photo || !/^\/uploads\/[\w-]+\.(?:png|webp|jpe?g)$/i.test(photo.url)) return null;
  return <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 opacity-0 motion-safe:transition-opacity motion-safe:duration-300"
    style={{ opacity: ready === photo.url ? 1 : 0 }}>
    <img alt="" src={photo.url} onLoad={() => setReady(photo.url)} onError={() => setReady("")} className="size-full object-cover" decoding="async" />
    <div className="absolute inset-0 bg-[linear-gradient(90deg,#090f1ae8,#090f1aad_62%,#09122350),linear-gradient(0deg,#070e19a8,transparent_72%)]" />
  </div>;
}

function Horizon() {
  return (
    <div aria-hidden className="trip-horizon pointer-events-none absolute inset-0 -z-10 overflow-hidden">
      <div className="absolute inset-y-0 right-0 w-full bg-gradient-to-b from-[#c96e59] via-[#ffc182] to-[#da7252] sm:w-4/5">
        <svg className="absolute inset-0 size-full" viewBox="0 0 760 260" preserveAspectRatio="xMaxYMid slice" fill="none">
          <circle cx="599" cy="111" r="78" fill="#ffefae" opacity=".12" />
          <circle cx="599" cy="111" r="56" fill="#ffefae" opacity=".2" />
          <circle cx="599" cy="111" r="39" fill="#ffedb4" />
          <path fill="#ffe1aa" opacity=".5" d="M383 74h133l-26-4-16 1-29-7-25 8Zm250-16h124l-13-3-19-1-20-5-25 5-23-1Z" />
          <path fill="#e88f65" d="M0 65 351 128 436 89 485 101 535 128 569 120 622 140 670 104 699 115 760 71V177H0Z" />
          <path fill="#bd6456" d="M0 120 297 64 377 119 414 105 458 127 497 122 564 148 627 158 678 128 701 130 760 102V184H0Z" />
          <path fill="#864858" d="M0 153 319 95 406 115 465 151 514 155 570 172H0ZM600 172 662 155 701 144 760 112V183Z" />
          <path fill="#eb9366" d="M0 173H760V260H0Z" />
          <path stroke="#ffe0a2" strokeWidth="2" opacity=".9" d="M571 175h54m-40 5h33m-49 5h52m-31 6h25m-46 6h53m-37 6h49m-66 7h44m-27 7h38" />
          <path fill="#553143" d="M0 82Q222 65 321 111T473 169L548 181 484 188 384 181H0ZM760 139 704 160 675 181 626 189 760 195Z" />
          <path fill="#342736" d="M0 149 337 145 433 185 492 197 541 219 653 242 760 251V260H0ZM760 170 695 193 655 213 605 222 760 225Z" />
          <path fill="#201e29" d="M419 260 555 242 611 231 700 206 760 195V260Z" />
          {[{x:654,y:212,s:.65},{x:680,y:203,s:.95},{x:698,y:201,s:.8},{x:723,y:198,s:1.55},{x:748,y:202,s:1.25}].map(({x,y,s}) => (
            <path key={x} transform={"translate(" + x + " " + y + ") scale(" + s + ")"} fill="#201e29" d="M-1 13v-17h-13l9-13h-6l8-12h-5l8-19 8 19H4l8 12H6l9 13H2v17Z" />
          ))}
          <path stroke="#633745" strokeWidth="2" strokeLinecap="round" d="M510 60q8-2 12 4 2-7 11-9m-45 33q6-2 9 2 2-5 8-7m34 6q6-2 9 3 2-5 7-6" />
        </svg>
      </div>
      <div className="absolute inset-0 bg-[linear-gradient(90deg,#32252bf5_0%,#36232bbe_53%,#38232a77_100%),linear-gradient(0deg,#241a27cd,transparent_78%)] sm:bg-[linear-gradient(90deg,#302629_20%,#3b252cce_44%,#3b252c88_64%,transparent_80%),linear-gradient(0deg,#241a2750,transparent_65%)]" />
    </div>
  );
}

function WeatherChip({ cityKey }: { cityKey: string }) {
  const setActiveTab = useTripStore((s) => s.setActiveTab);
  const { data: weather } = useWeather(cityKey);
  if (!weather || !Number.isFinite(weather.temperature)) return null;
  return (
    <button
      type="button"
      onClick={() => setActiveTab("weather")}
      className="flex min-h-11 shrink-0 items-center gap-1 rounded-xl bg-black/40 px-2.5 text-sm font-semibold tabular-nums transition-colors hover:bg-black/55"
      title={weather.label + ", " + weather.city}
      aria-label={"Погода " + weather.temperature + "° — открыть раздел Погода"}
    >
      <span aria-hidden>{weather.emoji}</span> {weather.temperature}°
    </button>
  );
}
