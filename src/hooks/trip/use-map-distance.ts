"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { localTodayKey } from "@/lib/lodging";
import { walkStep, walkTotals, type WalkFix } from "@/lib/map-distance";
import { beginNativeWalk, supportsNativeWalk } from "@/lib/native-walk";
import type { MapLocation } from "@/lib/map-location";
import { notifyOfflineChange, OFFLINE_UPDATE, ticketGrant, walkDistanceKey } from "@/lib/offline-copy";

type DayRef = { id: string; dayNumber: number };
export interface DistanceOptions {
  open: boolean;
  userId: string;
  tripId: string;
  days: DayRef[];
  onPosition?: (location: MapLocation) => void;
  onRecordingChange?: (dayNumber: number | null) => void;
}

const messages = {
  idle: "",
  waiting: "Уточняем местоположение…",
  walking: "Считаем пройденное. Небольшие колебания GPS пропускаем.",
  weak: "Слабый сигнал GPS. Ждём более точную позицию.",
  fast: "Слишком быстро для прогулки. Этот участок пропускаем.",
  paused: "Счётчик на паузе. Продолжить можно вручную.",
  expired: "Начался новый день. Выберите день прогулки и продолжите запись.",
  changed: "Данные изменились на устройстве. Проверьте выбранный день.",
  unavailable: "Геолокация здесь недоступна. Попробуйте открыть карту в браузере.",
  denied: "Разрешите этому сайту доступ к геолокации в настройках устройства или браузера.",
  timeout: "Не удалось поймать GPS. Выйдите на открытое место и попробуйте ещё раз.",
  storage: "Не удалось сохранить расстояние. Проверьте свободное место и доступ к хранилищу.",
  notifications: "Чтобы остановить запись с экрана блокировки, разрешите уведомления TripTrek или выключите фоновый режим.",
  gpsOff: "Включите геопозицию на телефоне и начните прогулку ещё раз.",
  precise: "Для фоновой записи разрешите TripTrek доступ к точной геопозиции.",
  connecting: "Подтвердите запуск фоновой прогулки в приложении.",
  disconnected: "Не удалось запустить фоновый счётчик. Можно продолжить с открытой картой.",
} as const;
type Status = keyof typeof messages;
type Session = { close: () => void };

function subscribe(refresh: () => void) {
  window.addEventListener("storage", refresh);
  window.addEventListener(OFFLINE_UPDATE, refresh);
  return () => {
    window.removeEventListener("storage", refresh);
    window.removeEventListener(OFFLINE_UPDATE, refresh);
  };
}
const idle = () => () => {};
const hasNative = () => window.top === window && supportsNativeWalk(navigator.userAgent);

function snapshot(user: string, trip: string) {
  // Тот же допуск поездки, что защищает локальные билеты. Сами билеты не читаем.
  if (!ticketGrant(user, trip)) return null;
  try { return localStorage.getItem(walkDistanceKey(user, trip)) ?? ""; }
  catch { return null; }
}

/** Вызывается только внутри активной карты. Закрытие шторки не мешает видеть карту при ходьбе. */
export function useMapDistance({ open, userId, tripId, days, onPosition, onRecordingChange }: DistanceOptions) {
  const active = useRef<Session | null>(null);
  const nativeAvailable = useSyncExternalStore(idle, hasNative, () => false);
  const [dayId, setDayId] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>("idle");
  // Закрытая шторка не читает хранилище при каждом движении карты.
  // Если есть запись, она следит за отзывом доступа независимо от шторки.
  const raw = useSyncExternalStore(open ? subscribe : idle, () => open ? snapshot(userId, tripId) : null, () => null);
  const { byDay, total } = useMemo(() => walkTotals(raw, days), [raw, days]);
  const key = walkDistanceKey(userId, tripId);
  const callbacks = useRef({ onPosition, onRecordingChange, days });
  useEffect(() => {
    callbacks.current = { onPosition, onRecordingChange, days };
  }, [onPosition, onRecordingChange, days]);

  useEffect(() => () => active.current?.close(), [key]);
  useEffect(() => {
    if (dayId && !days.some(d => d.id === dayId)) active.current?.close();
  }, [dayId, days]);

  function start(day: DayRef, background = false) {
    if (active.current || document.hidden) return;
    const native = background && nativeAvailable;
    if (!native && !navigator.geolocation) return setStatus("unavailable");
    const grant = ticketGrant(userId, tripId);
    if (!grant || raw === null) return setStatus("storage");
    const startedOn = localTodayKey();
    let expected = raw;
    let previous: WalkFix | null = null;
    let watch: number | undefined;
    let stopNative: (() => void) | undefined;
    let recovery: number | undefined;
    let closed = false;
    function clearRecovery() {
      window.clearTimeout(recovery);
      recovery = undefined;
    }
    function close(reason: Status = "paused") {
      if (closed) return;
      closed = true;
      clearRecovery();
      previous = null;
      active.current = null;
      unsubscribe();
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", hide);
      if (watch !== undefined) navigator.geolocation.clearWatch(watch);
      stopNative?.();
      setStatus(reason);
      setDayId(null);
      callbacks.current.onRecordingChange?.(null);
    }
    function hide() { close(); }
    function visibility() { if (!native && document.hidden) hide(); }
    function current() {
      if (closed) return false;
      if (!native && document.hidden) close();
      // У сервиса собственная проверка дня, в том числе при выключенном экране.
      // После полуночи он может ещё доставить итог вчерашней прогулки.
      else if (!native && localTodayKey() !== startedOn) close("expired");
      else if (ticketGrant(userId, tripId) !== grant || snapshot(userId, tripId) !== expected ||
               !callbacks.current.days.some(d => d.id === day.id)) close("changed");
      return !closed;
    }
    function add(meters: number) {
      if (!meters || closed) return;
      const { byDay: next } = walkTotals(expected, callbacks.current.days);
      next.set(day.id, (next.get(day.id) ?? 0) + meters);
      expected = JSON.stringify(Object.fromEntries(next));
      try {
        localStorage.setItem(key, expected);
        notifyOfflineChange();
      } catch { close("storage"); }
    }
    // Запоздалое событие после очистки копий, выхода или паузы не вернёт старую запись.
    const unsubscribe = subscribe(current);
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", hide);
    active.current = { close };
    callbacks.current.onRecordingChange?.(day.dayNumber);
    setDayId(day.id);
    setStatus(native ? "connecting" : "waiting");
    if (!current()) return;
    if (native) {
      try {
        stopNative = beginNativeWalk(step => {
          if (!current()) return;
          add(step.meters);
          if (closed) return;
          const reason = step.state === "denied" ? "precise" : step.state === "unavailable" ? "disconnected" : step.state;
          if (step.finished) {
            close(reason);
            if (reason !== "paused") toast.info(messages[reason]);
          } else setStatus(reason);
        });
      } catch { close("disconnected"); }
      return;
    }
    try {
      watch = navigator.geolocation.watchPosition(({ coords, timestamp }) => {
        if (!current()) return;
        clearRecovery();
        const fix = {
          lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy,
          time: timestamp, speed: coords.speed,
        };
        const step = walkStep(previous, fix, Date.now());
        previous = step.anchor;
        setStatus(step.status);
        if (previous === fix) callbacks.current.onPosition?.({ lat: fix.lat, lng: fix.lng });
        add(step.meters);
      }, error => {
        if (!current()) return;
        if (error.code === 1) {
          close("denied");
          toast.error(messages.denied);
          return;
        }
        // Между двумя точными отсчётами бывает краткий POSITION_UNAVAILABLE.
        // Оставляем тот же watch, не мигаем предупреждением, даём GPS восстановиться.
        if (recovery !== undefined) return;
        recovery = window.setTimeout(() => {
          if (!current()) return;
          setStatus("weak");
          recovery = window.setTimeout(() => {
            if (!current()) return;
            close("timeout");
            toast.error(messages.timeout);
          }, 25000);
        }, 1200);
      }, { enableHighAccuracy: true, maximumAge: 0, timeout: 25000 });
      if (closed) navigator.geolocation.clearWatch(watch);
    } catch { close("unavailable"); }
  }

  function clearDay(id: string, meters: number) {
    if (active.current || raw === null || raw !== snapshot(userId, tripId) || byDay.get(id) !== meters) {
      return setStatus("changed");
    }
    const next = new Map(byDay);
    next.delete(id);
    try {
      if (next.size) localStorage.setItem(key, JSON.stringify(Object.fromEntries(next)));
      else localStorage.removeItem(key);
      setStatus("idle");
      notifyOfflineChange();
      toast.success("Счётчик за день обнулён");
    } catch { setStatus("storage"); }
  }

  return {
    byDay, total, dayId, status, message: messages[status], available: raw !== null, nativeAvailable,
    start, stop: () => active.current?.close(), clearDay,
  };
}
