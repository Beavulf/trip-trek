// Проверка локального index.html Safari-совместимым движком и Chromium.
// Весь трафик перехватывается, имена и записи синтетические.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium, webkit } from "playwright";

const html = await readFile(process.argv[2] ?? new URL("../mobile/ios/TripTrek/index.html", import.meta.url), "utf8");
const origin = "https://mobile.example.invalid";
const start = "/__triptrek_mobile__/";
const trip = { id: "trip-a", title: "Тестовая поездка" };
const days = [1, 2, 3].map(dayNumber => ({
  dayNumber, title: "День " + dayNumber, city: "Гуанчжоу", date: "2027-01-0" + dayNumber,
  places: [{ name: "Парк", lat: 23.12, lng: 113.27, address: "Адрес" }],
}));
for (const engine of [chromium, webkit]) {
  const browser = await engine.launch();
  try {
    for (const width of [320, 390, 1440]) {
      const ctx = await browser.newContext({
        baseURL: origin, viewport: { width, height: 844 }, isMobile: width < 600,
        hasTouch: width < 600, colorScheme: width === 320 ? "dark" : "light",
      });
      const page = await ctx.newPage();
      const errors = [];
      page.on("pageerror", e => errors.push(e.message));
      page.setDefaultTimeout(5000);
      let guest = true, revoked = false, routeDown = false, requests = 0;
      await page.route("**/*", route => {
        const { origin: site, pathname: path } = new URL(route.request().url());
        if (site !== origin) return route.abort();
        if (path === start || path === "/") {
          return route.fulfill({ contentType: "text/html;charset=utf-8", body: path === start ? html : "TripTrek" });
        }
        requests++;
        if (path === "/api/route" && routeDown) return route.fulfill({ status: 503, json: {} });
        const responses = {
          "/api/auth/custom-session": { user: guest ? null : { id: "u" } },
          "/api/trips": revoked ? [] : [trip],
          "/api/route": { meta: { ...trip, currency: "CNY" }, days },
          "/api/lodgings": [],
          "/api/phrases": [{ ru: "Билет", cn: "票", pinyin: "piào", language: "zh" }],
        };
        return path in responses ? route.fulfill({ json: responses[path] }) : route.abort();
      });
      const ready = () => page.waitForFunction(() => !document.querySelector("#refresh").disabled);
      const open = async () => {
        await page.goto(start);
        await ready();
        await page.locator("[data-id]").first().click();
        await page.locator("select").waitFor();
      };
      await page.goto(start);
      await ready();
      await page.locator("[data-op=demo]").click();
      await page.locator("select").selectOption("1");
      await page.locator("[data-section='1']").click();
      assert.equal(await page.locator(".stop").count(), 1);
      await page.locator("#back").click();
      await page.locator("[data-op=demo]").waitFor();
      guest = false;
      await open();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      const save = page.locator("[data-op=save]");
      const rect = await save.boundingBox();
      assert(rect && rect.y + rect.height < 844);
      assert.match(await page.locator(".stop a").getAttribute("href"), /^https:\/\/uri\.amap\.com\//);
      const restore = async () => {
        await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
        await ready();
      };
      await page.locator("select").selectOption("2");
      await page.locator("[data-section='2']").click();
      await page.locator("input").fill("билет");
      routeDown = true;
      await restore();
      assert.equal(await page.locator("input").inputValue(), "билет");
      assert(await page.locator("#stale").isVisible());
      assert(await save.isDisabled());
      routeDown = false;
      await page.locator("#stale").click();
      await ready();
      assert(await page.locator("#stale").isHidden());
      assert.equal(await page.locator("input").inputValue(), "билет");
      await page.locator("[data-section='0']").click();
      assert.equal(await page.locator("select").inputValue(), "2");
      await save.click();
      const before = requests;
      await page.locator("#back").click();
      const entry = page.locator("[data-id]").first();
      await entry.waitFor();
      assert.match(await entry.innerText(), /На устройстве/);
      await entry.click();
      await page.locator("select").waitFor();
      assert.equal(requests, before);
      await page.locator("select").selectOption("2");
      await page.locator("[data-section='2']").click();
      await page.locator("input").fill("билет");
      await page.evaluate(() => {
        const now = Date.now;
        const visibility = value => {
          Object.defineProperty(document, "hidden", { configurable: true, value });
          document.dispatchEvent(new Event("visibilitychange"));
        };
        Date.now = () => now() - 70_000;
        visibility(true);
        Date.now = now;
        visibility(false);
      });
      await ready();
      assert.equal(await page.locator("input").inputValue(), "билет");
      await restore();
      assert.equal(await page.locator("input").inputValue(), "билет");
      await page.locator("[data-section='0']").click();
      assert.equal(await page.locator("select").inputValue(), "2");
      await page.locator("[data-op=full]").click();
      await page.waitForURL(origin + "/?day=3");
      const state = await page.evaluate(() => JSON.parse(localStorage.getItem("triptrek-store")).state);
      assert.equal(state.currentTripId, trip.id);
      assert.equal(state.selectedDay, 3);
      await ctx.setOffline(true);
      await open();
      assert.equal(await page.locator(".status").count(), 1);
      revoked = true;
      await ctx.setOffline(false);
      await page.waitForFunction(() => !Object.keys(localStorage).some(k => k.startsWith("tt_offline_mobile_pack_")));
      await page.locator("select").waitFor({ state: "detached" });
      assert.deepEqual(errors, []);
      console.log(engine.name(), width, "OK");
      await ctx.close();
    }
  } finally { await browser.close(); }
}
