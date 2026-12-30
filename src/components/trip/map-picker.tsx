"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Loader2, MapPin, Search, X } from "lucide-react";
import { useBodyScrollLock } from "@/hooks/use-body-scroll-lock";
import { useBackDismiss } from "@/hooks/use-back-dismiss";
import { useDialogA11y } from "@/hooks/use-dialog-a11y";
import { fetchGeocode, useAddressSearch } from "@/hooks/trip/use-geocode";
import { formatLatLng } from "@/lib/utils";
import { typedLocation, usableAddress, type AddressMatch, type MapLocation } from "@/lib/map-location";
import dynamic from "next/dynamic";
import { Skeleton } from "@/components/ui/skeleton";
import { useMapTiles } from "./map/use-map-tiles";

const PickerClient = dynamic(() => import("./map-picker-client"), {
  ssr: false,
  loading: () => <Skeleton className="h-full w-full rounded-none motion-reduce:animate-none" aria-hidden />,
});

export type MapPickerResult = AddressMatch;

interface PickerProps {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  initialLat: number;
  initialLng: number;
  initialQuery?: string;
  approximate?: boolean;
  onPick: (result: MapPickerResult) => void;
}

export function MapPicker(props: PickerProps) {
  // Новое открытие — новый сеанс. Старая точка и запоздалый ответ не попадают в следующую форму.
  if (!props.open || typeof document === "undefined") return null;
  return createPortal(<PickerSession {...props} />, document.body);
}

function PickerSession({ initialLat, initialLng, initialQuery, approximate, onPick, onOpenChange }: PickerProps) {
  const origin = { lat: initialLat, lng: initialLng };
  const [pos, setPos] = useState<MapLocation>(origin);
  const [chosen, setChosen] = useState(!approximate);
  const [text, setText] = useState(initialQuery ?? "");
  const [submitted, setSubmitted] = useState("");
  const [address, setAddress] = useState("");
  const [resolving, setResolving] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const confirmButton = useRef<HTMLButtonElement>(null);
  const search = useAddressSearch(submitted, origin);
  const tiles = useMapTiles("voyager", true);
  const close = () => {
    pending.current?.abort();
    onOpenChange(false);
  };
  useBodyScrollLock(true);
  useBackDismiss(true, close);
  const panel = useDialogA11y<HTMLDivElement>(true, (event) => {
    event.stopPropagation();
    close();
  });
  useEffect(() => () => pending.current?.abort(), []);

  const choose = (point: MapLocation, label = "") => {
    pending.current?.abort();
    setResolving(false);
    setSubmitted("");
    setPos({ lat: point.lat, lng: point.lng });
    setChosen(true);
    setAddress(label);
    if (label) setText(label);
    else if (address) setText("");
  };
  const chooseFromSearch = (point: MapLocation, label = "") => {
    choose(point, label);
    // После выбора список исчезает вместе с кнопкой в фокусе.
    requestAnimationFrame(() => confirmButton.current?.focus());
  };
  const find = () => {
    const q = text.trim();
    if (q.length < 2 || search.isFetching) return;
    const point = typedLocation(q);
    if (point) chooseFromSearch(point);
    else if (q === submitted) void search.refetch();
    else setSubmitted(q);
  };
  const confirm = async () => {
    if (!chosen || resolving || submitted) return;
    if (address) {
      onPick({ ...pos, address });
      close();
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setResolving(true);
    const result = await fetchGeocode(pos.lat, pos.lng, controller.signal).catch(() => undefined);
    if (controller.signal.aborted) return;
    onPick({ ...pos, address: usableAddress(result) });
    close();
  };

  return (
    <div ref={panel} data-map-picker role="dialog" aria-modal="true" aria-label="Выбрать точку"
      className="fixed inset-0 z-[350] flex h-dvh flex-col overflow-y-auto bg-background pt-safe"
      onClick={(event) => event.stopPropagation()}>
      <div className="relative z-10 mx-auto w-full max-w-3xl shrink-0 border-b border-border bg-card px-3 pb-3 pt-1.5 sm:rounded-b-2xl">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 font-semibold"><MapPin className="size-5 text-primary" aria-hidden />Выбрать точку</h2>
          <button type="button" onClick={close} className="grid size-11 place-items-center rounded-full hover:bg-accent" aria-label="Закрыть карту">
            <X className="size-5" />
          </button>
        </div>
        <div className="flex gap-2">
          <input ref={searchInput} type="search" value={text} aria-label="Адрес, место или координаты" placeholder="Адрес, место или координаты"
            autoComplete="off" maxLength={300} enterKeyHint="search" disabled={resolving}
            className="min-w-0 flex-1 rounded-xl border border-input bg-background px-3 text-base"
            onChange={(e) => { setText(e.target.value); setSubmitted(""); setChosen(false); setAddress(""); }}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); find(); } }} />
          <button type="button" aria-label="Найти" aria-busy={search.isFetching} disabled={resolving || text.trim().length < 2}
            onClick={find} className="flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-xl bg-primary px-3 text-sm font-medium text-primary-foreground disabled:opacity-50">
            <Search className="size-4" aria-hidden /><span className="hidden min-[380px]:inline">Найти</span>
          </button>
        </div>
        {submitted && (
          <section aria-label="Результаты поиска" className="absolute inset-x-0 top-full max-h-[48dvh] overflow-y-auto overscroll-contain border-b bg-card px-3 pb-2 shadow-lg">
            <div className="flex items-center justify-between gap-2 text-sm">
              <p role="status" className="py-2">
                {search.isFetching ? "Ищем место…" : search.isPaused ? "Для поиска нужен интернет." :
                  search.isError ? search.error.message === "limit" ? "Слишком много запросов. Попробуйте позже." :
                  "Поиск недоступен. Повторите запрос или укажите точку на карте." :
                  search.data?.length ? "Выберите адрес и проверьте город" : "Ничего не найдено. Добавьте город или страну."}
              </p>
              <button type="button" onClick={() => { setSubmitted(""); searchInput.current?.focus(); }} className="min-h-11 shrink-0 px-2 font-medium text-primary">Скрыть</button>
            </div>
            {!search.isFetching && search.data?.map((hit) => (
              <button key={`${hit.lat},${hit.lng}`} type="button" onClick={() => chooseFromSearch(hit, hit.address)}
                className="block min-h-11 w-full border-t py-2 text-left text-sm [overflow-wrap:anywhere] hover:bg-accent">
                <span className="block font-medium">{hit.address}</span>
                <span className="mt-1 block text-xs text-muted-foreground">{formatLatLng(hit.lat, hit.lng)}</span>
              </button>
            ))}
            <p className="pt-1 text-xs text-muted-foreground">© OpenStreetMap contributors</p>
          </section>
        )}
      </div>
      <div className="relative isolate min-h-36 flex-1">
        <PickerClient pos={pos} setPos={(p) => choose(p)} tiles={tiles} />
        {tiles.failed && (
          <div className="absolute inset-x-2 top-2 z-[500] ml-12 flex items-center justify-between gap-2 rounded-xl border bg-card px-3 text-xs shadow" role="status">
            <p className="py-2">Карта не загрузилась. Введите адрес или координаты, например 48.86, 2.35.</p>
            <button type="button" className="min-h-11 font-semibold text-primary" onClick={tiles.retry}>Повторить</button>
          </div>
        )}
      </div>
      <div className="mx-auto w-full max-w-3xl shrink-0 space-y-2 border-t border-border bg-card p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:rounded-t-2xl">
        <div aria-live="polite" className="text-sm">
          {!chosen ? <p>Выберите адрес из результатов или нажмите на нужное место на карте.</p> : (
            <>
              <p className="line-clamp-2 [overflow-wrap:anywhere]">{address || "Нажмите на карту или перетащите метку."}</p>
              <p className="text-xs tabular-nums text-muted-foreground">{formatLatLng(pos.lat, pos.lng)}</p>
            </>
          )}
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={close} className="min-h-11 rounded-xl bg-secondary px-4 text-sm font-medium">Отмена</button>
          <button ref={confirmButton} type="button" onClick={resolving ? () => {
            pending.current?.abort();
            onPick({ ...pos, address: "" });
            close();
          } : confirm} disabled={!chosen || !!submitted}
            className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-primary text-sm font-semibold text-primary-foreground disabled:opacity-50">
            {resolving ? <Loader2 className="size-4 motion-safe:animate-spin" /> : <Check className="size-4" />}
            {resolving ? "Не ждать адрес" : "Выбрать точку"}
          </button>
        </div>
      </div>
    </div>
  );
}
