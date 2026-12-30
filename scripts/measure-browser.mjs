// Сравнение двух локальных сборок с одинаковой поездкой. Вызывать на отдельных
// стендах с сидом «Китай», только на тестовых данных. Пример в отчёте аудита.
import assert from "node:assert/strict";
import { chromium } from "playwright";

const [before, after, size = "390", pairs = "5"] = process.argv.slice(2);
const ports = [before, after].map(Number);
const width = Number(size);
const mobile = width < 760;
assert(ports.every(n => Number.isInteger(n) && n >= 1024 && n <= 65535));
assert(width >= 320 && width <= 2560 && Number.isInteger(+pairs) && +pairs > 0 && +pairs <= 12);

const browser = await chromium.launch();
const sessions = new Map();
const baseURL = port => "http://localhost:" + port;
const results = [];
const median = values => {
  const sorted = values.slice().sort((a,b) => a - b);
  return (sorted[Math.floor((values.length - 1) / 2)] + sorted[Math.floor(values.length / 2)]) / 2;
};
try {
  for (const port of new Set(ports)) {
    const auth = await browser.newContext({ baseURL: baseURL(port) });
    const res = await auth.request.post("/api/auth/custom-login", {
      data: { email: "you@triptrek.com", password: "1234" }, maxRedirects: 0,
    });
    assert.equal(res.status(), 200);
    sessions.set(port, await auth.storageState());
    await auth.close();
  }
  for (let n = 0; n <= +pairs; n++) for (const port of (n % 2 ? ports.slice().reverse() : ports)) {
    const url = baseURL(port);
    const ctx = await browser.newContext({
      baseURL: url, viewport: { width, height: mobile ? 844 : 880 }, isMobile: mobile, hasTouch: mobile,
      storageState: sessions.get(port), serviceWorkers: "block",
    });
    const errors = [];
    const p = await ctx.newPage();
    p.on("pageerror", e => errors.push(e.message));
    const cdp = await ctx.newCDPSession(p);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: mobile ? 3 : 1 });
    await ctx.route("**/*", async r => {
      const u = new URL(r.request().url());
      if (u.origin !== url) return r.abort();
      if (mobile && (/^\/api\//.test(u.pathname) || u.pathname.endsWith(".js"))) {
        await new Promise(resolve => setTimeout(resolve, 80));
      }
      await r.continue().catch(() => {});
    });
    await p.addInitScript(() => {
      window.measure = { time: 0, shift: 0, blocking: 0 };
      const observer = new MutationObserver(() => {
        if (!document.querySelector("main")?.textContent.includes("Canton Tower")) return;
        observer.disconnect();
        requestAnimationFrame(() => requestAnimationFrame(() => { window.measure.time = Math.round(performance.now()); }));
      });
      observer.observe(document, { childList: true, subtree: true });
      new PerformanceObserver(l => {
        for (const e of l.getEntries()) if (!e.hadRecentInput) window.measure.shift += e.value;
      }).observe({ type: "layout-shift", buffered: true });
      new PerformanceObserver(l => {
        for (const e of l.getEntries()) if (e.startTime <= (window.measure.time || Infinity)) window.measure.blocking += e.duration - 50;
      }).observe({ type: "longtask", buffered: true });
    });
    const opening = async () => {
      await p.goto("/", { waitUntil: "domcontentloaded" });
      await p.waitForFunction(() => window.measure.time > 0, null, { timeout: 12500 });
      await p.waitForTimeout(510);
      return p.evaluate(() => {
        const network = performance.getEntriesByType("resource");
        const calls = Object.fromEntries(["auth/custom-session","trips","trip","route"].map(k => {
          const entries = network.filter(e => new URL(e.name).pathname === "/api/" + k);
          return [k, [entries.length, Math.round(entries[0]?.startTime || 0)]];
        }));
        const js = network.filter(e => e.name.includes("/_next/static/") && e.name.includes(".js"));
        return {
          ms: window.measure.time, shift: +window.measure.shift.toFixed(4),
          blocking: Math.round(window.measure.blocking),
          js: Math.round(js.reduce((t,e) => t + e.encodedBodySize, 0) / 1024), calls,
        };
      });
    };
    const cold = await opening();
    const saved = await opening();
    const tabs = await p.evaluate(async () => {
      const samples = [];
      const names = [["food","Что попробовать"],["phrases","Фразы в дорогу"],["timeline","Лента поездки"],
        ["journal","Первая запись"],["lodging","Где остановиться"],["dashboard","Canton Tower"]];
      const frame = () => new Promise(requestAnimationFrame);
      for (let round = 0; round < 4; round++) for (const [tab,text] of names) {
        let inserted = 0;
        const main = document.querySelector("main");
        const observer = new MutationObserver(() => {
          if (!inserted && main.textContent.includes(text)) {
            inserted = Math.round(performance.now() - t);
            observer.disconnect();
          }
        });
        observer.observe(main, { childList: true, subtree: true, characterData: true });
        const t = performance.now();
        document.querySelector('[data-tab="' + tab + '"]').click();
        do {
          await frame();
          if (performance.now() - t > 6000) throw Error("Нет текста раздела " + tab);
        } while (!document.querySelector("main")?.textContent.includes(text));
        await frame();
        observer.disconnect();
        samples.push([round, tab, Math.round(performance.now() - t), inserted]);
        await new Promise(resolve => setTimeout(resolve, 95));
      }
      return samples;
    });
    assert.deepEqual(errors, []);
    const row = { port, n, width, cold, saved, tabs };
    console.log(JSON.stringify(row));
    if (n) results.push(row);
    await ctx.close();
  }
  for (const port of new Set(ports)) {
    const data = results.filter(r => r.port === port);
    const summary = { port, width };
    for (const mode of ["cold","saved"]) {
      summary[mode] = Object.fromEntries(["ms","js","blocking","shift"].map(k => [k, median(data.map(r => r[mode][k]))]));
    }
    const repeats = data.flatMap(r => r.tabs.filter(([round]) => round > 0));
    summary.repeat = Object.fromEntries(["food","phrases","timeline","journal","lodging","dashboard","all"].map(name =>
      [name, median(repeats.filter(([,tab]) => name === "all" || tab === name).map(([, ,ms]) => ms))]));
    summary.repeatDOM = median(repeats.map(([, , ,ms]) => ms));
    summary.apiOnce = data.every(r => [r.cold,r.saved].every(m => Object.values(m.calls).every(([count]) => count === 1)));
    console.log(JSON.stringify(summary));
  }
} finally {
  await browser.close();
}
