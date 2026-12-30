// Только отдельная локальная БД с открытой регистрацией. Для каждого прогона
// создаём новый аккаунт. Не пишем в отчёт значения полей, cookie и снимки.
import { randomUUID } from "node:crypto";
import { chromium } from "playwright";
import { TOTP } from "otpauth";
import { setTimeout as wait } from "node:timers/promises";

const target = new URL(process.env.TRIPTREK_SMOKE_URL || "about:blank");
if (!["localhost", "127.0.0.1"].includes(target.hostname) || target.protocol !== "http:" ||
    !target.port || target.username || target.password) throw new Error("Нужен локальный TRIPTREK_SMOKE_URL с портом.");
const baseURL = target.origin;
const email = randomUUID() + "@example.test";
const password = "Local9" + randomUUID();
const login = "/api/auth/custom-login";
const settings = "/api/auth/totp";
const browser = await chromium.launch();
let step = "Регистрация";

function check(value) {
  if (!value) throw new Error("Проверка не пройдена");
}

async function newPage(mobile = false) {
  const context = await browser.newContext({
    baseURL, serviceWorkers: "block",
    ...(mobile ? {
      userAgent: "Mozilla/5.0 (Linux; Android 15; wv) AppleWebKit/537.36 Mobile Safari/537.36 TripTrekNative/1 TripTrekAndroid/19",
      isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 },
    } : {}),
  });
  await context.route("**/*", route => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  return page;
}

const click = (page, name) => page.getByRole("button", { name, exact: true }).click();
const status = page => page.request.get(settings, { maxRedirects: 0 });
async function post(page, path, act, expected = 200) {
  const [response] = await Promise.all([
    page.waitForResponse(r => r.url() === baseURL + path && r.request().method() === "POST"),
    act(),
  ]);
  if (response.status() !== expected) {
    step += " HTTP " + response.status();
    throw new Error();
  }
  return response;
}

async function signIn(page, register = false, challenge = false) {
  await page.goto("/login?mode=" + (register ? "register" : "login"));
  if (register) await page.locator("#auth-name").fill("Тест защиты");
  await page.locator("#auth-email").fill(email);
  await page.locator("#auth-password").fill(password);
  await post(page, login, () => page.locator("#auth-password").press("Enter"), challenge ? 401 : 200);
  if (!challenge) return page.waitForURL(u => u.pathname === "/");
  await page.locator("#auth-totp").waitFor();
  check(!(await page.context().cookies()).some(c => c.name === "next-auth.session-token"));
}

async function checkCode(page, value, correct) {
  await page.locator("#auth-totp").fill(value);
  await post(page, login, () => page.locator("#auth-totp").press("Enter"), correct ? 200 : 401);
  if (correct) await page.waitForURL(u => u.pathname === "/");
  else await page.getByText(/Код не подошёл/).waitFor();
}

async function security(page) {
  await page.goto("/profile");
  await click(page, "Безопасность");
  await page.getByRole("heading", { name: "Двухэтапный вход" }).waitFor();
}

async function change(page, name, token) {
  await click(page, name);
  await page.locator("#totp-password").fill(password);
  if (token) await page.getByLabel("Новый код из приложения или резервный код").fill(token);
  return (await post(page, settings, () => click(page, name))).json();
}

try {
  const first = await newPage();
  await signIn(first, true);
  step = "Дополнительный вход до настройки";
  const previous = await newPage();
  await signIn(previous);
  step = "Настройка с повторным вводом пароля";
  await security(first);
  const deny = await first.request.post(settings, { data: { action: "start", password: randomUUID() }, maxRedirects: 0 });
  check(deny.status() === 400);
  const setup = await change(first, "Настроить защиту");
  check(typeof setup.secret === "string" && setup.uri.startsWith("otpauth://totp/"));
  check(!(await (await status(first)).json()).enabled);
  const otp = new TOTP({ secret: setup.secret });
  const used = otp.generate();
  await first.getByLabel("Шесть цифр из приложения").fill(used);
  const activated = await (await post(first, settings, () => click(first, "Включить защиту"))).json();
  check(activated.enabled && new Set(activated.codes).size === 8);
  await click(first, "Я сохранил коды");
  step = "Статус без ключа и отзыв старого устройства";
  const info = await (await status(first)).json();
  check(info.enabled && info.remaining === 8 && Object.keys(info).every(k => ["admin", "enabled", "remaining", "recovery"].includes(k)));
  check((await status(previous)).status() === 401);
  await previous.context().close();
  step = "Вход с Android и защита от повтора";
  const phone = await newPage(true);
  await signIn(phone, false, true);
  await checkCode(phone, used, false);
  if (otp.generate() === used) await wait(otp.remaining() + 150);
  await checkCode(phone, otp.generate(), true);
  step = "Выпуск новых резервных кодов";
  await security(phone);
  const fresh = await change(phone, "Получить новые коды", activated.codes[0]);
  check(fresh.codes.length === 8);
  check((await status(first)).status() === 401);
  await first.context().close();
  step = "Резервный вход, старые и одноразовые коды";
  const restored = await newPage();
  await signIn(restored, false, true);
  await click(restored, "Ввести резервный код");
  await checkCode(restored, activated.codes[1], false);
  await checkCode(restored, fresh.codes[0], true);
  const replay = await restored.request.post(login, { data: { email, password, totpCode: fresh.codes[0] }, maxRedirects: 0 });
  check(replay.status() === 401);
  const after = await (await status(restored)).json();
  check(after.remaining === 7 && after.recovery);
  step = "Отключение после восстановления";
  await security(restored);
  check(!(await change(restored, "Отключить защиту")).enabled);
  check((await status(phone)).status() === 401);
  step = "Обычный вход после отключения";
  await signIn(await newPage(true));
  console.log("MFA OK · регистрация, подтверждение, одноразовые и резервные коды, отзыв сеансов, отключение");
} catch {
  // Тексты ошибок Playwright могут содержать введённый код или пароль.
  console.error("Не удалось пройти этап проверки MFA — " + step);
  process.exitCode = 1;
} finally {
  await browser.close();
}
