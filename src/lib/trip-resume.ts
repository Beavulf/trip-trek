// После сна Android/iOS TCP может уже оборваться, хотя Socket.IO ещё считает
// себя подключённым. Используем подтверждение существующей комнаты без нового API.
export function tripResume(actions: {
  connected: () => boolean;
  available: () => boolean;
  join: () => void;
  reconnect: () => void;
}) {
  let hiddenAt: number | null = null;
  let watchdog: ReturnType<typeof setTimeout> | null = null;
  let deferred = false;

  function cancel() {
    if (watchdog !== null) clearTimeout(watchdog);
    watchdog = null;
  }

  function check() {
    if (!deferred || !actions.available()) return;
    deferred = false;
    if (!actions.connected()) {
      actions.reconnect();
      return;
    }
    // Один повтор, затем восстановлением опять управляет Socket.IO.
    watchdog = setTimeout(() => {
      watchdog = null;
      if (actions.available()) actions.reconnect();
      else deferred = true;
    }, 4000);
    actions.join();
  }

  return {
    hidden() {
      hiddenAt ??= Date.now();
      if (watchdog !== null) deferred = true;
      cancel();
    },
    visible() {
      if (hiddenAt !== null && Date.now() - hiddenAt >= 60_000) deferred = true;
      hiddenAt = null;
      check();
    },
    online: check,
    reset() {
      hiddenAt = null;
      deferred = false;
      cancel();
    },
    // Даже ответ об отсутствии доступа или недоступности БД подтверждает
    // работоспособность транспорта. Ошибку обработает штатный обработчик.
    answered() {
      deferred = false;
      cancel();
    },
  };
}
