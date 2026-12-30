// Создаёт два аккаунта и поездку на отдельном локальном стенде с открытой регистрацией.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";

const url = new URL(process.env.TRIPTREK_SMOKE_URL || "about:blank");
if (!["localhost", "127.0.0.1"].includes(url.hostname) || url.protocol !== "http:" || !url.port || url.username || url.password) {
  throw new Error("Укажите TRIPTREK_SMOKE_URL локального тестового стенда с отдельной БД, включая порт.");
}
const baseURL = url.origin;
const browser = await chromium.launch();
const errors = [];
async function newPage(options = {}) {
  const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, serviceWorkers: "block", ...options });
  await context.route("**/*", (route) => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  page.on("pageerror", (e) => errors.push(e.message));
  return page;
}

async function register(page, name) {
  await page.locator("#auth-name").fill(name);
  await page.locator("#auth-email").fill(randomUUID() + "@example.test");
  await page.locator("#auth-password").fill("Test9" + randomUUID());
  await page.locator("#auth-password").press("Enter");
  await page.waitForURL((u) => u.pathname === "/");
}

async function checkAndroidDownload(page, section, release) {
  const card = page.locator(`[data-android="${section}"]`);
  const link = card.getByRole("link", { name: /Скачать для Android/ });
  await link.waitFor();
  assert((await link.innerText()).includes(release.version));
  assert.equal(await link.getAttribute("href"), "/api/android/download?version=" + release.code);
  const url = page.url();
  const [file] = await Promise.all([page.waitForEvent("download"), link.click()]);
  assert.equal(file.suggestedFilename(), "TripTrek-" + release.version + ".apk");
  assert.equal(createHash("sha256").update(await readFile(await file.path())).digest("hex"), release.sha256);
  assert.equal(page.url(), url, "Скачивание не должно закрывать текущую страницу");
}

try {
  const owner = await newPage();
  await owner.goto("/");
  await owner.waitForURL((u) => u.pathname === "/login");

  // Воспроизводим медленную загрузку JS. До гидрации форма ничего не отправляет.
  const posts = [];
  owner.on("request", (req) => {
    const { pathname, searchParams } = new URL(req.url());
    if (req.method() === "POST" && pathname.startsWith("/api/auth/")) posts.push(pathname);
    if (req.isNavigationRequest() && (searchParams.has("email") || searchParams.has("password"))) errors.push("Данные формы в URL");
  });
  const slow = await newPage();
  let resume;
  const gate = new Promise((resolve) => { resume = resolve; });
  await slow.route("**/_next/static/**/*.js*", async (r) => { await gate; await r.continue(); });
  try {
    await slow.goto("/login?mode=register", { waitUntil: "commit" });
    await slow.locator("#auth-password").waitFor();
    assert.equal(await slow.locator("form").first().getAttribute("method"), "post");
    assert(await slow.locator("#auth-password").isDisabled());
    assert(await slow.locator("button[type=submit]").first().isDisabled());
  } finally {
    resume();
  }
  await slow.locator("#auth-name").fill("Проверка");
  await slow.close();

  await owner.goto("/login?mode=register");
  await register(owner, "Аня");
  assert.deepEqual(posts, ["/api/auth/register", "/api/auth/custom-login"]);
  await owner.getByText("Куда поедем?").waitFor();
  const click = (name) => owner.getByRole("button", { name, exact: true }).first().click();
  await click("Создать или присоединиться");
  await click("С нуля");
  await owner.locator("#trip-title").fill("Поездка в Лиссабон");
  await owner.locator("#trip-destination").fill("Лиссабон");
  await owner.locator("#trip-start").fill("2035-03-19");
  await owner.locator("#trip-budget").fill("0");
  const created = owner.waitForResponse((r) => r.url().endsWith("/api/limits") && r.request().method() === "POST");
  await click("Создать поездку");
  const response = await created;
  assert(response.ok());
  const trip = await response.json();
  assert.equal(trip.totalBudget, 0);
  assert.equal(trip.endDate.slice(0, 10), "2035-03-30");
  await owner.locator('[data-day-chip="12"]').waitFor();
  const { days } = await (await owner.request.get("/api/route?tripId=" + trip.id)).json();
  assert.equal(days.length, 12);
  await click("Все разделы");
  await owner.getByRole("dialog", { name: "Все разделы" }).getByText("Дневник", { exact: true }).click();
  const draft = owner.locator("main textarea").first();
  await draft.fill("Проверка черновика");
  await click("Все разделы");
  await owner.getByRole("dialog", { name: "Все разделы" }).getByText("Жильё", { exact: true }).click();
  await owner.getByRole("dialog", { name: "Все разделы" }).waitFor({ state: "hidden" });
  await click("Все разделы");
  await owner.getByRole("dialog", { name: "Все разделы" }).getByText("Дневник", { exact: true }).click();
  assert.equal(await draft.inputValue(), "Проверка черновика");
  assert(await owner.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

  const guest = await newPage();
  let joins = 0;
  let joinedRoom = false;
  guest.on("websocket", (socket) => {
    socket.on("framereceived", ({ payload }) => {
      if (typeof payload === "string" && payload.includes('"trip:ready"') && payload.includes(trip.id)) joinedRoom = true;
    });
  });
  guest.on("request", (r) => { if (new URL(r.url()).pathname === "/api/trips/join" && r.method() === "POST") joins++; });
  await guest.goto("/join/" + trip.inviteCode);
  await guest.getByRole("link", { name: "Создать аккаунт" }).click();
  await register(guest, "Лена");
  await guest.waitForFunction((id) => localStorage.getItem("triptrek-current-trip") === id, trip.id);
  await guest.locator("main h1").first().waitFor();
  const deadline = Date.now() + 10_000;
  while (!joinedRoom && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
  assert(joinedRoom, "Второй клиент не получил trip:ready");
  assert.equal(joins, 1);
  // Событие после подписки должно обновить открытый Обзор второго клиента.
  const added = await owner.request.post("/api/places", { data: {
    tripId: trip.id, dayId: days[0].id, lat: 38.692, lng: -9.215,
    category: "sight", name: "Башня Белен", timeOfDay: "morning",
  } });
  assert(added.ok());
  await guest.getByText("Башня Белен", { exact: true }).first().waitFor();
  // Запрос изменился до старта нового поиска. Enter не должен отправить
  // пользователя на страницу старого результата, а поле должно стоять на месте.
  await click("Поиск");
  const search = owner.getByRole("dialog", { name: "Поиск по поездке" });
  const term = search.getByRole("textbox");
  await term.waitFor();
  const top = await term.boundingBox();
  await term.fill("Белен");
  await search.getByRole("button", { name: /Башня Белен/ }).waitFor();
  assert(Math.abs((await term.boundingBox()).y - top.y) < 2);
  await term.fill("нетсовпадений");
  await term.press("Enter");
  await search.getByText(/Ничего не найдено/).waitFor();
  await term.press("Escape");
  await search.waitFor({ state: "hidden" });
  await click("Ещё");
  await owner.getByRole("dialog").getByRole("button", { name: "О поездке", exact: true }).click();
  const about = owner.getByRole("dialog", { name: "О поездке" });
  await about.waitFor();
  await owner.keyboard.press("Escape");
  await about.waitFor({ state: "hidden" });
  await click("Быстрое добавление");
  const quick = owner.getByRole("dialog", { name: "Быстрое добавление" });
  const modes = quick.getByRole("tablist", { name: "Тип записи" });
  await modes.getByRole("tab", { name: /Трата/ }).click();
  await quick.locator("#quick-amount").waitFor();
  const row = await modes.boundingBox();
  await modes.getByRole("tab", { name: /Заметка/ }).click();
  await quick.getByRole("textbox").first().waitFor();
  assert(Math.abs((await modes.boundingBox()).y - row.y) < 2);
  await owner.keyboard.press("Escape");
  await quick.waitFor({ state: "hidden" });
  assert.notEqual(await owner.evaluate(() => getComputedStyle(document.body).overflowY), "hidden");

  // Первый визит на новом устройстве. После активации SW проверяем настоящую
  // перезагрузку без сети и чтение именно той записи, которую вернул сервер.
  const info = await owner.request.post("/api/info", {
    data: { tripId: trip.id, type: "other", title: "Адрес отеля", content: "Набережная 12" },
  });
  assert(info.ok());
  const phone = await newPage({
    serviceWorkers: "allow", storageState: { cookies: await owner.context().cookies(), origins: [] },
  });
  // Остановим файлы приложения. Запросы корневого документа уже должны
  // начаться, а после гидрации не должно быть второго комплекта ответов.
  const calls = new Map(["auth/custom-session", "trips", "trip", "route"].map(k => ["/api/" + k, 0]));
  const count = (request) => {
    const path = new URL(request.url()).pathname;
    if (calls.has(path) && request.method() === "GET") calls.set(path, calls.get(path) + 1);
  };
  phone.on("request", count);
  let release;
  const scriptsReady = new Promise(resolve => { release = resolve; });
  const js = "**/_next/static/**/*.js*";
  await phone.route(js, async r => { await scriptsReady; await r.continue(); });
  try {
    const routeStarted = phone.waitForRequest(r => new URL(r.url()).pathname === "/api/route", { timeout: 10_000 });
    await phone.goto("/", { waitUntil: "commit" });
    await routeStarted;
  } finally {
    release();
  }
  await phone.waitForFunction(() => !!navigator.serviceWorker.controller);
  await phone.locator("main h1").first().waitFor();
  await phone.unroute(js);
  phone.off("request", count);
  for (const [path, hits] of calls) assert.equal(hits, 1, "Повтор при запуске " + path);
  await phone.getByRole("button", { name: "Все разделы" }).click();
  await phone.getByRole("dialog", { name: "Все разделы" }).getByText("Справка", { exact: true }).click();
  const reference = phone.getByRole("tab", { name: /Справка/ });
  await reference.click();
  const address = phone.getByText("Адрес отеля", { exact: true }).first();
  await address.waitFor();
  await phone.getByRole("button", { name: "Сохранить без сети" }).click();
  await phone.getByRole("button", { name: "Открыть копию" }).waitFor();
  await phone.waitForFunction(async () => !!(await caches.match("/")));
  await phone.locator('[data-tab="dashboard"]').click();
  await phone.locator("main h1").first().waitFor();
  const bell = phone.getByRole("button", { name: /^Уведомления и обновления/ });
  await bell.click();
  const notifications = phone.getByRole("dialog", { name: "Уведомления и обновления" });
  await notifications.getByRole("tab", { name: /Обновления/ }).click();
  await notifications.getByText("В дорогу без интернета", { exact: true }).click();
  await notifications.getByRole("button", { name: "Обновления", exact: true }).click();
  await notifications.getByRole("button", { name: "Закрыть", exact: true }).click();
  await notifications.waitFor({ state: "hidden" });
  await phone.context().setOffline(true);
  await phone.reload({ waitUntil: "domcontentloaded" });
  await phone.getByRole("button", { name: "Справка и чек-лист" }).click();
  await reference.click();
  await address.waitFor();
  await phone.getByText(/Сохранённые данные/).waitFor();
  await phone.goto("/?day=2", { waitUntil: "domcontentloaded" });
  const packDay = phone.getByRole("combobox", { name: "День маршрута" });
  await packDay.waitFor();
  assert.equal(await packDay.inputValue(), "1", "Без сети открывается выбранный день сохранённого маршрута");
  await packDay.selectOption("2");
  await phone.getByText("Записать личную трату",{exact:true}).click();
  await phone.getByLabel("Сумма в USD",{exact:true}).fill("12,75");
  await phone.getByLabel("На что потратили",{exact:true}).fill("Проезд в метро");
  await phone.getByRole("button",{name:"Сохранить трату",exact:true}).click();
  await phone.getByText(/Ожидают отправки · 1/).waitFor();
  // Сервер принял запись, но телефон потерял ответ. Повтор с тем же ключом
  // должен вернуть прежнюю запись и не изменить итог второй раз.
  let attempts = 0;
  await phone.route("**/api/expenses", async r => {
    if (r.request().method() !== "POST") return r.continue();
    const response = await r.fetch();
    if (++attempts === 1) return r.abort();
    await r.fulfill({ response });
  });
  await phone.context().setOffline(false);
  await phone.getByText(/Остались неотправленные траты/).waitFor();
  assert.equal(await packDay.inputValue(), "2", "При появлении сети выбранный день остаётся на экране");
  await phone.getByRole("button",{name:"Отправить",exact:true}).first().click();
  await phone.getByText(/Ожидают отправки · 1/).waitFor({ state:"hidden" });
  const synced = await (await phone.request.get("/api/expenses?tripId=" + trip.id)).json();
  assert.equal(attempts, 2);
  assert.equal(synced.filter(e => e.description === "Проезд в метро" && e.amount === 12.75).length, 1);
  await phone.getByText(/Сохранённые данные/).waitFor({ state: "hidden" });
  const androidRelease = JSON.parse(await readFile(new URL("../mobile/release/android.json", import.meta.url), "utf8"));
  const visitor = await newPage();
  await visitor.goto("/login?mode=login");
  await visitor.locator("#auth-email").fill("demo@example.test");
  await checkAndroidDownload(visitor, "login", androidRelease);
  assert.equal(await visitor.locator("#auth-email").inputValue(), "demo@example.test");
  await visitor.setViewportSize({ width: 1440, height: 900 });
  await visitor.goto("/landing");
  await checkAndroidDownload(visitor, "landing", androidRelease);
  await owner.goto("/profile");
  await checkAndroidDownload(owner, "profile", androidRelease);
  // Старая вкладка узнаёт о выпуске через общий опрос. Проверяем без замены APK на диске.
  const native = await newPage({
    userAgent: "Mozilla/5.0 (Android 15; wv) TripTrekNative/1 TripTrekAndroid/" + androidRelease.code,
  });
  let announce;
  const published = new Promise(resolve => { announce = resolve; });
  const nextCode = androidRelease.code + 1;
  await native.route(baseURL + "/api/app-status", async route => {
    const response = await route.fetch();
    const json = await response.json();
    await published;
    json.android = { ...json.android, code: nextCode, version: "next-preview" };
    await route.fulfill({ response, json });
  });
  await native.goto("/login?mode=login", { waitUntil: "domcontentloaded" });
  const android = native.locator("[data-android=login]");
  await android.getByText("Установлена последняя версия").waitFor();
  await native.locator("#auth-email").fill("demo@example.test");
  announce();
  const update = android.getByRole("link", { name: /Скачать обновление/ });
  await update.waitFor();
  assert.equal(await update.getAttribute("href"), "/api/android/download?version=" + nextCode);
  assert((await update.innerText()).includes("next-preview"));
  assert.equal(await native.locator("#auth-email").inputValue(), "demo@example.test");
  console.log("Проверены версия и скачивание Android APK со входа, лендинга и из профиля.");
  assert.deepEqual(errors, []);
  console.log("Проверены вход, создание поездки, черновик, приглашение, обновление второго клиента, поиск, панели, копия поездки и повторная отправка траты после потери связи.");
} finally {
  await browser.close();
}
