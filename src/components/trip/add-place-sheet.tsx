"use client";

import { useState } from "react";
import { Check, Loader2, MapPin, Plus, Search } from "lucide-react";
import { toast } from "sonner";
import { useCreatePlace, useRouteDays, useTrip } from "@/hooks/use-trip";
import { useCurrentTripId } from "@/hooks/trip/trip-id";
import { useReverseGeocode } from "@/hooks/trip/use-geocode";
import { useAuth } from "@/hooks/use-auth";
import { useDialogA11y } from "@/hooks/use-dialog-a11y";
import { currencySymbol } from "@/lib/currencies";
import { formatLatLng } from "@/lib/utils";
import { resolveCityCoords } from "@/lib/city-coords";
import { usableAddress, validLocation } from "@/lib/map-location";
import { parseBudget, type PlaceDraft } from "@/lib/place-draft";
import { MAX_PLACE_BUDGET } from "@/lib/place-fields";
import { MobileBottomSheet } from "./mobile-bottom-sheet";
import { PlaceForm } from "./place-form";
import { MapPicker } from "./map-picker";

export interface AddPlaceData {
  lat: number;
  lng: number;
  address?: string;
  dayId?: string;
  name?: string;
  category?: string;
  /** Координаты — центр города дня, а не выбранная точка: адрес по ним подставлять нельзя */
  approximate?: boolean;
}

export function AddPlaceSheet({
  open, onOpenChange, initial, onCreated,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  initial: AddPlaceData | null;
  onCreated?: (place: AddPlaceData) => void;
}) {
  const panel = useDialogA11y(open, () => onOpenChange(false));
  if (!initial) return null;
  return (
    <MobileBottomSheet open={open} onOpenChange={onOpenChange} title="Новое место"
      panelRef={panel} role="dialog" ariaLabel="Новое место"
      titleIcon={<Plus className="size-5 text-primary" />}>
      <AddPlaceForm
        key={`${initial.dayId}-${initial.lat}-${initial.lng}-${open}`}
        initial={initial}
        onDone={(place) => {
          onOpenChange(false);
          onCreated?.(place);
        }}
        onCancel={() => onOpenChange(false)}
      />
    </MobileBottomSheet>
  );
}

function AddPlaceForm({ initial, onDone, onCancel }: {
  initial: AddPlaceData;
  onDone: (place: AddPlaceData) => void;
  onCancel: () => void;
}) {
  const tripId = useCurrentTripId();
  const route = useRouteDays();
  const trip = useTrip();
  const { data: session } = useAuth();
  const role = trip.data?.participants.find((p) => p.id === session?.user?.id)?.role;
  const canEdit = (role === "owner" || role === "member") && !trip.isError && !route.isError && !route.isPaused && !trip.isPaused;
  const create = useCreatePlace();
  const [draft, setDraft] = useState<PlaceDraft>({
    name: initial.name || "", category: initial.category || "sight", timeOfDay: "", budget: "",
    address: initial.address || "", description: "", lat: initial.lat, lng: initial.lng, dayId: initial.dayId || "",
  });
  const [mapOpen, setMapOpen] = useState(false);
  const [approximate, setApproximate] = useState(!!initial.approximate);
  const [manualAddress, setManualAddress] = useState(false);
  const [picked, setPicked] = useState(false);
  const selected = route.data?.find((d) => d.id === draft.dayId);
  const center = selected && resolveCityCoords(selected.cityKey);
  const origin = approximate && center ? center : draft;
  const lookup = !approximate && !picked && !manualAddress && !initial.address;
  const geo = useReverseGeocode(draft.lat, draft.lng, lookup);
  const address = lookup ? usableAddress(geo.data) : draft.address;
  const currency = currencySymbol(trip.data?.settings.currency);
  const amount = parseBudget(draft.budget);
  const badBudget = draft.budget.trim() !== "" && (amount === null || amount < 0 || amount > MAX_PLACE_BUDGET);
  const disabled = !canEdit || !selected || !draft.name.trim() || badBudget || create.isPending;
  const patch = (change: Partial<PlaceDraft>) => setDraft((d) => ({ ...d, ...change }));

  const submit = () => {
    if (disabled) return;
    if (approximate || !validLocation(draft)) {
      setMapOpen(true);
      return;
    }
    create.mutate({
      tripId, name: draft.name.trim(), description: draft.description.trim() || undefined,
      category: draft.category, lat: draft.lat, lng: draft.lng, dayId: draft.dayId,
      timeOfDay: draft.timeOfDay || undefined, budget: amount ?? undefined, address: address.trim() || undefined,
    }, {
      onSuccess: () => {
        toast.success("Место добавлено");
        onDone({ lat: draft.lat, lng: draft.lng, dayId: draft.dayId });
      },
    });
  };

  return (
    <div className="space-y-3">
      <div>
        <label htmlFor="place-day" className="mb-1 block text-xs text-muted-foreground">День маршрута</label>
        <select id="place-day" required value={selected?.id ?? ""} disabled={create.isPending}
          onChange={(e) => patch({ dayId: e.target.value })}
          className="min-h-11 w-full rounded-lg border border-input bg-background px-2 text-base">
          <option value="">Выберите день</option>
          {route.data?.map((d) => <option key={d.id} value={d.id}>День {d.dayNumber} · {d.city}</option>)}
        </select>
        {draft.dayId && !selected && route.data && <p role="alert" className="mt-1 text-sm">День удалён. Выберите другой.</p>}
      </div>
      <PlaceForm value={draft} onChange={patch} currency={currency} location={
        <div className="space-y-1.5">
          <label htmlFor="place-address" className="block text-xs text-muted-foreground">Адрес <span className="font-normal">· необязательно</span></label>
          <input id="place-address" name="address" type="text" autoComplete="off" maxLength={300}
            placeholder="Улица, дом или ориентир" value={address}
            onChange={(e) => { setManualAddress(true); patch({ address: e.target.value }); }}
            className="min-h-11 w-full rounded-lg border border-input bg-background px-3 text-base" />
          <div>
            <p role="status" className="text-xs text-muted-foreground">
              {approximate ? (manualAddress ? "Чтобы сохранить адрес, подтвердите точку на карте." : "Для маршрута нужна точка на карте.") :
                <>Точка выбрана · <span className="tabular-nums">{formatLatLng(draft.lat, draft.lng)}</span></>}
            </p>
            {lookup && geo.isFetching && <p className="mt-1 text-xs text-muted-foreground">Определяем адрес…</p>}
            {!approximate && !address && !(lookup && geo.isFetching) && (
              <p className="mt-1 text-xs text-muted-foreground">Адрес можно вписать вручную или сохранить только координаты.</p>
            )}
            {manualAddress && !approximate && <p className="mt-1 text-xs text-muted-foreground">Изменение текста не перемещает метку.</p>}
            <button type="button" onClick={() => setMapOpen(true)} disabled={create.isPending}
              className="mt-2 flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-primary/30 bg-primary/5 px-2 text-sm font-medium text-primary hover:bg-accent">
              {approximate ? <Search className="size-4" /> : <MapPin className="size-4" />}
              {approximate ? "Найти адрес или указать точку" : "Изменить точку на карте"}
            </button>
          </div>
        </div>
      } />
      {badBudget && <p role="alert" className="text-sm">Укажите бюджет от 0 до 1 000 000 {currency}.</p>}
      {!canEdit && <p role="alert" className="text-sm">Не удаётся подтвердить права на изменение маршрута. Проверьте подключение и доступ.</p>}
      {create.isError && <p role="alert" className="text-sm">{create.error instanceof TypeError ?
        "Нет ответа от сервера. Проверьте подключение и наличие места в маршруте." : create.error.message}</p>}
      <div className="sticky -bottom-px flex gap-2 border-t bg-card py-2">
        <button type="button" onClick={onCancel} disabled={create.isPending} className="min-h-11 rounded-xl bg-secondary px-4 text-sm font-medium">Отмена</button>
        <button type="button" onClick={submit} disabled={disabled}
          className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-primary px-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">
          {create.isPending ? <Loader2 className="size-4 motion-safe:animate-spin" /> : approximate ? <MapPin className="size-4" /> : <Check className="size-4" />}
          {create.isPending ? "Сохраняем…" : approximate ? "Выбрать точку" : "Добавить"}
        </button>
      </div>
      <MapPicker open={mapOpen} onOpenChange={setMapOpen} initialLat={origin.lat} initialLng={origin.lng}
        initialQuery={(manualAddress ? draft.address.trim() : "") || draft.name.trim()}
        approximate={approximate}
        onPick={(point) => {
          patch({ ...point, address: manualAddress ? draft.address : point.address });
          setPicked(true);
          setApproximate(false);
        }}
      />
    </div>
  );
}
