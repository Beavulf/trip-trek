"use client";

import { useEffect, useRef } from "react";
import { io, type Socket } from "socket.io-client";
import { useQueryClient } from "@tanstack/react-query";

import type { TripSummary } from "@/lib/types";
import { useTripStore } from "@/lib/trip-store";
import { forgetOfflineTrip } from "@/lib/offline-copy";
import { getTripId, setTripId } from "./trip/trip-id";
import { isUploadBusy } from "@/lib/upload-queue/busy";
import { tripResume } from "@/lib/trip-resume";
import { watchSessionSocket } from "@/lib/session-socket";

let socket: Socket | null = null;

export function getSocket(): Socket | null {
  return socket;
}

/** Событие в window при каждом connect — подписчики (board:typing и т.п.)
 *  пересоздают подписку, когда сокет пересоздан после разрыва/смены поездки. */
export const SOCKET_READY_EVENT = "triptrek:socket-ready";

export function useWebSocket(tripId: string) {
  const qc = useQueryClient();
  const connectedRef = useRef(false);
  // Track the current tripId so cleanup can leave the right room
  const currentTripIdRef = useRef<string>("");

  useEffect(() => {
    if (!tripId || connectedRef.current) return;

    // Track the tripId we're about to join so cleanup can leave it
    currentTripIdRef.current = tripId;

    // WebSocket подключается к тому же origin что и страница
    // (server.ts: HTTP + WS на одном порту, Caddy проксирует оба)
    const wsUrl = window.location.origin;

    socket = io(wsUrl, {
      transports: ["websocket", "polling"],
      path: "/socket.io/",
      reconnection: true,
      // Аудит перфоманса 2026-09-13: раньше 10 попыток ~20 c — после сна/лагов
      // realtime умирал до перезагрузки страницы. Теперь retry бесконечный,
      // интервал растёт до 30 c и сбрасывается при успешном connect.
      reconnectionAttempts: Infinity,
      reconnectionDelay: 2000,
      reconnectionDelayMax: 30000,
    });

    let reconnect = false;
    let retryJoin: ReturnType<typeof setTimeout> | null = null;
    const activeSocket = socket;
    const stopWatchingSession = watchSessionSocket(activeSocket, qc);
    const resume = tripResume({
      connected: () => activeSocket.connected,
      available: () => navigator.onLine && document.visibilityState === "visible",
      join: () => {
        if (retryJoin) clearTimeout(retryJoin);
        activeSocket.emit("trip:join", tripId);
      },
      reconnect: () => activeSocket.disconnect().connect(),
    });
    const revokeAccess = (data: { tripId: string }) => {
      if (data.tripId !== tripId) return;
      resume.reset();
      forgetOfflineTrip(tripId);
      if (getTripId() !== tripId) return;
      const store = useTripStore.getState();
      store.setQuickAddOpen(false);
      store.setBudgetAddOpen(false);
      store.setActiveTab("dashboard");
      store.setPendingTripId(null);
      void qc.cancelQueries({ queryKey: ["trips"] });
      qc.setQueriesData<{ id: string }[]>({ queryKey: ["trips"] }, (old) => old?.filter((t) => t.id !== tripId));
      setTripId("");
      qc.removeQueries({ predicate: (q) => q.queryKey[1] === tripId });
      void qc.invalidateQueries({ queryKey: ["trips"] });
      void import("sonner").then(({ toast }) => toast.info("Доступ к поездке закрыт"));
    };
    socket.on("trip:access-revoked", revokeAccess);
    socket.on("trip:error", (data: { tripId: string; error: string }) => {
      if (data.tripId !== tripId) return;
      resume.answered();
      if (data.error === "not a member") return revokeAccess(data);
      if (retryJoin) clearTimeout(retryJoin);
      retryJoin = setTimeout(() => {
        if (socket?.connected) socket.emit("trip:join", tripId);
      }, 3000);
    });

    // Обновляем после подтверждения комнаты, чтобы не потерять события между
    // чтением HTTP и входом. При первом подключении сверяем роль без полного рефетча.
    socket.on("trip:ready", (data: { tripId: string; role: string }) => {
      if (data.tripId !== tripId) return;
      resume.answered();
      if (retryJoin) clearTimeout(retryJoin);
      const me = useTripStore.getState().currentUserId || localStorage.getItem("triptrek-current-user-id");
      const summary = qc.getQueryData<TripSummary>(["trip", tripId]);
      if (reconnect) {
        reconnect = false;
        void qc.invalidateQueries({ predicate: (q) => q.queryKey[1] === tripId || q.queryKey[0] === "trips" });
      } else if (summary?.participants.find((p) => p.id === me)?.role !== data.role) {
        void qc.invalidateQueries({ queryKey: ["trip", tripId] });
      }
      window.dispatchEvent(new Event(SOCKET_READY_EVENT));
    });

    socket.on("connect", () => {
      console.log("[WS] Connected:", socket?.id);
      connectedRef.current = true;
      socket?.emit("trip:join", tripId);
    });

    socket.on("disconnect", () => {
      resume.answered();
      reconnect = true;
      if (retryJoin) clearTimeout(retryJoin);
      connectedRef.current = false;
    });

    // Дебаунс инвалидаций: burst событий (загрузка 50 фото = 50 photo:added) схлопывается в одну
    // волну refetch'ей. Раньше таймер ставился от ПЕРВОГО события и не сдвигался — на потоке
    // событий каждые ~0,5 с refetch'и (до 1000 фото с join'ами + карта + маршрут) шли каждые
    // 400 мс у КАЖДОГО участника. Теперь ждём паузу в событиях, но не дольше MAX_WAIT.
    // Свои мутации не страдают: их onSuccess-инвалидации срабатывают мгновенно.
    const DEBOUNCE_MS = 500;
    const MAX_WAIT_MS = 4000;
    // По содержимому, а не по ссылке: 50 событий подряд — это один рефетч каждого ключа, а не 50
    const pendingKeys = new Map<string, string[]>();
    let flushTimer: ReturnType<typeof setTimeout> | null = null;
    let maxTimer: ReturnType<typeof setTimeout> | null = null;
    const flushInvalidations = () => {
      if (flushTimer) clearTimeout(flushTimer);
      if (maxTimer) clearTimeout(maxTimer);
      flushTimer = null;
      maxTimer = null;
      const batch = [...pendingKeys.values()];
      pendingKeys.clear();
      batch.forEach((k) => qc.invalidateQueries({ queryKey: k }));
    };
    const invalidateDebounced = (...keys: string[][]) => {
      keys.forEach((k) => pendingKeys.set(k.join("\u0000"), k));
      if (flushTimer) clearTimeout(flushTimer);
      flushTimer = setTimeout(flushInvalidations, DEBOUNCE_MS);
      if (!maxTimer) maxTimer = setTimeout(flushInvalidations, MAX_WAIT_MS);
    };

    // Чат не должен ждать, пока закончится загрузка целого альбома. События
    // быстрой серии объединяем в отдельное короткое окно с верхней границей.
    let boardTimer: ReturnType<typeof setTimeout> | null = null;
    let boardStart = 0;
    const queueBoard = () => {
      if (boardTimer) clearTimeout(boardTimer);
      else boardStart = Date.now();
      boardTimer = setTimeout(() => {
        boardTimer = null;
        void qc.invalidateQueries({ queryKey: ["board", tripId] });
      }, Math.max(0, Math.min(140, boardStart + 480 - Date.now())));
    };

    // Real-time events → invalidate queries
    socket.on("ideas:updated", (data: { tripId: string }) => {
      if (data.tripId === tripId) invalidateDebounced(["ideas", tripId]);
    });

    socket.on("place:updated", (data: { tripId: string }) => {
      if (data.tripId === tripId) invalidateDebounced(["route"], ["trip"], ["ideas", tripId]);
    });

    socket.on("place:created", (data: { tripId: string }) => {
      if (data.tripId === tripId) invalidateDebounced(["route"], ["trip"]);
    });

    socket.on("place:deleted", (data: { tripId: string }) => {
      if (data.tripId === tripId) invalidateDebounced(["route"], ["trip"], ["ideas", tripId]);
    });

    socket.on("photo:added", (data: { tripId: string }) => {
      if (data.tripId !== tripId) return;
      // Пока идёт СВОЯ загрузка, эхо её же кадров не рефетчим: каждый принятый кадр очередь сама
      // кладёт в кэш галереи, а один общий рефетч делает по опустошении (lib/upload-queue).
      // Чужие кадры за это время догонит тот же финальный рефетч
      if (isUploadBusy()) return;
      invalidateDebounced(["photos"], ["photos-geo"], ["route"], ["trip"]);
    });

    socket.on("photo:deleted", (data: { tripId: string }) => {
      if (data.tripId === tripId) invalidateDebounced(["photos"], ["photos-geo"], ["route"], ["trip"]);
    });

    // Правка подписи/дня/избранного/видимости — тихая синхронизация, без тостов и пушей
    socket.on("photo:updated", (data: { tripId: string }) => {
      if (data.tripId === tripId) invalidateDebounced(["photos"], ["photos-geo"]);
    });

    socket.on("expense:added", (data: { tripId: string }) => {
      if (data.tripId === tripId) invalidateDebounced(["expenses"], ["trip"]);
    });

    // Новый участник присоединился — подтянуть состав (и событие в ленте)
    socket.on("member:joined", (data: { tripId: string }) => {
      if (data.tripId === tripId) invalidateDebounced(["trip"], ["trips"]);
    });

    socket.on("expense:deleted", (data: { tripId: string }) => {
      if (data.tripId === tripId) invalidateDebounced(["expenses"], ["trip"]);
    });

    socket.on("journal:added", (data: { tripId: string }) => {
      if (data.tripId === tripId) invalidateDebounced(["journal"], ["trip"]);
    });

    socket.on("journal:deleted", (data: { tripId: string }) => {
      if (data.tripId === tripId) invalidateDebounced(["journal"], ["trip"]);
    });

    socket.on("journal:updated", (data: { tripId: string }) => {
      if (data.tripId === tripId) invalidateDebounced(["journal"]);
    });

    socket.on("board:added", (data: { tripId: string; userId?: string }) => {
      if (data.tripId === tripId) {
        queueBoard();
        // P1 #9: anti double-toast — actor уже видел toast при отправке
        // Toast для других показывается через notification (publish из ws-bus)
      }
    });

    socket.on("board:deleted", (data: { tripId: string }) => {
      if (data.tripId === tripId) queueBoard();
    });

    // P1 #7: pin sync — invalidate board (без notification "новое сообщение")
    socket.on("board:pinned", (data: { tripId: string }) => {
      if (data.tripId === tripId) queueBoard();
    });

    // Редактирование / реакции — тихая синхронизация (без тостов и push)
    socket.on("board:updated", (data: { tripId: string }) => {
      if (data.tripId === tripId) queueBoard();
    });

    socket.on("checklist:updated", (data: { tripId: string }) => {
      if (data.tripId === tripId) invalidateDebounced(["checklist"]);
    });

    // Жильё: added (с тостом) и updated (правка/удаление) обновляют один и тот же кэш
    for (const ev of ["lodging:added", "lodging:updated"]) {
      socket.on(ev, (data: { tripId: string }) => {
        if (data.tripId === tripId) invalidateDebounced(["lodgings"]);
      });
    }

    socket.on("food:updated", (data: { tripId: string }) => {
      if (data.tripId === tripId) invalidateDebounced(["foods"]);
    });

    socket.on("phrase:updated", (data: { tripId: string }) => {
      if (data.tripId === tripId) invalidateDebounced(["phrases"]);
    });

    socket.on("info:updated", (data: { tripId: string }) => {
      if (data.tripId === tripId) invalidateDebounced(["info"]);
    });

    socket.on("budget:updated", (data: { tripId: string }) => {
      if (data.tripId === tripId) invalidateDebounced(["budget-plan"], ["trip"]);
    });

    socket.on("trip:updated", (data: { tripId: string; membershipChanged?: boolean }) => {
      if (data.tripId !== tripId) return;
      if (data.membershipChanged) {
        void qc.invalidateQueries({ queryKey: ["ideas", tripId] });
        void qc.invalidateQueries({ queryKey: ["trip", tripId] });
        void qc.invalidateQueries({ queryKey: ["trips"] });
        void qc.invalidateQueries({ queryKey: ["trip-bans", tripId] });
        void qc.invalidateQueries({ queryKey: ["member-debts", tripId] });
      } else invalidateDebounced(["trip", tripId], ["trips"]);
    });
    socket.on("share:updated", (data: { tripId: string }) => {
      if (data.tripId === tripId) invalidateDebounced(["trip-share", tripId]);
    });

    // Toast + push уведомления
    // P1 #9: anti double-toast — исключаем автора (actor уже видел toast при отправке)
    socket.on("notification", (data: { type: string; message: string; emoji: string; actorUserId?: string | null }) => {
      // Бейдж уведомлений теперь живёт на WS-событии; поллинг в useNotifications
      // остался страховочным fallback'ом (60 c)
      invalidateDebounced(["notifications"]);
      // В открытом чате сообщение уже видно. Не накрываем его копией и
      // не вызываем ещё одно системное уведомление поверх серверного push.
      const chat = data.type === "board";
      if (chat && document.visibilityState === "visible" &&
          useTripStore.getState().activeTab === "board" && document.querySelector('[data-section="board"]')) return;

      // Skip toast for the actor — they already got a local success toast.
      // Also skip broken payloads ("undefined добавил…").
      const currentUserId = qc.getQueryData<{ user?: { id: string } }>(["auth-session"])?.user?.id;
      if (data.actorUserId && currentUserId && data.actorUserId === currentUserId) {
        return;
      }
      if (!data.message || data.message.startsWith("undefined ")) {
        return;
      }

      import("sonner").then(({ toast }) => {
        toast.success(data.message, {
          id: chat ? `board-${tripId}` : undefined,
          icon: data.emoji,
          duration: 4000,
        });
      });

      // Системные уведомления доставляет push-send.ts с учётом подписок
      // устройства. Разрешение браузера само по себе не означает подписку.
    });

    // bfcache: страница с открытым WebSocket не попадает в back/forward cache.
    // При уходе со страницы закрываем сокет, при возврате (persisted) — поднимаем
    // и перезапрашиваем данные: пока страница была заморожена, мир мог измениться.
    let suspended = false;
    const onVisibilityChange = () => {
      if (suspended) return;
      if (document.visibilityState === "hidden") resume.hidden();
      else resume.visible();
    };
    const onPageHide = () => {
      suspended = true;
      resume.reset();
      socket?.disconnect();
    };
    const onPageShow = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      suspended = false;
      socket?.connect();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("online", resume.online);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);

    return () => {
      stopWatchingSession();
      resume.reset();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("online", resume.online);
      if (boardTimer) clearTimeout(boardTimer);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
      if (flushTimer) clearTimeout(flushTimer);
      if (maxTimer) clearTimeout(maxTimer);
      flushTimer = null;
      maxTimer = null;
      pendingKeys.clear();
      if (retryJoin) clearTimeout(retryJoin);
      socket?.removeAllListeners();
      // Leave the old trip room before disconnecting
      const oldTripId = currentTripIdRef.current;
      if (oldTripId && socket?.connected) {
        socket.emit("trip:leave", oldTripId);
      }
      socket?.disconnect();
      socket = null;
      connectedRef.current = false;
      currentTripIdRef.current = "";
    };
  }, [tripId, qc]);
}
