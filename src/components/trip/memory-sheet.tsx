"use client";

import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Download, Images, MapPin, Share2 } from "lucide-react";
import { motion, useReducedMotion } from "framer-motion";
import { toast } from "sonner";
import { type MemoryChapter, routeTrace } from "@/lib/memories";
import { deferredSheet } from "./deferred-sheet";
import { MobileBottomSheet } from "./mobile-bottom-sheet";

const ShareCard = deferredSheet("share", () => import("./share-card").then(m => m.ShareCard));
type Props = {
  title: string; chapters: MemoryChapter[]; partial: boolean;
  open: boolean; onOpenChange: (open: boolean) => void;
};

function AlbumPhoto({ photo }: { photo: MemoryChapter["photos"][number] }) {
  const [unavailable, setUnavailable] = useState(false);
  return unavailable ? <span className="text-sm text-white">Фото недоступно</span> :
    <img alt={photo.caption || "Кадр из поездки"} src={photo.url} onError={() => setUnavailable(true)}
      className="absolute inset-0 size-full object-contain" decoding="async" />;
}

export function MemorySheet({ title, chapters, partial, open, onOpenChange }: Props) {
  const [selected, select] = useState(() => (chapters.find(c => c.anniversary) ?? chapters[0]).id);
  const [frame, setFrame] = useState(0);
  const [card, setCard] = useState(false);
  const [busy, setBusy] = useState(false);
  const reduce = useReducedMotion();
  const index = Math.max(0, chapters.findIndex(c => c.id === selected));
  const day = chapters[index];
  const photoIndex = Math.min(frame, day.photos.length - 1);
  const photo = day.photos[photoIndex];
  const trace = useMemo(() => routeTrace(chapters), [chapters]);
  const points = trace.filter(pt => pt.chapter <= index);
  const stats = useMemo(() => chapters.reduce((sum,c) => ({
    photos: sum.photos + c.photos.length, places: sum.places + c.places.length,
  }), { places: 0, photos: 0 }), [chapters]);
  const bookDays = chapters.filter(c => c.places.length || c.photos.length);
  const web = typeof navigator !== "undefined" && !/TripTrekNative\//.test(navigator.userAgent);
  const go = (n: number) => {
    if (!chapters[n]) return;
    select(chapters[n].id);
    setFrame(0);
  };
  async function book() {
    setBusy(true);
    try {
      const { downloadMemoryBook } = await import("./memory-book");
      await downloadMemoryBook(title, bookDays);
    } catch {
      toast.error("Не удалось собрать книгу. Проверь интернет и попробуй ещё раз.");
    } finally { setBusy(false); }
  }
  return <>
    <MobileBottomSheet open={open} onOpenChange={onOpenChange} title="Воспоминания" maxWidthClass="sm:max-w-xl">
      <div className="space-y-3 pb-3 [overflow-wrap:anywhere]">
        {partial && <p role="status" className="text-sm text-muted-foreground">Часть событий не загрузилась. Сначала обнови ленту.</p>}
        <div className="flex items-center justify-between gap-2">
          <button type="button" className="grid size-11 shrink-0 place-items-center rounded-full bg-muted disabled:opacity-30"
            aria-label="Предыдущий день" disabled={!index} onClick={() => go(index - 1)}><ChevronLeft className="size-5" /></button>
          <div className="min-w-0 text-center" aria-live="polite">
            <p className="text-xs text-muted-foreground">{day.anniversary && "Год назад · "}День {day.dayNumber} · {day.date.split("-").reverse().join(".")}</p>
            <h3 className="text-lg font-semibold leading-tight">{day.city || day.title}</h3>
          </div>
          <button type="button" className="grid size-11 shrink-0 place-items-center rounded-full bg-muted disabled:opacity-30"
            aria-label="Следующий день" disabled={index === chapters.length-1} onClick={() => go(index + 1)}><ChevronRight className="size-5" /></button>
        </div>
        {chapters.length > 1 && <div className="flex gap-1" aria-hidden>{chapters.map((c,i) => <span key={c.id}
          className={"h-1 flex-1 rounded-full " + (i <= index ? "bg-primary" : "bg-muted")} />)}</div>}
        {photo && <figure>
          <div className="relative grid h-[min(35dvh,20rem)] place-items-center overflow-hidden rounded-2xl bg-zinc-950">
            <AlbumPhoto key={photo.url} photo={photo} />
            {day.photos.length > 1 && <>
              <button type="button" aria-label="Предыдущее фото" onClick={() => setFrame((photoIndex + day.photos.length - 1) % day.photos.length)}
                className="absolute left-1 grid size-11 place-items-center rounded-full bg-black/50 text-white"><ChevronLeft /></button>
              <button type="button" aria-label="Следующее фото" onClick={() => setFrame((photoIndex + 1) % day.photos.length)}
                className="absolute right-1 grid size-11 place-items-center rounded-full bg-black/50 text-white"><ChevronRight /></button>
              <span className="absolute bottom-2 right-2 rounded-full bg-black/65 px-2 py-1 text-xs text-white">{photoIndex+1} / {day.photos.length}</span>
            </>}
          </div>
          {photo.caption && <figcaption className="mt-1.5 text-center text-sm text-muted-foreground">{photo.caption}</figcaption>}
        </figure>}
        {day.places.length > 0 && <div className="rounded-2xl border bg-muted/40 p-3">
          {trace.length > 1 && <svg viewBox="0 0 320 104" role="img" aria-label="Схема пути по посещённым местам" className="mb-2 h-20 w-full text-primary">
            <polyline points={trace.map(pt=>pt.x+","+pt.y).join(" ")} fill="none" stroke="currentColor" strokeDasharray="4 4" opacity=".5" strokeWidth="2" />
            {points.length > 1 && <motion.polyline key={day.id} points={points.map(pt=>pt.x+","+pt.y).join(" ")}
              initial={reduce ? false : {pathLength: 0.1}} animate={{pathLength:1}} transition={{duration:.48}}
              fill="none" stroke="currentColor" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />}
            {trace.map((p,i) => <circle key={i} cx={p.x} cy={p.y} r={p.chapter === index ? 5 : 3}
              fill="currentColor" opacity={p.chapter === index ? 1 : .55} />)}
          </svg>}
          <div className="flex gap-2 text-sm"><MapPin className="size-4 shrink-0 text-primary" /><span>{day.places.map(p=>p.name).join(" → ")}</span></div>
        </div>}
        {day.journals.map(j => <blockquote key={j.id} className="whitespace-pre-line border-l-2 border-primary/60 pl-3 text-sm leading-relaxed">{j.content}</blockquote>)}
        <p className="flex items-center gap-2 text-xs text-muted-foreground"><Images className="size-4 shrink-0" />
          В альбоме · {stats.photos} фото · мест {stats.places} · день {index + 1} из {chapters.length}</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setCard(true)} className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-muted px-3 text-sm font-medium">
            <Share2 className="size-4" />Открытка</button>
          {web && !partial && bookDays.length > 0 && <button type="button" onClick={book} disabled={busy}
            className="inline-flex min-h-11 flex-auto items-center justify-center gap-2 rounded-xl bg-primary px-3 text-sm font-semibold text-primary-foreground">
            <Download className="size-4" />{busy ? "Собираю книгу…" : "Скачать PDF"}</button>}
        </div>
        {bookDays.length > 0 && <p className="text-xs leading-relaxed text-muted-foreground">
          {!web && "Для скачивания открой ленту в браузере. "}В PDF попадут название поездки, даты, города, посещённые места и по одному фото за день.
          {bookDays.length > 24 && " В одной книге только первые 24 дня с местами или фото."} Скрытые фото и записи дневника останутся в поездке.
        </p>}
      </div>
    </MobileBottomSheet>
    {open && card && <ShareCard open initialVariant="summary" onOpenChange={setCard} />}
  </>;
}
