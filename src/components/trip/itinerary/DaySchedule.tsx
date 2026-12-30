"use client";

import { useState } from "react";
import { Clock3, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { clockLabel, proposeSchedule } from "@/lib/day-schedule";
import { useSchedule, dayTimings, differences, type Timings } from "@/hooks/trip/use-schedule";
import type { Day } from "@/lib/types";
import { MobileBottomSheet } from "../mobile-bottom-sheet";
import styles from "./PlanTools.module.css";

type Props = {tripId: string; day: Day; canEdit: boolean};
const field = "block w-full min-w-0 min-h-11 rounded-xl border bg-background px-2 text-base text-foreground";
const action = "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-3 text-sm font-medium hover:bg-muted";
export function DaySchedule(props: Props) {
  const [open, show] = useState(false);
  return <>
    <button className="flex flex-1 items-center justify-center gap-1.5 min-h-11 rounded-xl px-1 text-xs font-semibold hover:bg-accent sm:text-sm"
      type="button" aria-haspopup="dialog" aria-expanded={open} onClick={()=>show(true)}><Clock3 className="size-4 text-primary" aria-hidden/>Успеваем?</button>
    <MobileBottomSheet open={open} onOpenChange={show} title={"Расписание · День " + props.day.dayNumber}>
      {props.day.places.length ? <Editor {...props} /> : <p className="py-4 text-sm">Расписание появится, когда в этом дне будут места.</p>}
    </MobileBottomSheet>
  </>;
}

function Editor({tripId,day,canEdit}: Props) {
  const [expected, baseline] = useState(() => dayTimings(day));
  const [draft, write] = useState(expected);
  const [previous, undo] = useState<Timings | null>(null);
  const [delay, shift] = useState(0);
  const save = useSchedule(tripId,day.id);
  const proposal = proposeSchedule(draft, delay);
  const dirty = differences(expected,proposal.rows).length > 0;
  const outdated = JSON.stringify(expected) !== JSON.stringify(dayTimings(day));
  const invalid = proposal.rows.some(row => row.durationMin !== null && (!Number.isInteger(row.durationMin) || row.durationMin < 1 || row.durationMin > 1440)
    || row.travelMin !== null && (!Number.isInteger(row.travelMin) || row.travelMin < 0 || row.travelMin > 1440));
  const labels = new Map(day.places.map(place=>[place.id,place.name]));
  const edit = (index:number, patch:Partial<Timings[number]>) => {
    write(draft.map((row,i)=>i === index ? {...row,...patch} : row));
  };
  const submit = (next: Timings, revert=false) => save.mutate({expected,next}, {
    onSuccess: () => {
      undo(revert ? null : expected); baseline(next); write(next); shift(0);
      toast.success(revert ? "Изменения отменены" : "Расписание сохранено");
    },
    onError: () => toast.error("Не удалось сохранить время. Проверьте расписание."),
  });
  return <form className="space-y-3" onSubmit={e=>{
    e.preventDefault();
    if (canEdit && !save.isPending && !outdated && dirty && !proposal.overflow && !invalid) submit(proposal.rows);
  }}>
    <p className="text-sm text-muted-foreground">Местное время. Укажите минуты на месте и в пути до него. Закрепите время билета или брони.</p>
    {canEdit && <fieldset className={styles.offsets} disabled={save.isPending}>
      <legend className="mb-1 text-sm font-semibold">Опаздываем? Сдвиг в минутах</legend>
      {[0,15,30,45,60].map(minutes=><button type="button" key={minutes} onClick={()=>shift(minutes)} aria-pressed={delay===minutes}
        className={action + " min-w-11 border aria-pressed:bg-primary aria-pressed:text-primary-foreground"}>{minutes ? "+" + minutes : "Вовремя"}</button>)}
      <p className="mt-1 text-xs text-muted-foreground">Сдвиг учитывает паузы. Посещённые и закреплённые места сохраняют время.</p>
    </fieldset>}
    {draft.map((row,i)=>{
      const next = proposal.rows[i];
      const issue = proposal.issues.find(item=>item.id===row.id);
      return <fieldset key={row.id} disabled={!canEdit || save.isPending} className="min-w-0 space-y-2 border-t pt-3">
        <h3 className="text-sm font-semibold [overflow-wrap:anywhere]">{i+1}. {labels.get(row.id) ?? "Место убрали"}</h3>
        <div className={styles.timings + " grid gap-1.5 text-xs text-muted-foreground"}>
          <label className="min-w-0">Начало
            <input type="time" aria-label={"Начало " + (i+1)} className={field}
              value={row.startMinute==null?"":clockLabel(row.startMinute)}
              onChange={e=>{
                const parts=e.currentTarget.value.split(":").map(Number);
                edit(i,parts.length===2 ? {startMinute:parts[0]*60+parts[1]} : {startMinute:null,fixed:false});
              }}/>
          </label>
          {(["durationMin","travelMin"] as const).map(key=><label key={key} className="min-w-0">
            {key==="durationMin"?"На месте":"В пути"}
            <input type="number" placeholder="мин" min={key==="durationMin"?1:0} max={1440} inputMode="numeric"
              aria-label={(key==="durationMin"?"На месте ":"В пути ") + (i+1)} className={field} value={row[key] ?? ""}
              onChange={e=>edit(i,{[key]:e.target.value===""?null:Number(e.target.value)})}/>
          </label>)}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-1 text-sm">
          <label className="inline-flex min-h-11 items-center gap-2"><input type="checkbox" className="size-4 accent-primary"
            aria-label={"Закрепить " + (i+1)} disabled={row.startMinute==null} checked={row.fixed} onChange={e=>edit(i,{fixed:e.target.checked})}/>Закрепить</label>
          {next.startMinute!==null && next.startMinute!==row.startMinute && <strong className="text-primary">Новое время {clockLabel(next.startMinute)}</strong>}
        </div>
        {issue && <p data-timing-warning className="rounded-xl bg-amber-500/10 p-2 text-sm text-amber-900 dark:text-amber-200">{issue.text}</p>}
      </fieldset>;
    })}
    {proposal.incomplete>0 && <p className="text-xs text-muted-foreground">Не хватает данных для полной проверки. Не указано начало, длительность или время в пути. Таких мест — {proposal.incomplete}.</p>}
    {canEdit && <div className="sticky bottom-0 space-y-2 border-t bg-card py-2">
      {(outdated || save.isError) && <div role="alert" className="text-sm">
        {outdated ? "Другой участник изменил план. Сверьте его перед записью." : save.error?.message}
        <button type="button" className={action} onClick={()=>{const fresh=dayTimings(day); baseline(fresh); write(fresh); undo(null); shift(0); save.reset();}}>Взять из маршрута</button>
      </div>}
      {proposal.overflow && <p role="alert" className="text-sm">План выходит за полночь. Измените длительность или время начала.</p>}
      {invalid && <p role="alert" className="text-sm">Укажите целые минуты до 1440. Остановка занимает хотя бы минуту.</p>}
      <div className="flex flex-wrap gap-2">
        {previous && !dirty && <button type="button" className={action} disabled={outdated || save.isPending} onClick={()=>submit(previous,true)}><Undo2 className="size-4"/>Отменить</button>}
        <button type="submit" className="min-h-11 flex-1 rounded-xl bg-primary px-3 text-sm font-semibold text-primary-foreground disabled:opacity-50"
          disabled={save.isPending || !dirty || outdated || proposal.overflow || invalid}>{delay?"Применить сдвиг":"Сохранить время"}</button>
      </div>
    </div>}
  </form>;
}
