"use client";

import { useState } from "react";
import { Check, Images } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { LANDSCAPES, type Look } from "@/lib/trip-look";
import { photoUrl } from "@/lib/memories";
import { useTripLook } from "@/hooks/trip/use-trip-look";
import { photosOptions } from "@/hooks/trip/use-photos";
import { MobileBottomSheet } from "../mobile-bottom-sheet";

const presets = {
  sunset: ["Закат", "#693746", "#ffba74"],
  ocean: ["Океан", "#074769", "#6ae4df"],
  forest: ["Тайга", "#143f37", "#a9dc91"],
  night: ["Полночь", "#24264a", "#b992ef"],
} as const;

export function LookPicker({ open, onOpenChange }: { open: boolean; onOpenChange: (value: boolean) => void }) {
  const { look, save, trip } = useTripLook();
  const [draft, setDraft] = useState<Look>(look);
  const [gallery, show] = useState(false);
  const [limit, setLimit] = useState(12);
  const { data, isFetching, isError } = useQuery({ ...photosOptions(trip), enabled: !!trip && gallery && open, staleTime: 60000 });
  const photos = data?.filter(p => !p.hiddenFromPublic && photoUrl(p.url)) ?? [];
  const [label, shade, light] = presets[draft.landscape];
  const apply = () => {
    if (!save(draft)) return toast.error("Не удалось сохранить оформление на этом устройстве.");
    onOpenChange(false);
  };

  return <MobileBottomSheet open={open} onOpenChange={onOpenChange} title="Оформление поездки">
    <div className="space-y-4 pb-2">
      <p className="text-sm text-muted-foreground">Только для тебя на этом устройстве. После выхода из аккаунта оформление сбросится.</p>
      <div className="grid grid-cols-2 gap-2">
        {LANDSCAPES.map(key => {
          const [name, dark, sky] = presets[key];
          const chosen = key === draft.landscape;
          return <button type="button" key={key} aria-pressed={chosen}
            onClick={() => setDraft({ ...draft, landscape:key })}
            className="relative flex h-20 items-end overflow-hidden rounded-2xl p-3 text-left text-sm font-bold text-white aria-pressed:ring-2 aria-pressed:ring-primary aria-pressed:ring-offset-2 aria-pressed:ring-offset-background"
            style={{ background: "linear-gradient(20deg," + dark + " 15%," + sky + ")" }}>
            <svg viewBox="0 0 165 80" preserveAspectRatio="none" className="absolute inset-0 size-full" aria-hidden>
              <circle cx="106" cy="33" r="16" fill="#fff4cc" />
              <path d="M0 49 35 18 70 40 95 33 132 55 165 27V80H0Z" fill={dark} opacity=".68" />
              <path d="M0 56Q42 36 96 53T165 43V80H0Z" fill={dark} />
            </svg>
            <span className="relative">{name}</span>
            {chosen && <Check className="absolute right-2 top-2 size-5 rounded-full bg-black/55 p-0.5" />}
          </button>;
        })}
      </div>
      <div>
        <button type="button" className="inline-flex min-h-11 items-center gap-2 text-sm font-medium" aria-expanded={gallery} onClick={() => show(!gallery)}>
          <Images className="size-4" />{draft.photo ? "Сменить фото обложки" : "Фото из галереи"}</button>
        {draft.photo && <button type="button" className="ml-3 min-h-11 text-sm text-primary" onClick={() => setDraft({ ...draft, photo:null })}>Убрать фото</button>}
        {gallery && (photos.length ? <>
          <div className="grid grid-cols-4 gap-2 p-1">{photos.slice(0,limit).map((photo,i) =>
            <button type="button" key={photo.id} aria-label={"На обложку · фото " + (i+1)} aria-pressed={draft.photo === photo.id}
              onClick={() => setDraft({ ...draft, photo:photo.id })}
              className="relative aspect-square min-h-11 rounded-xl bg-muted aria-pressed:ring-2 aria-pressed:ring-primary aria-pressed:ring-offset-2 aria-pressed:ring-offset-background">
              <img src={photoUrl(photo.thumbUrl) ? photo.thumbUrl : photo.url} alt="" className="absolute inset-0 size-full rounded-xl object-cover" loading="lazy" />
              {draft.photo === photo.id && <Check className="absolute right-1 top-1 size-5 rounded-full bg-black/65 p-0.5 text-white" />}
            </button>)}</div>
          {limit < photos.length && <button type="button" className="min-h-11 text-sm text-primary" onClick={() => setLimit(limit + 12)}>Показать ещё</button>}
        </> : <p className="text-sm text-muted-foreground">{isFetching ? "Загружаю фото…" : isError ? "Галерея недоступна." : "В поездке пока нет доступных фото. Скрытые снимки сюда не попадают."}</p>)}
      </div>
      <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 text-sm">Меньше движения
        <input type="checkbox" className="size-5 accent-primary" checked={draft.calm} onChange={e => setDraft({ ...draft, calm:e.target.checked })} />
      </label>
      <button type="button" onClick={apply} className="min-h-12 w-full rounded-xl font-semibold text-white" style={{ background:shade, borderBottom:"3px solid "+light }} title={label}>Применить</button>
    </div>
  </MobileBottomSheet>;
}
