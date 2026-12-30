"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Lightbulb } from "lucide-react";
import { useTrip } from "@/hooks/use-trip";
import { useAuth } from "@/hooks/use-auth";
import { useIdeas } from "@/hooks/trip/use-ideas";
import { useTripStore } from "@/lib/trip-store";
import { androidClient } from "@/lib/android-release";
import { MobileBottomSheet } from "./mobile-bottom-sheet";

declare global {
  interface Window { __tripIdeaReady?: boolean }
}

export function SharedIdea({tripId}: {tripId: string}) {
  const [draft, setDraft] = useState<{text:string;url:string} | null>(null);
  const {data:trip, isError} = useTrip();
  const {data:session} = useAuth();
  const {change} = useIdeas(tripId, false);
  const role = trip?.participants.find(p=>p.id === session?.user?.id)?.role;
  const ready = !!role && !draft && !isError;
  useEffect(()=>{
    const version = androidClient(navigator.userAgent);
    if (!ready || typeof version !== "number" || version < 19 || window.top !== window) return;
    function receive(event: MessageEvent) {
      // При postWebMessage отправитель не является DOM-окном. Не принимаем
      // пересылку из iframe, со страницы либо с внешнего сайта.
      if (!event.isTrusted || event.source !== null || !window.__tripIdeaReady ||
        (event.origin && event.origin !== "null" && event.origin !== location.origin) ||
        typeof event.data !== "string" || event.data.length > 13000) return;
      try {
        const input = JSON.parse(event.data);
        if (input?.type !== "triptrek:idea" || typeof input.text !== "string" ||
          !input.text.trim() || input.text.length > 2000) return;
        const text = input.text.trim() as string;
        const url = text.match(/https:\/\/[^\s]+/i)?.[0] ?? "";
        window.__tripIdeaReady=false;
        setDraft({text:text.replace(url,"").trim(),url});
      } catch { /* Сторонние события не относятся к передаче места. */ }
    }
    window.addEventListener("message",receive);
    window.__tripIdeaReady = true;
    return ()=>{delete window.__tripIdeaReady;window.removeEventListener("message",receive);};
  },[ready]);
  function close(){
    setDraft(null);
    change.reset();
  }
  return <MobileBottomSheet open={!!draft} onOpenChange={v=>{if(!v)close();}} title="Предложить место" titleIcon={<Lightbulb className="size-5 text-primary"/>}>
    {draft && <form className="space-y-3" onSubmit={e=>{
      e.preventDefault();
      if (change.isPending || isError || (role!=="owner" && role!=="member") || !navigator.onLine) {
        if (!navigator.onLine) toast.error("Для отправки нужна сеть");
        return;
      }
      change.mutate({text:draft.text,url:draft.url || undefined},{onSuccess:()=>{
        close();
        toast.success("Добавлено в идеи поездки", {action:{label:"К маршруту",onClick:()=>useTripStore.getState().setActiveTab("itinerary")}});
      }});
    }}>
      <p className="text-sm [overflow-wrap:anywhere]">Участники поездки «{trip?.settings.title}» увидят название и ссылку после вашего подтверждения.</p>
      <label className="block text-sm">Название
        <input className="mt-1 min-h-11 w-full rounded-xl border bg-background px-3 text-base" value={draft.text}
          maxLength={200} onChange={e=>setDraft({...draft,text:e.target.value})}/></label>
      <label className="block text-sm">Ссылка
        <input type="url" className="mt-1 min-h-11 w-full rounded-xl border bg-background px-3 text-base" value={draft.url}
          onChange={e=>setDraft({...draft,url:e.target.value})}/></label>
      {change.error && <p role="alert" className="text-sm text-destructive">{change.error.message}</p>}
      {role==="viewer" ? <p>В этой поездке вы можете только просматривать идеи.</p> :
        <button type="submit" disabled={!role || isError || change.isPending || (!draft.text.trim()&&!draft.url.trim())}
          className="min-h-11 w-full rounded-xl bg-primary text-sm font-semibold text-primary-foreground disabled:opacity-50">Добавить в идеи</button>}
      <button type="button" className="min-h-11 w-full text-sm text-muted-foreground" onClick={close}>Отмена</button>
    </form>}
  </MobileBottomSheet>;
}
