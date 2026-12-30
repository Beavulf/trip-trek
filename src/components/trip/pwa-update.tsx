"use client";

import { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { RefreshCw, X } from "lucide-react";

// Компонент для уведомления о новом обновлении PWA
// Проверяет обновления SW и показывает toast с кнопкой "Обновить"
export function PWAUpdateNotification() {
  const [showUpdate, setShowUpdate] = useState(false);
  const [waitingWorker, setWaitingWorker] = useState<ServiceWorker | null>(null);

  const requested = useRef(false);
  const [installed, setInstalled] = useState(false);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const sw = navigator.serviceWorker;
    let active = true;
    let registration: ServiceWorkerRegistration | undefined;
    let installing: ServiceWorker | null = null;
    let lastCheck = Date.now();
    const previous = sw.controller;
    const offer = (worker: ServiceWorker) => {
      if (!active || !sw.controller || worker.state !== "installed") return;
      setWaitingWorker(worker);
      setShowUpdate(true);
    };
    const stateChanged = () => {
      if (installing) offer(installing);
    };
    const observe = () => {
      installing?.removeEventListener("statechange", stateChanged);
      installing = registration?.installing ?? null;
      installing?.addEventListener("statechange", stateChanged);
      if (registration?.waiting) offer(registration.waiting);
      stateChanged();
    };
    // Providers регистрирует SW при load. На позднем открытии регистрируемый
    // worker мог уже перейти в waiting, поэтому одного updatefound недостаточно.
    void sw.ready.then(reg => {
      if (!active) return;
      registration = reg;
      reg.addEventListener("updatefound", observe);
      observe();
    }).catch(() => undefined);

    const change = () => {
      if (requested.current) {
        requested.current = false;
        window.location.reload();
        return;
      }
      // Первая установка или обновление в другом окне не прерывают ввод.
      if (previous) {
        setInstalled(true);
        setShowUpdate(true);
      }
    };
    const check = () => {
      if (document.visibilityState !== "visible" || !navigator.onLine || Date.now() - lastCheck < 900_000) return;
      lastCheck = Date.now();
      void registration?.update().catch(() => undefined);
    };
    sw.addEventListener("controllerchange", change);
    document.addEventListener("visibilitychange", check);
    return () => {
      active = false;
      installing?.removeEventListener("statechange", stateChanged);
      registration?.removeEventListener("updatefound", observe);
      sw.removeEventListener("controllerchange", change);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);

  const handleUpdate = () => {
    if (installed || waitingWorker?.state === "activated") {
      window.location.reload();
    } else if (waitingWorker) {
      requested.current = true;
      waitingWorker.postMessage({ type: "SKIP_WAITING" });
    }
    setShowUpdate(false);
  };

  return (
    <AnimatePresence>
      {showUpdate && (
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 10 }}
          transition={{ duration: 0.15 }}
          className="fixed left-4 right-4 z-[300] mx-auto max-w-sm"
          style={{ bottom: "calc(5.5rem + env(safe-area-inset-bottom, 0px))" }}
        >
          <div className="bg-card border border-primary/30 rounded-2xl shadow-2xl p-3 flex items-center gap-2">
            <div className="hidden sm:grid size-10 rounded-xl bg-primary/10 place-items-center shrink-0">
              <RefreshCw className="size-5 text-primary" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="font-semibold text-sm">Доступна новая версия</div>
              <div className="text-xs text-muted-foreground">Сохраните изменения перед перезагрузкой</div>
            </div>
            <button
              onClick={handleUpdate}
              className="shrink-0 min-h-11 rounded-lg bg-primary text-primary-foreground px-3 py-2 text-xs font-medium hover:opacity-90"
            >
              Обновить
            </button>
            <button
              onClick={() => setShowUpdate(false)}
              aria-label="Отложить обновление"
              className="shrink-0 size-11 rounded-lg hover:bg-accent grid place-items-center text-muted-foreground"
            >
              <X className="size-4" />
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
