"use client";

import { useState, type ReactNode } from "react";
import { Check, Clock3, Copy, ExternalLink, MapPin } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { directionsUrl, placeReviewSearch } from "@/lib/place-links";
import { walkDistance } from "@/lib/day-walk";
import type { NearbyPlace } from "@/lib/nearby-places";
import type { MapLocation } from "@/lib/map-location";
import type { ExploreTarget } from "@/hooks/trip/use-explore";

export const locationText = (point: MapLocation) => `${point.lat.toFixed(5)}, ${point.lng.toFixed(5)}`;

export function exploreTarget(place: NearbyPlace): ExploreTarget {
  return {
    lat: place.entrance?.lat ?? place.lat, lng: place.entrance?.lng ?? place.lng, name: place.name, address: place.address || undefined,
    group: place.group, category: place.category, url: place.sourceUrl,
  };
}

// Внешние ссылки приходят из пользовательских данных OSM.
function webUrl(value: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
    return url.href;
  } catch {
    return null;
  }
}

export function ExploreCopy({ label, value, children, className }: {
  label: string; value: string; children: ReactNode; className: string;
}) {
  const [copied, setCopied] = useState<string | null>(null);
  const [manual, setManual] = useState<string | null>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(value);
      toast.success("Скопировано");
    } catch {
      setManual(value);
      toast.info("Выделите и скопируйте текст вручную");
    }
  };
  if (manual === value) return (
    <textarea rows={2} className="min-w-0 w-full flex-1 select-text rounded-xl border bg-background p-1.5 text-sm" aria-label={label}
      readOnly autoFocus value={value} onFocus={e => e.currentTarget.select()} onBlur={() => setManual(null)} />
  );
  return (
    <button className={className} type="button" onClick={copy} aria-label={label} title={label}>
      {children}
      {copied === value ? <Check className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden /> :
        <Copy className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />}
    </button>
  );
}

export function ExploreBadge({ place, number, active }: { place: NearbyPlace; number: number; active?: boolean }) {
  return (
    <span className="relative grid size-9 shrink-0 place-items-center rounded-xl bg-muted text-lg" aria-hidden>
      {place.emoji}
      {number > 0 && <span className={cn(
        "absolute -bottom-1 -right-1 grid h-[18px] min-w-[18px] place-items-center rounded-full px-1 text-[10px] font-bold tabular-nums text-white ring-1 ring-card",
        active ? "bg-[#bf430e]" : "bg-[#0e5960]",
      )}>
        {number}
      </span>}
    </span>
  );
}

export function ExploreDetails({ place, stale, number }: { place: NearbyPlace; stale: boolean; number: number }) {
  const reviews = placeReviewSearch(place);
  const website = webUrl(place.website);
  const source = webUrl(place.sourceUrl);
  const distance = walkDistance(Math.round(place.distance));
  const coords = locationText(place.entrance ?? place);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-2 [overflow-wrap:anywhere]">
      <div className="flex items-start gap-2.5">
        <ExploreBadge place={place} number={number} active />
        <div className="min-w-0">
          <h4 dir="auto" className="select-text text-base font-bold leading-tight">{place.name}</h4>
          {place.localName && place.localName !== place.name &&
            <p dir="auto" className="select-text text-sm">{place.localName}</p>}
          <p className="mt-1 text-xs text-muted-foreground">
            {place.name !== place.label && <>{place.label} · </>}{distance} по прямой от метки
          </p>
        </div>
      </div>
      <a href={reviews.href} target="_blank" rel="noopener noreferrer"
        className="mt-2 flex min-h-11 items-center gap-2 rounded-xl border border-primary/25 bg-primary/5 px-2.5 py-2 text-sm hover:bg-primary/10">
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">{reviews.named ? "Фото и отзывы" : "Посмотреть точку"} · {reviews.provider}</span>
          <span className="block text-xs text-muted-foreground">{reviews.named ? "Сверьте название и адрес в поиске" : "Открыть по координатам"}</span>
        </span>
        <ExternalLink className="size-4 shrink-0 text-primary" aria-hidden />
      </a>
      {place.entrance && <p className="mt-1 text-xs text-muted-foreground">Для навигации и сохранения выбрали главный вход.</p>}
      {stale && <p role="status" className="mt-1 text-xs text-muted-foreground">По данным прошлого поиска</p>}
      <ExploreCopy value={place.address || coords} label={place.address ? "Скопировать адрес" : "Скопировать координаты"}
        className="mt-2 flex min-h-11 w-full items-center gap-2 rounded-xl bg-muted/75 px-2.5 py-2 text-left text-sm hover:bg-muted">
        <MapPin className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 flex-1">
          <span dir="auto" className="block leading-snug">{place.address || coords}</span>
          <span className="block pt-0.5 text-xs text-primary">{place.address ? "Скопировать адрес" : "Скопировать координаты"}</span>
        </span>
      </ExploreCopy>
      <div className="flex items-start gap-2 px-2.5 pt-2 text-xs leading-relaxed text-muted-foreground">
        <Clock3 className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>{place.openingHours ? <>Часы работы · <span className="text-foreground">{place.openingHours === "24/7" ? "Круглосуточно" : place.openingHours}</span></> : "Часы работы не указаны"}</span>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 px-2.5 text-xs font-medium">
        <a className="inline-flex min-h-11 items-center gap-1 text-primary underline-offset-2 hover:underline"
          href={directionsUrl({ ...place, ...place.entrance })} target="_blank" rel="noopener noreferrer">
          Открыть в навигаторе<ExternalLink className="size-3" aria-hidden />
        </a>
        {website && <a className="inline-flex min-h-10 items-center gap-1 text-primary underline-offset-2 hover:underline"
          href={website} target="_blank" rel="noopener noreferrer">Сайт места<ExternalLink className="size-3" aria-hidden /></a>}
        {source && <a className="inline-flex min-h-10 items-center gap-1 text-muted-foreground underline-offset-2 hover:underline"
          href={source} target="_blank" rel="noopener noreferrer">OpenStreetMap<ExternalLink className="size-3" aria-hidden /></a>}
      </div>
    </div>
  );
}
