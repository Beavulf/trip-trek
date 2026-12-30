/**
 * Исходящие HTTP-вызовы наружу (Nominatim, Open-Meteo, курсы):
 * таймаут + один ретрай + опциональный TTL-кэш. Без этого зависший
 * внешний сервис вешает запросы приложения.
 *
 * Возвращает null при неудаче — у всех вызовов есть свои fallback'и.
 * LLM через этот модуль не ходит: все вызовы идут через `runAi`
 * (`src/lib/ai.ts`) — ретраи платных вызовов не нужны, нужен HTTP-статус
 * и `redirect:"error"` (429/403/503/502 маппятся в `aiFailResponse`).
 */

interface CacheEntry {
  at: number;
  value: unknown;
}

const cache = new Map<string, CacheEntry>();

// Верхняя планка размера кэша, чтобы Map не рос без конца
const CACHE_MAX = 500;

export interface FetchJsonOptions {
  timeoutMs?: number;
  retries?: number;
  cacheSec?: number;
  headers?: Record<string, string>;
  /** POST (LLM-вызовы); по умолчанию GET */
  method?: "GET" | "POST";
  body?: string;
  /** ретраить и на 4xx (по умолчанию — только сеть/5xx) */
  retryOn4xx?: boolean;
  /** Отмена клиентом. Таймаут отдельной попытки остаётся в силе. */
  signal?: AbortSignal;
  /** Лимит распакованного ответа до разбора JSON. */
  maxBytes?: number;
  redirect?: RequestRedirect;
  /** Для различения недоступности сервиса и отказа в поиске пути. */
  onStatus?: (status: number) => void;
}

async function boundedBytes(res: Response, maxBytes: number): Promise<Uint8Array | null> {
  if (!res.ok || !res.body || Number(res.headers.get("content-length")) > maxBytes) {
    void res.body?.cancel().catch(() => undefined);
    return null;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        void reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const result = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

async function boundedJson(res: Response, maxBytes: number): Promise<unknown> {
  const bytes = await boundedBytes(res, maxBytes);
  return bytes ? JSON.parse(new TextDecoder().decode(bytes)) : null;
}

/** Небольшие двоичные ответы. Обязательны лимит и общий дедлайн вызывающего кода. */
export async function fetchBytes(url: string, signal: AbortSignal, maxBytes: number) {
  if (signal.aborted) return null;
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "TripTrek/1.0 (travel planner app)" },
      cache: "no-store", redirect: "error", signal,
    });
    return await boundedBytes(res, maxBytes);
  } catch {
    return null;
  }
}

export async function fetchJson<T>(
  url: string,
  opts: FetchJsonOptions = {}
): Promise<T | null> {
  const { timeoutMs = 8000, retries = 1, cacheSec, headers, method = "GET", body } = opts;

  if (opts.signal?.aborted) return null;
  // Ответ с другими правилами перехода или лимитом размера нельзя взять из общего кэша URL.
  const cacheable = method === "GET" && !!cacheSec && cacheSec > 0 && !opts.redirect && opts.maxBytes === undefined && !opts.onStatus;
  if (cacheable) {
    const hit = cache.get(url);
    if (hit && Date.now() - hit.at < cacheSec * 1000) {
      return hit.value as T;
    }
  }

  for (let attempt = 0; attempt <= retries; attempt++) {
    if (opts.signal?.aborted) return null;
    try {
      const timeout = AbortSignal.timeout(timeoutMs);
      const res = await fetch(url, {
        method,
        body,
        signal: opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout,
        redirect: opts.redirect,
        ...(opts.signal ? { cache: "no-store" as const } : {}),
        headers: {
          // Nominatim требует идентифицирующий UA (политика использования)
          "User-Agent": "TripTrek/1.0 (travel planner app)",
          ...headers,
        },
      });

      opts.onStatus?.(res.status);
      if (res.ok) {
        const value = (opts.maxBytes === undefined ? await res.json() : await boundedJson(res, opts.maxBytes)) as T;
        if (cacheable) {
          if (cache.size >= CACHE_MAX) {
            // простая ротация: выкидываем первую запись
            const firstKey = cache.keys().next().value;
            if (firstKey !== undefined) cache.delete(firstKey);
          }
          cache.set(url, { at: Date.now(), value });
        }
        return value;
      }

      void res.body?.cancel().catch(() => undefined);
      // 4xx — ретраить бессмысленно (кроме явно запрошенного retryOn4xx)
      if (res.status < 500 && !opts.retryOn4xx) return null;
    } catch {
      // сеть/таймаут — на следующий круг
    }
    if (attempt < retries && !opts.signal?.aborted) {
      await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
    }
  }
  return null;
}
