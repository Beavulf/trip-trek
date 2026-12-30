import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/api-auth";
import { userRateLimit } from "@/lib/rate-limit";
import { walkingEndpoint } from "@/lib/walking-endpoint";
import { fetchJson } from "@/lib/outbound";
import { readValhalla, valhallaPayload, walkingPoints } from "@/lib/walking-route-valhalla";

const headers = { "Cache-Control": "private, no-store" };
const maxInput = 4096;
const oversize = Symbol();
let active = 0;
let pauseUntil = 0;

function problem(status: number, error: string, retryAfter?: number) {
  return NextResponse.json({error}, {
    status, headers: { ...headers, ...(retryAfter && { "Retry-After": String(retryAfter) }) },
  });
}

async function input(req: NextRequest): Promise<unknown> {
  if (!req.body || req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") return null;
  if (Number(req.headers.get("content-length")) > maxInput) return oversize;
  const reader = req.body.getReader();
  const bytes = new Uint8Array(maxInput);
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.length > maxInput) {
        void reader.cancel().catch(() => undefined);
        return oversize;
      }
      bytes.set(value, length);
      length += value.length;
    }
    return JSON.parse(new TextDecoder("utf-8", {fatal:true}).decode(bytes.subarray(0, length)));
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

export async function POST(req: NextRequest) {
  const { user, response } = await requireUser(req);
  if (response) return response;
  const limited = userRateLimit(req, user.id, "walking-route", 60, 60 * 60_000);
  if (limited) return limited;
  const data = await input(req);
  if (data === oversize) return problem(413, "Слишком большой запрос. Выберите до 15 точек.");
  const points = walkingPoints(data);
  if (typeof points === "string") return problem(400, points);
  const api = walkingEndpoint();
  if (!api) return problem(503, "Расчёт пеших маршрутов пока не подключён. Можно открыть навигатор.");
  // Защита от устаревшей конфигурации у открытой вкладки после смены поставщика.
  if (!api.internal && req.headers.get("X-TripTrek-Walk") === "internal") {
    return problem(409, "Для расчёта через внешний сервис откройте прогулку нужного дня.");
  }
  const now = Date.now();
  if (active >= (api.demo ? 1 : 3) || pauseUntil > now) {
    return problem(429, "Расчёт занят. Повторите чуть позже.", Math.max(1, Math.ceil((pauseUntil - now) / 1000)));
  }
  if (api.demo) pauseUntil = now + 1000;
  active++;
  try {
    let status = 0;
    const raw = await fetchJson<unknown>(api.url, {
      method: "POST",
      body: JSON.stringify(valhallaPayload(points)),
      headers: { "Content-Type": "application/json", "X-Client-Id": "triptrek.guild-ledger.net.by" },
      retries: 0, redirect: "error", timeoutMs: 8_000, maxBytes: 2 * 1024 * 1024,
      signal: req.signal, onStatus: code => { status = code; },
    });
    if (status === 429) {
      pauseUntil = Date.now() + 30_000;
      return problem(429, "Сервис маршрутов занят. Попробуйте через полминуты.", 30);
    }
    if ([400, 404, 422].includes(status)) {
      return problem(422, "Не нашлось пешеходного пути. Проверьте точки и доступность района в навигаторе.");
    }
    if (!raw) return problem(503, "Сервис маршрутов временно недоступен. Повторите позже или откройте навигатор.");
    const route = readValhalla(raw, points);
    if (typeof route === "string") return problem(422, route);
    return NextResponse.json(route, { headers });
  } finally {
    active--;
  }
}
