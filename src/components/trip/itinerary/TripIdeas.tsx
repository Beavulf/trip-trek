"use client";

import { useState } from "react";
import { ChevronRight, ExternalLink, Heart, Lightbulb, MapPin, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { readIdeaMapLink } from "@/lib/map-discovery";
import { useIdeas, type Idea } from "@/hooks/trip/use-ideas";
import type { Day } from "@/lib/types";
import { resolveCityCoords } from "@/lib/city-coords";
import { typedLocation } from "@/lib/map-location";
import { MobileBottomSheet } from "../mobile-bottom-sheet";
import { MapPicker, type MapPickerResult } from "../map-picker";

const field = "w-full min-h-11 rounded-xl border bg-background px-3 text-base";
const primary = "min-h-11 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50";
export const toolButton = "flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl px-1 text-xs font-semibold hover:bg-accent sm:text-sm";
type Props = {tripId: string; canEdit: boolean; days: Day[]; target?: Day; onDay: (day: number) => void};

export function TripIdeas({ tripId, days, target, canEdit, onDay }: Props) {
  const [open, show] = useState(false);
  const [text, enter] = useState("");
  const [url, link] = useState("");
  const [comment, explain] = useState("");
  const [more, expand] = useState(false);
  const [moving, move] = useState("");
  const [removing, remove] = useState("");
  const [dayId, select] = useState("");
  const [point, locate] = useState<MapPickerResult | null>(null);
  const [coords, type] = useState("");
  const [picker, pick] = useState(false);
  const {list, change} = useIdeas(tripId, open);
  const disabled = !canEdit || change.isPending || change.isPaused || list.isError;
  const day = days.find(d => d.id === dayId) ?? target;
  const center = day?.places.find(p => p.lat || p.lng) ?? resolveCityCoords(day?.cityKey ?? "") ?? {lat: 48.8566, lng: 2.3522};
  const items = list.isError ? [] : list.data ?? [];
  const current = items.find(row => row.id === moving);
  const position = point ?? typedLocation(coords);
  function close(value: boolean) {
    show(value);
    if (!value) { move(""); remove(""); change.reset(); }
  }
  function prepare(idea: Idea) {
    move(idea.id); select(target?.id ?? ""); locate(readIdeaMapLink(idea.url, idea.comment)); type(""); change.reset();
  }
  function paste(value: string) {
    const match = /https:\/\/[^\s]+/i.exec(value);
    if (!match || url) { enter(value); return; }
    link(match[0]); expand(true); enter(value.replace(match[0], "").trim());
  }
  const status = change.isPaused ? "Нет сети. Дождитесь подключения." : change.error?.message;
  return <>
    <button type="button" className={toolButton} aria-haspopup="dialog" aria-expanded={open} onClick={() => show(true)}>
      <Lightbulb className="size-4 text-primary" aria-hidden />Идеи поездки
    </button>
    <MobileBottomSheet open={open} onOpenChange={close} maxHeightClass="h-[min(78dvh,39rem)] max-h-[92dvh]" title="Идеи поездки" titleIcon={<Lightbulb className="size-5 text-primary" />}>
      {current && canEdit && !current.placeId ? <div className="space-y-3">
        <h3 className="font-semibold [overflow-wrap:anywhere]">{current.text}</h3>
        <label className="block space-y-1 text-sm">День маршрута
          <select className={field} value={day?.id ?? ""} onChange={e => {select(e.target.value); locate(readIdeaMapLink(current.url, current.comment)); type("");}}>
            {days.map(d => <option key={d.id} value={d.id}>День {d.dayNumber} · {d.city}</option>)}
          </select>
        </label>
        <button type="button" onClick={() => pick(true)} className="flex min-h-12 w-full items-center gap-2 rounded-xl border px-3 text-sm font-medium">
          <MapPin className="size-4 shrink-0" />{point ? point.address || "Изменить точку" : "Выбрать точку на карте"}</button>
        {!point && <input className={field} aria-label="Координаты идеи" placeholder="Или координаты из ссылки" value={coords} onChange={e => type(e.target.value)} />}
        <p className="text-sm text-muted-foreground">Проверьте точку для навигации. Название места будет видно гостям, если вы поделитесь маршрутом.</p>
        <div className="flex gap-2">
          <button type="button" className="px-3 text-sm" onClick={() => move("")}>Назад</button>
          <button type="button" className={primary + " flex-1"} disabled={disabled || !day || !position || (!position.lat && !position.lng)}
            onClick={() => day && position && change.mutate({id:current.id, dayId:day.id, ...position}, {
              onSuccess: result => {
                const actual = days.find(d => d.id === result.dayId);
                close(false);
                if (actual) onDay(actual.dayNumber);
                toast.success(result.alreadyPlanned ? "Место уже в маршруте" : "Место в маршруте");
              },
            })}>Добавить в маршрут</button>
        </div>
        <MapPicker open={picker} onOpenChange={pick} initialLat={position?.lat ?? center.lat} initialLng={position?.lng ?? center.lng}
          approximate={!position} initialQuery={point?.address || current.text} onPick={locate} />
      </div> : <div className="space-y-3">
        <p className="text-sm text-muted-foreground">Собирайте варианты без привязки к дню. Сердце означает «Я за».</p>
        {canEdit && <form className="space-y-2" onSubmit={e => {
          e.preventDefault();
          if (disabled || (!text.trim() && !url.trim())) return;
          change.mutate({text:text.trim(), url:url.trim() || undefined, comment:comment.trim() || undefined}, {
            onSuccess: () => {enter(""); link(""); explain(""); expand(false); toast.success("Идея добавлена");},
          });
        }}>
          <input className={field} aria-label="Идея" placeholder="Название места или ссылка" value={text} onChange={e=>paste(e.target.value)} />
          {more && <>
            <input className={field} type="url" aria-label="Ссылка на место" placeholder="https://…" value={url} maxLength={2000} onChange={e=>link(e.target.value)} />
            <input className={field} aria-label="Комментарий к идее" placeholder="Почему стоит зайти" value={comment} maxLength={400} onChange={e=>explain(e.target.value)} />
          </>}
          <div className="flex items-center justify-between gap-2">
            <button type="button" className="min-h-11 text-left text-sm text-muted-foreground" aria-expanded={more} onClick={()=>expand(!more)}>
              {more ? "Свернуть детали" : "Ссылка и комментарий"}</button>
            <button type="submit" className={primary} disabled={disabled || (!text.trim() && !url.trim())}>Предложить</button>
          </div>
        </form>}
        {list.isError ? <button className="min-h-11" onClick={()=>void list.refetch()}>Идеи недоступны · Повторить</button>
          : list.isPending ? <p role="status">{list.isPaused ? "Для просмотра нужна сеть" : "Загружаем идеи…"}</p>
          : !items.length && <p className="rounded-xl bg-muted p-4 text-center text-sm">Здесь появятся предложения участников.</p>}
        {items.map(item => {
          const assigned = days.find(d => d.id === item.dayId);
          return <article key={item.id} className="border-t pt-3 [overflow-wrap:anywhere]">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="font-semibold">{item.text}</h3>
                <span className="text-xs text-muted-foreground">{item.authorName || "Участник"}</span>
                {item.comment && <p className="my-1 text-sm">{item.comment}</p>}
                {item.url && <a className="flex min-h-11 items-center gap-1 text-sm text-primary" href={item.url} target="_blank" rel="noopener noreferrer">
                  {new URL(item.url).hostname}<ExternalLink className="size-3 shrink-0" /></a>}
              </div>
              <button type="button" disabled={disabled} aria-label={"Я за · " + item.text} aria-pressed={item.voted}
                className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl bg-muted px-3 text-sm aria-pressed:text-primary"
                onClick={() => change.mutate({id:item.id,voted:!item.voted})}>
                <Heart className="size-4" fill={item.voted?"currentColor":"none"} />{item.votes}
              </button>
            </div>
            <div className="flex items-center justify-between gap-2 text-sm">
              {removing === item.id ? <>
                <button disabled={disabled} className="min-h-11 text-destructive" onClick={()=>change.mutate({id:item.id,remove:true})}>Удалить идею</button>
                <button className="min-h-11" onClick={()=>remove("")}>Оставить</button>
              </> : <>
                {assigned ? <button type="button" className="min-h-11 font-medium" onClick={()=>{close(false);onDay(assigned.dayNumber);}}>В плане · День {assigned.dayNumber}</button>
                  : canEdit && <button type="button" className="inline-flex min-h-11 items-center font-semibold text-primary" disabled={disabled || !days.length || !!item.placeId}
                    onClick={()=>prepare(item)}>В план <ChevronRight className="size-4"/></button>}
                {item.canDelete && canEdit && <button type="button" className="grid size-11 place-items-center text-muted-foreground" aria-label={"Удалить идею · " + item.text} onClick={()=>remove(item.id)}><Trash2 className="size-4"/></button>}
              </>}
            </div>
          </article>;
        })}
      </div>}
      {status && <p className="sticky bottom-0 bg-card py-2 text-sm text-destructive" role="alert">{status}</p>}
    </MobileBottomSheet>
  </>;
}
