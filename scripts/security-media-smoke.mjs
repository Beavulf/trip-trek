// Только изолированный локальный стенд с открытой регистрацией. Оставляет синтетические записи.
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { request } from "playwright";

const url = new URL(process.env.TRIPTREK_SMOKE_URL || "about:blank");
if (!["localhost", "127.0.0.1"].includes(url.hostname) || url.protocol !== "http:" || !url.port) {
  throw new Error("Укажите TRIPTREK_SMOKE_URL локального стенда с портом");
}
const contexts = [];
let step = "init";
let checks = 0;
async function session() {
  const ctx = await request.newContext({ baseURL: url.origin, maxRedirects: 0 });
  contexts.push(ctx);
  return ctx;
}
function ok(value) {
  if (!value) throw new Error(step);
  checks++;
}
async function call(ctx, method, path, status = 200, options = {}) {
  const res = await ctx.fetch(path, { method, ...options });
  if (res.status() !== status) throw new Error(step + " HTTP " + res.status() + " expected " + status);
  checks++;
  return res;
}
const post = async (ctx, path, data) => (await call(ctx, "POST", path, 200, { data })).json();
async function account(name) {
  const ctx = await session();
  const data = { email: randomUUID() + "@example.test", password: "Local8" + randomUUID(), name };
  const { id } = await post(ctx, "/api/auth/register", data);
  await post(ctx, "/api/auth/custom-login", data);
  return { ctx, id };
}
try {
  step = "accounts";
  const { ctx: owner } = await account("Путешественник");
  const { ctx: other, id: otherId } = await account("Друг");
  const anon = await session();
  const file = {
    name: "test.png", mimeType: "image/png",
    buffer: await sharp({ create: { width: 52, height: 44, channels: 3, background: "#f79812" } }).png().toBuffer(),
  };
  step = "photo";
  const trip = await post(owner, "/api/trips", { title: "Тест приватности", totalDays: 1 });
  const tripId = trip.id;
  const { days } = await (await call(owner, "GET", "/api/route?tripId=" + tripId)).json();
  const multipart = { tripId, dayId: days[0].id, file };
  const photo = await (await call(owner, "POST", "/api/photos", 200, { multipart })).json();
  const images = [photo.url, photo.thumbUrl];
  ok(images.every(s => s?.startsWith("/uploads/")) && photo.url !== photo.thumbUrl);
  for (const path of images) {
    step = "private photo";
    const get = await call(owner, "GET", path);
    ok(get.headers()["cache-control"].includes("no-store") && (await get.body()).length > 100);
    await call(owner, "HEAD", path);
    await call(anon, "HEAD", path, 404);
    await call(anon, "GET", path, 404);
    await call(other, "GET", path, 404);
  }
  step = "food";
  const data = { name: "Тест", city: "Минск", tripId };
  const dish = await post(owner, "/api/foods", data);
  const { imageUrl } = await (await call(owner, "PATCH", "/api/foods", 200, {
    multipart: { id: dish.id, file },
  })).json();
  await call(owner, "GET", imageUrl);
  await call(other, "GET", imageUrl, 404);
  await call(owner, "PATCH", "/api/foods", 400, { data: { id: dish.id, imageUrl: photo.url } });
  const { restoreImage } = await (await call(owner, "DELETE", "/api/foods?id=" + dish.id)).json();
  await call(owner, "GET", imageUrl, 404);
  const restored = await post(owner, "/api/foods", { ...data, restoreImage });
  ok(restored.imageUrl === imageUrl);
  step = "membership";
  await post(other, "/api/trips/join?code=" + trip.inviteCode, { displayName: "Коллега" });
  for (const path of [...images, imageUrl]) await call(other, "GET", path);
  step = "feedback";
  const { id } = await (await call(owner, "POST", "/api/feedback", 200, {
    multipart: { message: "Тестовая картинка", file },
  })).json();
  const { screenshotUrl } = await (await call(owner, "GET", "/api/feedback/" + id)).json();
  await call(owner, "GET", screenshotUrl);
  await call(other, "GET", screenshotUrl, 404);
  await call(anon, "GET", screenshotUrl, 404);
  step = "guest";
  const share = enabled => post(owner, "/api/trip/share", { tripId, enabled, allowDownload: true });
  const { token } = await share(true);
  const link = "/p/" + token + "/image/" + photo.id;
  const hide = hiddenFromPublic => call(owner, "PATCH", "/api/photos/" + photo.id, 200, { data: { hiddenFromPublic } });
  await call(anon, "GET", link);
  await call(anon, "GET", link + "?thumb=1");
  await call(anon, "GET", photo.url, 404);
  await hide(true);
  await call(anon, "GET", link, 404);
  await call(anon, "GET", link + "?thumb=1", 404);
  await call(other, "GET", photo.url);
  await hide(false);
  await share(false);
  await call(anon, "GET", link, 404);
  step = "revoke";
  await call(owner, "DELETE", "/api/participants/" + otherId + "?tripId=" + tripId);
  for (const path of [...images, imageUrl]) await call(other, "GET", path, 404);
  await call(other, "POST", "/api/trips/join?code=" + trip.inviteCode, 404, { data: {} });
  step = "reopen guest page";
  const fresh = await share(true);
  ok(fresh.token !== token && fresh.expiresAt);
  await call(anon, "GET", link, 404);
  await share(false);
  step = "import privacy";
  const backup = {
    app: "TripTrek", trip: { title: "Импорт", totalDays: 1, startDate: "2026-07-14" },
    days: [{ id: "day", city: "Минск", cityKey: "minsk", title: "День", dayNumber: 1, date: "2026-07-14" }],
    photos: [{ url: photo.url, dayId: "day", thumbUrl: screenshotUrl }],
    foods: [{ name: data.name, city: data.city, imageUrl }],
  };
  const skipped = await post(other, "/api/trip/import", backup);
  ok(skipped.skippedMedia === 2);
  await call(other, "GET", photo.url, 404);
  await call(other, "GET", imageUrl, 404);
  step = "import existing trip";
  await post(other, "/api/import?tripId=" + skipped.tripId, { app: backup.app, foods: backup.foods });
  await call(other, "GET", imageUrl, 404);
  step = "avatar";
  const avatar = await (await call(owner, "POST", "/api/user/avatar", 200, { multipart: { file } })).json();
  await call(owner, "GET", avatar.url);
  await call(anon, "GET", avatar.url, 404);
  await call(other, "PATCH", "/api/user", 400, { data: { avatarUrl: avatar.url } });
  step = "limit";
  await call(owner, "POST", "/api/user/avatar", 413, {
    multipart: { file: { ...file, buffer: Buffer.alloc(6 * 1024 * 1024) } },
  });
  step = "signout";
  await call(owner, "POST", "/api/auth/custom-signout");
  await call(owner, "GET", photo.url, 404);
  console.log("media smoke OK", checks);
} catch (error) {
  // Не включать пути к файлам, токены и cookies в отчёт.
  console.error("media smoke failed", error.message.startsWith(step) ? error.message : step);
  process.exitCode = 1;
} finally {
  await Promise.all(contexts.map(ctx => ctx.dispose()));
}
