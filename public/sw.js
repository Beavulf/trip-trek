// Service Worker для TripTrek — push + умное кэширование + авто-обновление
// Версия кэша — МЕНЯТЬ ПРИ КАЖДОМ ДЕПЛОЕ!
const CACHE_VERSION = "v26-12-30-offline-walk";
const CACHE_NAME = `triptrek-${CACHE_VERSION}`;
const STATIC_ASSETS = ["/manifest.webmanifest", "/icon-192.png", "/icon-512.png"];

// В dev webpack переиспользует имена чанков. Их нельзя закреплять в кэше между сборками.
function hashedAsset(url) {
  return url.origin === self.location.origin && url.pathname.startsWith("/_next/static/") &&
    /[a-f0-9]{8,}[^/]*\.(js|css|woff2?)$/i.test(url.pathname);
}

function safeResponse(response) {
  return response.status === 200 && !response.redirected && response.type === "basic";
}

// Прямой вход сразу на / может опередить установку SW. По сигналу клиента забираем
// только общую HTML-оболочку и уже загруженные статические файлы. Данные поездки идут через API.
async function prepareShell(assets) {
  const cache = await caches.open(CACHE_NAME);
  const files = assets.slice(0, 100).map((src) => new URL(src, self.location.origin)).filter(hashedAsset);
  await Promise.allSettled(["/", ...files.map((url) => url.href)].map(async (path) => {
    if (await cache.match(path)) return;
    const shell = path === "/";
    const response = await fetch(path, { cache: shell ? "no-store" : "force-cache" });
    if (!safeResponse(response)) return;
    if (shell ? response.headers.get("content-type")?.includes("text/html")
      : !response.headers.get("cache-control")?.includes("no-store")) await cache.put(path, response);
  }));
}

// Установка — кэшируем значки и манифест. БЕЗ self.skipWaiting(): новый SW
// ждёт своей очереди, юзер решает сам по тосту «Обновить» (SKIP_WAITING ниже).
// Раньше skipWaiting в install + reload на controllerchange перезагружали
// вкладку под руками пользователя и теряли черновики (аудит 2026-10-02).
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS).catch(() => {}))
  );
});

// После обновления первое открытие может быть уже без сети. Сохраняем одну
// предыдущую версию с оболочкой, а не только новый кэш со значками.
async function previousVersions() {
  return (await caches.keys()).reverse().filter(key => key.startsWith("triptrek-") && key !== CACHE_NAME);
}

async function pruneVersions() {
  let retained = false;
  for (const key of await previousVersions()) {
    if (!retained && await (await caches.open(key)).match("/")) {
      retained = true;
    } else {
      await caches.delete(key);
    }
  }
}

async function previousAsset(request) {
  for (const key of await previousVersions()) {
    const response = await (await caches.open(key)).match(request);
    if (response) return response;
  }
}

self.addEventListener("activate", (event) => {
  event.waitUntil(pruneVersions().catch(() => undefined).then(() => self.clients.claim()));
});

// Обработка сообщения от клиента
self.addEventListener("message", (event) => {
  if (event.data?.type === "PREPARE_SHELL" && Array.isArray(event.data.assets)) {
    event.waitUntil(prepareShell(event.data.assets).catch(() => undefined));
  }
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

// Push-уведомления (Web Push с VAPID)
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data?.text() || "Новое уведомление" };
  }

  const title = data.title || "TripTrek";
  const options = {
    body: data.body || data.message || "Новое событие в поездке",
    icon: "/icon-192.png",
    badge: "/icon-192.png",
    tag: data.tag || "triptrek",
    data: { url: data.url || "/" },
    vibrate: [100, 50, 100],
    requireInteraction: false,
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

// Клик по уведомлению
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  let target = new URL("/", self.location.origin);
  try {
    const requested = new URL(event.notification.data?.url || "/", self.location.origin);
    if (requested.origin === self.location.origin) target = requested;
  } catch { /* Некорректная ссылка открывает главную. */ }
  event.waitUntil(
    clients.matchAll({ type: "window" }).then((clientList) => {
      for (const client of clientList) {
        if (client.url === target.href && "focus" in client) {
          return client.focus();
        }
      }
      if (clients.openWindow) {
        return clients.openWindow(target.href);
      }
    })
  );
});

// Fetch — умная стратегия кэширования
self.addEventListener("fetch", (event) => {
  const request = event.request;

  // Только GET
  if (request.method !== "GET") return;

  // Публичная ссылка может быть отозвана в любой момент. Её страница, изображения,
  // архив, запросы API, uploads и ответы RSC всегда проходят мимо Cache Storage.
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/p/") ||
      url.pathname.startsWith("/uploads/") || url.pathname.startsWith("/api/") ||
      url.pathname.startsWith("/socket.io/") || request.headers.has("rsc")) return;

  const navigation = request.mode === "navigate";
  // Не сохраняем параметры приглашения, сброса пароля, административные страницы и отчёты.
  // Без сети безопасные ярлыки и день открываются через общую оболочку.
  // Сами адреса с параметрами не записываем даже при доступной сети.
  const shortcut = navigation && url.pathname === "/" && /^\?(?:day=[1-9]\d{0,4}|tab=info|tab=itinerary|tab=map)$/.test(url.search);
  if (navigation && (url.pathname !== "/" || (url.search && !shortcut))) return;
  const immutable = hashedAsset(url);
  const asset = immutable || STATIC_ASSETS.includes(url.pathname);
  if (!navigation && !asset) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME).catch(() => null);
    const cached = await cache?.match(shortcut ? "/" : request).catch(() => undefined);
    // В имени чанка уже есть хеш. Повторный запрос каждого файла тормозил слабую сеть.
    if (immutable && cached) return cached;
    try {
      const response = await fetch(request);
      if (cache && !shortcut && safeResponse(response) && (navigation
        ? response.headers.get("content-type")?.includes("text/html")
        : !response.headers.get("cache-control")?.includes("no-store"))) {
        const copy = response.clone();
        event.waitUntil(cache.put(request, copy).catch(() => undefined));
      }
      return response;
    } catch {
      if (cached) return cached;
      const previous = (navigation || immutable)
        ? await previousAsset(shortcut ? "/" : request).catch(() => undefined) : undefined;
      return previous || Response.error();
    }
  })());
});
