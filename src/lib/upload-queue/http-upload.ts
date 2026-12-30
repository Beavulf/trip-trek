import { classifyUploadResponse } from "./classify";
import type { UploadOutcome, UploadRequest } from "./types";

// Несколько одновременных кадров одной поездки разделяют проверку, но её результат
// не кэшируется. После смены аккаунта, роли или возврата из фона нельзя слать файл вслепую.
const checks = new Map<string, Promise<UploadOutcome | null>>();
const denied = "Нет права добавлять фото в эту поездку. Уточните доступ у владельца.";

async function checkAccess(userId: string, tripId: string): Promise<UploadOutcome | null> {
  const key = JSON.stringify([userId, tripId]);
  const current = checks.get(key);
  if (current) return current;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12_000);
  const check = fetch(`/api/photos?tripId=${encodeURIComponent(tripId)}`, {
    method: "HEAD", headers: { "X-Upload-User": userId }, signal: ctrl.signal, cache: "no-store",
  }).then((response): UploadOutcome | null => {
    if (response.status === 204) return null;
    if (response.status === 403 || response.status === 404) return { kind: "permanent", message: denied };
    if (response.ok) return { kind: "retry", message: "Не удалось проверить доступ к поездке" };
    return classifyUploadResponse(response.status, null, response.headers.get("Retry-After"));
  }).finally(() => {
    clearTimeout(timer);
    checks.delete(key);
  });
  checks.set(key, check);
  return check;
}

/**
 * Один POST /api/photos. Ответ разбирает classifyUploadResponse; здесь только транспорт:
 *  - таймаут — без него зависшее соединение (мобильная сеть, GFW) держало слот очереди вечно,
 *    а «ретрай один раз» никогда не наступал;
 *  - отмена движком (возврат из фона / удаление кадра) отличается от таймаута и сбоя сети:
 *    первая не списывает попытку.
 */
export async function uploadPhoto(req: UploadRequest): Promise<UploadOutcome> {
  const { job, file, signal } = req;
  if (signal.aborted) return { kind: "aborted" };
  if (!job.dayId) return { kind: "permanent", message: "Не выбран день" };
  const access = await checkAccess(job.userId, job.tripId)
    .catch((): UploadOutcome => ({ kind: "retry", message: "Нет связи с сервером" }));
  if (signal.aborted) return { kind: "aborted" };
  if (access) return access;

  const fd = new FormData();
  fd.append("file", file, `photo-${job.id}.jpg`);
  fd.append("tripId", job.tripId);
  fd.append("dayId", job.dayId);
  if (job.placeId) fd.append("placeId", job.placeId);
  if (job.caption) fd.append("caption", job.caption);
  if (job.coords) {
    fd.append("lat", String(job.coords.lat));
    fd.append("lng", String(job.coords.lng));
  }
  if (job.address) fd.append("address", job.address);
  if (job.takenAt) fd.append("takenAt", new Date(job.takenAt).toISOString());
  if (job.hash) fd.append("contentHash", job.hash);
  if (req.silent) fd.append("suppressPush", "1");
  else if (req.count) fd.append("count", String(req.count));

  // ~20 КБ/с как нижняя планка скорости: 400 КБ кадр — 30 с минимум, 2,5 МБ — около двух минут
  const timeoutMs = Math.min(180_000, Math.max(30_000, file.size / 20));
  const ctrl = new AbortController();
  let timedOut = false;
  const onAbort = () => ctrl.abort();
  signal.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, timeoutMs);

  try {
    const res = await fetch("/api/photos", {
      method: "POST", headers: { "X-Upload-User": job.userId }, body: fd, signal: ctrl.signal,
    });
    if (res.status === 403) return { kind: "permanent", message: denied };
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      // Без подтверждения оставляем файл в очереди. Повтор безопасен благодаря отпечатку.
    }
    return classifyUploadResponse(res.status, body, res.headers.get("Retry-After"));
  } catch {
    if (signal.aborted) return { kind: "aborted" };
    if (timedOut) return { kind: "retry", message: "Сервер не ответил вовремя" };
    return { kind: "retry", message: "Нет связи с сервером" };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", onAbort);
  }
}
