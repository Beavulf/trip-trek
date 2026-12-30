"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { ArrowLeft, ChevronRight, Download, FileText, Plus, Ticket as TicketIcon, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useLodgings } from "@/hooks/use-trip";
import { reminderFile } from "@/lib/ticket-reminder";
import { useTodayKey } from "@/hooks/use-today-key";
import { addTicket, listTickets, removeTicket, ticketBlob, ticketScope, type Ticket } from "@/lib/local-tickets";
import { OFFLINE_UPDATE } from "@/lib/offline-copy";
import { formatTripDate, tripDateKey } from "@/lib/trip-days";
import { copyText } from "./lodging/stay-actions";
import { MobileBottomSheet } from "./mobile-bottom-sheet";

type Scope = { tripId: string; userId: string; initialDay?: string };
const field = "mt-1 block min-h-11 w-full min-w-0 rounded-xl border bg-background px-3 text-base";
const action = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-3 text-sm font-medium hover:bg-muted";
const primary = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-primary px-4 font-semibold text-sm text-primary-foreground disabled:opacity-50";
const kinds = ["Билет","Бронь","Страховка","Другое"];

export function Tickets({ compact = false, ...props }: Scope & {compact?: boolean}) {
  const [open, show] = useState(false);
  return <>
    <button type="button" onClick={()=>show(true)}
      className={compact ? "inline-flex min-h-11 flex-1 items-center justify-center gap-1 rounded-xl px-1 text-xs font-semibold hover:bg-accent sm:text-sm"
        : "flex w-full items-center gap-3 rounded-2xl border bg-card p-4 text-left hover:bg-accent"}>
      <TicketIcon className="size-4 shrink-0 text-primary" aria-hidden/>
      {compact ? "Билеты" : <><span className="flex-1 text-sm font-semibold">Мои билеты<span className="block text-xs font-normal text-muted-foreground">Документы на этом устройстве</span></span><ChevronRight className="size-4" aria-hidden/></>}
    </button>
    <MobileBottomSheet open={open} onOpenChange={show} title="Мои билеты" titleIcon={<TicketIcon className="size-5 text-primary" />}>
      <Wallet {...props} key={JSON.stringify([props.userId, props.tripId])} />
    </MobileBottomSheet>
  </>;
}

function subscribe(refresh:()=>void) {
  window.addEventListener("storage",refresh);
  window.addEventListener(OFFLINE_UPDATE,refresh);
  return ()=>{window.removeEventListener("storage",refresh); window.removeEventListener(OFFLINE_UPDATE,refresh);};
}
function Wallet({userId, tripId, initialDay}: Scope) {
  const scope = useSyncExternalStore(subscribe,()=>ticketScope(userId,tripId),()=>null);
  const [tickets, update] = useState<Ticket[]>([]);
  const [active, view] = useState<{ticket:Ticket;url:string;scope:string}|null>(null);
  const [adding, add] = useState(false);
  const [confirm, ask] = useState(false);
  const [busy, lock] = useState(false);
  const [loading, pending] = useState(true);
  const [error, fail] = useState("");
  const [file, choose] = useState<File|null>(null);
  const today = useTodayKey();
  const native = typeof navigator !== "undefined" && /TripTrekNative\//.test(navigator.userAgent);
  const day = initialDay || today;
  useEffect(()=>{
    let cancelled = false;
    if (!scope) return;
    void listTickets(userId,tripId).then(list=>{
      if (!cancelled) update(list);
    }, ()=>{if (!cancelled) fail("Хранилище недоступно. Проверьте настройки браузера.");})
      .finally(()=>{if (!cancelled) pending(false);});
    return ()=>{cancelled=true;};
  },[tripId,userId,scope]);
  useEffect(()=>()=>{if (active) URL.revokeObjectURL(active.url);},[active]);
  if (active && scope !== active.scope) view(null);
  if (!scope) return <p role="status">Билеты недоступны. Проверьте вход и доступ к хранилищу.</p>;
  async function perform(task:()=>Promise<void>) {
    if (busy) return;
    lock(true); fail("");
    try { await task(); } catch(e) {fail(e instanceof Error ? e.message : "Не удалось открыть хранилище");}
    finally { lock(false); }
  }
  const alert = error && <p role="alert" className="my-2 text-sm text-destructive">{error}</p>;
  const back = <button type="button" className={action} disabled={busy} onClick={()=>{view(null);add(false);ask(false);choose(null);fail("");}}>
    <ArrowLeft className="size-4" />К билетам</button>;
  if (active) return <div className="space-y-3">
    {back}
    <h3 className="font-semibold [overflow-wrap:anywhere]">{active.ticket.title}</h3>
    {active.ticket.mime === "application/pdf"
      ? <a href={active.url} target="_blank" rel="noopener noreferrer" className={primary}>Открыть PDF</a>
      : <img alt={active.ticket.title} src={active.url} className="mx-auto max-h-[58dvh] w-full rounded-xl bg-white object-contain p-2" />}
    {!native && <a className={action} href={active.url} download={active.ticket.title + "." + active.ticket.mime.split("/")[1]}>
      <Download className="size-4" />Скачать</a>}
    {!native && <Reminder day={active.ticket.day || today} />}
    <div className="flex flex-wrap gap-1 border-t pt-2">
      {confirm ? <>
        <button type="button" className={action+" text-destructive"} disabled={busy} onClick={()=>void perform(async()=>{
          await removeTicket(userId,tripId,active.ticket.id); update(tickets.filter(t=>t.id!==active.ticket.id));
          ask(false); view(null); toast.success("Копия удалена");
        })}>Удалить с устройства</button>
        <button type="button" className={action} onClick={()=>ask(false)}>Оставить</button>
      </> : <button type="button" className={action+" text-muted-foreground"} onClick={()=>ask(true)}><Trash2 className="size-4"/>Удалить копию</button>}
    </div>{alert}
  </div>;
  if (adding) return <form className="space-y-3 text-sm" onSubmit={e=>{
    e.preventDefault();
    const values = new FormData(e.currentTarget);
    if (!file) return;
    void perform(async()=>{
      const saved = await addTicket(userId,tripId,{file,title:String(values.get("title")).trim(),day:String(values.get("day")),kind:String(values.get("kind"))});
      update(old=>[saved,...old.filter(t=>t.id!==saved.id)]);add(false);choose(null);toast.success("Сохранено на этом устройстве");
    });
  }}>
    {back}
    <label className="block">Название<input className={field} name="title" maxLength={100} required placeholder="Например, поезд до Порту"/></label>
    <div className="grid grid-cols-2 gap-2">
      <label className="min-w-0">Документ<select name="kind" className={field}>{kinds.map(t=><option key={t}>{t}</option>)}</select></label>
      <label className="min-w-0">Дата<input type="date" name="day" defaultValue={day} className={field}/></label>
    </div>
    <label className="block rounded-xl border border-dashed p-3">{native ? "Фото или снимок экрана" : "Фото, снимок экрана или PDF"} · до 10 МБ
      <input className="mt-2 block min-h-11 w-full text-sm file:mr-2 file:min-h-11 file:rounded-xl file:bg-muted file:px-3"
        type="file" required accept={native ? "image/jpeg,image/png,image/webp" : "image/jpeg,image/png,image/webp,application/pdf"}
        onChange={e=>choose(e.target.files?.[0] ?? null)}/></label>
    <p className="text-sm text-muted-foreground">Эта копия доступна в вашем профиле на этом устройстве до выхода. Сохраните оригинал отдельно. На общем телефоне лучше обойтись без личных документов.</p>
    {alert}<button type="submit" className={primary + " w-full"} disabled={busy || !file}>Сохранить на устройстве</button>
  </form>;
  const sorted = [...tickets].sort((a,b)=>Number(b.day===day)-Number(a.day===day) || (a.day || "z").localeCompare(b.day || "z"));
  return <div className="space-y-3">
    <p className="text-sm text-muted-foreground">Только вам на этом устройстве. После выхода локальные копии удаляются. Оригиналы оставьте у себя.</p>
    <button type="button" className={primary + " w-full"} onClick={()=>{add(true);fail("");}}><Plus className="size-4"/>Добавить билет</button>
    {alert}
    {loading && <p role="status">Открываем билеты…</p>}
    {sorted.map(ticket=><button type="button" key={ticket.id} disabled={busy}
      onClick={()=>void perform(async()=>{
        const blob=await ticketBlob(userId,tripId,ticket.id);
        if (ticketScope(userId,tripId) === scope) view({ticket,scope,url:URL.createObjectURL(blob)});
      })}
      className="flex w-full items-center gap-3 rounded-xl border p-3 text-left hover:bg-muted">
      <FileText className="size-5 shrink-0 text-primary"/>
      <span className="min-w-0 flex-1 text-sm font-semibold [overflow-wrap:anywhere]">{ticket.title}
        <span className="block text-xs font-normal text-muted-foreground">{ticket.kind}{ticket.day && " · " + (ticket.day===today?"Сегодня":formatTripDate(ticket.day))}</span></span>
      <ChevronRight className="size-4 shrink-0" />
    </button>)}
    <Bookings />
  </div>;
}

function Reminder({day}:{day:string}) {
  const [date, setDate] = useState(day);
  const [time, setTime] = useState("");
  const [lead, setLead] = useState(60);
  return <details className="rounded-xl border p-3 text-sm">
    <summary className="min-h-11 cursor-pointer py-3 font-medium">Напомнить в календаре</summary>
    <p className="text-muted-foreground">Укажите местное время события. Откройте скачанный файл в календаре и подтвердите напоминание. Билет останется в приложении.</p>
    <div className="mt-2 grid grid-cols-2 gap-2">
      <label className="min-w-0">Дата<input type="date" className={field} value={date} onChange={e=>setDate(e.target.value)}/></label>
      <label className="min-w-0">Начало<input type="time" className={field} value={time} onChange={e=>setTime(e.target.value)}/></label>
    </div>
    <select aria-label="За сколько напомнить" value={lead} onChange={e=>setLead(Number(e.target.value))} className={field}>
      {[15,30,60,120].map(v=><option key={v} value={v}>За {v} мин</option>)}
    </select>
    <button className={primary + " mt-2 w-full"} disabled={!date || !time} onClick={()=>{
      const text = reminderFile(date,time,lead,new Date());
      if (!text) {toast.error("Проверьте дату и время");return;}
      const a = document.createElement("a");
      a.download="TripTrek.ics";
      a.href=URL.createObjectURL(new Blob([text],{type:"text/calendar;charset=utf-8"}));
      a.click();
      setTimeout(()=>URL.revokeObjectURL(a.href),30000);
    }}>Скачать для календаря</button>
  </details>;
}

function Bookings() {
  const {data, isError} = useLodgings();
  const hotels = data?.filter(item=>item.bookingRef || item.bookingUrl);
  if (!hotels?.length || isError) return null;
  return <section className="space-y-2 border-t pt-3">
    <h3 className="text-sm font-semibold">Общие брони жилья</h3>
    {hotels.map(item=><div key={item.id} className="rounded-xl bg-muted p-3 text-sm [overflow-wrap:anywhere]">
      <p className="font-semibold">{item.name} · {formatTripDate(tripDateKey(item.checkIn))}</p>
      {item.bookingRef && <button className={action} onClick={()=>copyText(item.bookingRef!,"Номер скопирован")}>{item.bookingRef} · Копировать</button>}
      {item.bookingUrl?.startsWith("https://") && <a className={action} href={item.bookingUrl} target="_blank" rel="noopener noreferrer">Открыть бронь</a>}
    </div>)}
  </section>;
}
