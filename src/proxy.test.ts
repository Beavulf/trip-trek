import { describe, it, expect } from "vitest";
import { NextRequest } from "next/server";
import { proxy, config } from "./proxy";

const req = (path: string, cookie?: string) =>
  new NextRequest(`http://localhost${path}`, { headers: cookie ? { cookie } : {} });

describe("proxy: гость", () => {
  it("корень уводит на /login без callbackUrl: лендинг — отдельная страница /landing, корень не подменяет", () => {
    const res = proxy(req("/"));
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/login");
    expect(new URL(res.headers.get("location")!).searchParams.has("callbackUrl")).toBe(false);
    expect(res.headers.get("x-middleware-rewrite")).toBeNull();
  });

  it("с главной переносит только код приложения и метки, не меняя маршрут входа", () => {
    const res = proxy(req("/?code=ABCD2345&utm_source=site&utm_source=chat&callbackUrl=/admin&mode=login&other=1"));
    const url = new URL(res.headers.get("location")!);
    expect(url.pathname).toBe("/login");
    expect(url.search).toBe("?code=ABCD2345&utm_source=site&utm_source=chat");
    expect(new URL(proxy(req("/?code=bad!")).headers.get("location")!).search).toBe("");
  });

  it("/split/* уводит на /login и запоминает адрес (с query) для возврата после входа", () => {
    const res = proxy(req("/split/abc123?tab=balance"));
    expect(res.status).toBe(307);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.pathname).toBe("/login");
    expect(loc.searchParams.get("callbackUrl")).toBe("/split/abc123?tab=balance");
  });

  it("страница приглашения /split/join открыта гостю: превью группы он видит до регистрации", () => {
    const res = proxy(req("/split/join?code=ABCD2345"));
    expect(res.headers.get("location")).toBeNull();
    expect(res.status).toBe(200);
  });
});

describe("proxy: вошедший", () => {
  it.each(["/", "/split", "/split/abc", "/split/join"])("%s проходит", (path) => {
    const res = proxy(req(path, "next-auth.session-token=x"));
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("x-middleware-rewrite")).toBeNull();
  });
});

describe("proxy: «Сочтёмся» открывается в последней группе", () => {
  const id = "cmvkx4ll80000g2kncf4h63hq";
  const session = "next-auth.session-token=x";

  it("/split с запомненной группой ведёт прямо в неё", () => {
    const res = proxy(req("/split", `${session}; triptrek-split-last=${id}`));
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location")!).pathname).toBe(`/split/${id}`);
  });

  it("/split?all=1 — это хаб: «Все группы» не должны возвращать в последнюю", () => {
    const res = proxy(req("/split?all=1", `${session}; triptrek-split-last=${id}`));
    expect(res.headers.get("location")).toBeNull();
  });

  it("без запомненной группы или с мусором в cookie — обычный хаб, без открытого редиректа", () => {
    expect(proxy(req("/split", session)).headers.get("location")).toBeNull();
    expect(proxy(req("/split", `${session}; triptrek-split-last=../admin`)).headers.get("location")).toBeNull();
  });

  it("страницы группы и быстрой траты не перенаправляются", () => {
    for (const p of [`/split/${id}`, "/split/add"]) {
      expect(proxy(req(p, `${session}; triptrek-split-last=${id}`)).headers.get("location")).toBeNull();
    }
  });

  it("гость с cookie группы всё равно идёт на вход, а не в группу", () => {
    const res = proxy(req("/split", `triptrek-split-last=${id}`));
    expect(new URL(res.headers.get("location")!).pathname).toBe("/login");
  });
});

describe("proxy: скоуп", () => {
  it("файл нельзя прочитать через статику Next даже с cookie", () => {
    for (const cookie of [undefined, "next-auth.session-token=fixture"]) {
      const res = proxy(req("/uploads/test.jpg", cookie));
      expect(res.status).toBe(404);
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("matcher защищает загрузки, корень и «Сочтёмся», оставляя /landing открытым", () => {
    expect(config.matcher).toEqual(["/", "/uploads/:path*", "/split", "/split/:path*"]);
  });
});
