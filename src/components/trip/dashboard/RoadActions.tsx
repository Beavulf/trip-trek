"use client";

import { BedDouble, Copy, Navigation } from "lucide-react";
import { useLodgings, useRouteDays } from "@/hooks/use-trip";
import { coversNight } from "@/lib/lodging";
import { directionsUrl, googleSearchUrl, amapSearchUrl, searchInChina } from "@/lib/place-links";
import type { Place } from "@/lib/types";
import { useTripStore } from "@/lib/trip-store";
import { routeUrl, copyText } from "../lodging/stay-actions";

const action = "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-3 text-sm font-medium hover:bg-primary/10";

export function PlaceActions({ place }: {place: Place}) {
  const { data: days } = useRouteDays();
  const address = place.address?.trim();
  const hasPoint = Number.isFinite(place.lat) && Number.isFinite(place.lng) && (place.lat !== 0 || place.lng !== 0);
  const city = days?.find(d => d.places.some(p => p.id === place.id))?.city;
  const href = hasPoint ? directionsUrl(place) : address &&
    (searchInChina(city ?? null, days ?? []) ? amapSearchUrl(address) : googleSearchUrl(address));
  if (!href) return null;
  return (
    <div className="flex flex-wrap gap-1 px-2 pb-1.5">
      <a target="_blank" rel="noopener noreferrer" href={href} aria-label={"Как добраться — " + place.name}
        className={action + " flex-1 bg-primary text-primary-foreground hover:bg-primary/90"}>
        <Navigation className="size-4" aria-hidden /> В карты
      </a>
      {address && <button type="button" className={action + " flex-1 border bg-card"} aria-label="Скопировать адрес места"
        onClick={() => copyText(address, "Адрес скопирован")}>
        <Copy className="size-4" aria-hidden /> Адрес
      </button>}
    </div>
  );
}

export function Tonight({ today }: {today: string}) {
  const { data, isError } = useLodgings();
  const { data: days } = useRouteDays();
  const nights = data?.filter(item => coversNight(item, today));
  // При пересечении броней не направляем всех участников в одно из двух мест.
  if (!nights?.length || isError) return null;
  const stay = nights.length === 1 ? nights[0] : null;
  const href = stay && routeUrl(stay, searchInChina(stay.city ?? null, days ?? []));
  return (
    <div data-tonight className="flex items-center gap-1 rounded-2xl border bg-card pl-3 pr-2 py-2">
      <BedDouble className="mr-2 size-5 shrink-0 text-muted-foreground" aria-hidden />
      <button type="button" onClick={() => useTripStore.getState().setActiveTab("lodging")}
        className="min-h-11 min-w-0 flex-1 text-left [overflow-wrap:anywhere] hover:text-primary">
        <span className="block text-xs text-muted-foreground">Сегодня ночью</span>
        <span className="text-sm font-semibold">{stay?.name || "Выбрать из нескольких броней"}</span>
        {stay?.address && <span className="block text-xs text-muted-foreground">{stay.address}</span>}
      </button>
      {stay?.address && <button type="button" aria-label="Скопировать адрес жилья" className={action}
        onClick={() => copyText(stay.address!, "Адрес жилья скопирован")}><Copy className="size-4" aria-hidden /></button>}
      {href && <a className={action} href={href} target="_blank" rel="noopener noreferrer" aria-label="Как добраться до жилья">
        <Navigation className="size-4" aria-hidden /></a>}
    </div>
  );
}
