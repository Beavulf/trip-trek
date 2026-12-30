import { NextRequest, NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { auth, limited } = vi.hoisted(() => ({ auth: vi.fn(), limited: vi.fn() }));
vi.mock("@/lib/api-auth", () => ({ requireUser: auth }));
vi.mock("@/lib/rate-limit", () => ({ userRateLimit: limited }));

const url = "https://walking.example.org/route";
const demo = "https://valhalla1.openstreetmap.de/route";
const points = [{lat:0,lng:0},{lat:0.001000123,lng:0}];
const payload = JSON.stringify({points});
const summary = {time:85,length:0.111};
const json = {trip:{
  status:0, units:"kilometers", summary, legs:[{
    summary, shape:"??o}@?", maneuvers:[{
      ...summary, instruction:"Идите по улице.", travel_mode:"pedestrian", begin_shape_index:0,
    }],
  }],
}};
const send = vi.fn<typeof fetch>();
const post = async (body=payload, headers: Record<string,string>={}, signal?: AbortSignal) => {
  const { POST } = await import("@/app/api/walking-route/route");
  return POST(new NextRequest("https://trip.example/api/walking-route", {
    method:"POST", body, signal,
    headers:{"Content-Type":"application/json", Cookie:"private-cookie", ...headers},
  }));
};

beforeEach(() => {
  vi.stubGlobal("fetch", send);
  vi.stubEnv("VALHALLA_URL", url);
  vi.stubEnv("NEXTAUTH_URL", "https://trip.example");
  auth.mockResolvedValue({user:{id:"private-user"},response:null});
  send.mockImplementation(async () => Response.json(json));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  vi.resetModules();
});

describe("POST /api/walking-route", () => {
  it("обычный просмотр карты не передаёт координаты внешнему поставщику даже после смены конфигурации", async () => {
    const headers = {"X-TripTrek-Walk":"internal"};
    expect((await post(payload, headers)).status).toBe(409);
    expect(send).not.toHaveBeenCalled();
    vi.stubEnv("VALHALLA_URL", "http://valhalla:8002/route");
    expect((await post(payload, headers)).status).toBe(200);
    expect(send).toHaveBeenCalledOnce();
  });

  it("проверяет авторизацию, лимит и JSON до обращения к провайдеру", async () => {
    auth.mockResolvedValueOnce({response:NextResponse.json({}, {status:401})});
    expect((await post()).status).toBe(401);
    limited.mockReturnValueOnce(NextResponse.json({}, {status:429}));
    expect((await post()).status).toBe(429);
    expect(limited).toHaveBeenCalledWith(expect.anything(), "private-user", "walking-route", 60, 3600000);
    expect((await post("not-json")).status).toBe(400);
    expect((await post(payload, {"Content-Type":"text/plain"})).status).toBe(400);
    expect((await post(payload, {"Content-Length":"5000"})).status).toBe(413);
    expect((await post(payload + " ".repeat(4096))).status).toBe(413);
    expect((await post(JSON.stringify({points,source:"https://another.example/"}))).status).toBe(400);
    expect(send).not.toHaveBeenCalled();
  });

  it("не включает демо на боевом домене и не отправляет точки при ошибке конфигурации", async () => {
    for (const bad of ["",demo,"https://valhalla1.openstreetmap.de./route","http://example.org/route",
      "https://abc:abc@another.example/route","https://routing.example/route?token=x","not-url"]) {
      vi.stubEnv("VALHALLA_URL",bad);
      const res = await post();
      expect(res.status).toBe(503);
      expect((await res.json()).error).toMatch(/не подключён/);
    }
    expect(send).not.toHaveBeenCalled();
  });

  it("передаёт только анонимный POST без редиректов и кэша, путь в метрах", async () => {
    const res = await post();
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    expect(await res.json()).toMatchObject({meters:111,seconds:85,path:[{lat:0,lng:0},{lat:0.001,lng:0}]});
    expect(send).toHaveBeenCalledOnce();
    const [target, init] = send.mock.calls[0];
    expect(target).toBe(url);
    expect(init).toMatchObject({method:"POST",redirect:"error",cache:"no-store"});
    expect(JSON.stringify(init)).not.toMatch(/private-user|private-cookie|001000123/);
    expect(JSON.parse(String(init?.body))).toMatchObject({
      costing:"pedestrian",language:"ru-RU",locations:[{lat:0,lon:0},{lat:0.001,lon:0}],
    });
  });

  it("разрешает только локальное демо по настройке и ограничивает частоту", async () => {
    vi.stubEnv("VALHALLA_URL",demo);
    vi.stubEnv("NEXTAUTH_URL","http://localhost:3339");
    expect((await post()).status).toBe(200);
    expect((await post()).status).toBe(429);
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0][1]?.headers).toHaveProperty("X-Client-Id");
  });

  it("прерывает лишние запросы и учитывает отказ 429 сервиса", async () => {
    vi.stubEnv("VALHALLA_URL","http://valhalla:8002/route");
    const controller = new AbortController();
    controller.abort();
    expect((await post(payload,{},controller.signal)).status).toBe(503);
    expect(send).not.toHaveBeenCalled();
    send.mockResolvedValueOnce(new Response("", {status:429}));
    expect((await post()).headers.get("Retry-After")).toBe("30");
    expect((await post()).status).toBe(429);
    expect(send).toHaveBeenCalledOnce();
  });

  it("не возвращает прямую линию при сбоях, превышении размера или отсутствии пути", async () => {
    send.mockResolvedValueOnce(new Response("private", {status:400}));
    send.mockResolvedValueOnce(new Response("private", {status:503}));
    send.mockResolvedValueOnce(new Response("[]", {headers:{"Content-Length":"2097153"}}));
    send.mockResolvedValueOnce(Response.json({trip:{}}));
    send.mockRejectedValueOnce(new Error("private"));
    for (const code of [422,503,503,422,503]) {
      const res = await post();
      expect(res.status).toBe(code);
      expect(await res.text()).not.toMatch(/private|path|lat|lng/i);
    }
    expect(send).toHaveBeenCalledTimes(5);
  });
});
