// Подписка PushManager общая для браузера, а получатель уведомлений — текущий аккаунт.
// Операции сериализуем, чтобы проверка не отозвала только что созданную подписку до POST.
const route = "/api/push/subscribe";
let pending = Promise.resolve();
function sequential<T>(work: () => Promise<T>): Promise<T> {
  const operation = pending.then(work);
  pending = operation.then(() => undefined, () => undefined);
  return operation;
}

export function canPush() {
  return typeof window !== "undefined" && "Notification" in window &&
    "serviceWorker" in navigator && "PushManager" in window;
}

async function current() {
  if (!canPush()) return null;
  // При выходе не ждём ready: на устройстве без установленного SW он не разрешится.
  const reg = await navigator.serviceWorker.getRegistration("/");
  return await reg?.pushManager.getSubscription() ?? null;
}

async function detachLocal(sub: PushSubscription) {
  if (await sub.unsubscribe()) return;
  if ((await current())?.endpoint === sub.endpoint) throw new Error("Не удалось отключить уведомления в браузере");
}

async function owns(sub: PushSubscription) {
  const response = await fetch(route, { headers: { "X-Push-Endpoint": sub.endpoint }, cache: "no-store", signal: AbortSignal.timeout?.(5000) });
  if (!response.ok) throw new Error("Не удалось проверить подписку");
  const body = await response.json();
  if (typeof body?.subscribed !== "boolean") throw new Error("Не удалось проверить подписку");
  return body.subscribed;
}

export function checkDevicePush() {
  return sequential(async () => {
    const sub = await current();
    if (!sub) return false;
    if (await owns(sub)) return true;
    // На общем устройстве нельзя ни принимать уведомления старого аккаунта,
    // ни перепривязывать его endpoint к новому пользователю.
    await detachLocal(sub);
    return false;
  });
}

// Проверка сессии и профиль используют одну проверку, в том числе при прямом входе в профиль.
export function pushOptions(userId: string) {
  return {
    queryKey: ["device-push", userId] as const,
    queryFn: checkDevicePush,
    retry: false,
    staleTime: 15_000,
  };
}

// Ограничиваем и ожидание очереди, и сам PushManager. Просроченная задача
// не должна отключить подписку пользователя, который войдёт следующим.
export async function detachPushForSignOut(): Promise<boolean> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<boolean>(resolve => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(false);
    }, 3500);
  });
  try {
    return await Promise.race([
      disableDevicePush(controller.signal).then(() => !controller.signal.aborted, () => false),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export function disableDevicePush(signal?: AbortSignal) {
  return sequential(async () => {
    if (signal?.aborted) return;
    const sub = await current();
    if (signal?.aborted || !sub) return;
    // Даже при недоступности сервера отзываем адрес в браузере. Ошибку не прячем.
    const [remote, local] = await Promise.allSettled([
      fetch(route, { method: "DELETE", headers: { "X-Push-Endpoint": sub.endpoint }, signal: signal ?? AbortSignal.timeout?.(5000) }),
      detachLocal(sub),
    ]);
    if (local.status === "rejected") throw new Error("Не удалось отключить уведомления в браузере");
    if (remote.status !== "fulfilled" || (!remote.value.ok && remote.value.status !== 403)) {
      throw new Error("На устройстве уведомления отключены. Сервер не подтвердил отключение");
    }
  });
}

function applicationKey(value: string) {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "=")), ch => ch.charCodeAt(0));
}

export function enableDevicePush() {
  return sequential(async () => {
    const sub = await current();
    if (sub && await owns(sub)) return;
    if (sub) await detachLocal(sub);
    const vapid = await fetch("/api/push/vapid-public-key");
    const { publicKey } = await vapid.json().catch(() => ({}));
    if (!vapid.ok || !publicKey) throw new Error("Push не настроен на сервере");
    await navigator.serviceWorker.register("/sw.js");
    const reg = await navigator.serviceWorker.ready;
    const subscription = await reg.pushManager.subscribe({
      userVisibleOnly: true, applicationServerKey: applicationKey(publicKey),
    });
    try {
      const r = await fetch(route, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subscription: subscription.toJSON() }),
      });
      if (!r.ok) throw new Error("Не удалось сохранить подписку");
    } catch (error) {
      await detachLocal(subscription);
      throw error;
    }
  });
}
