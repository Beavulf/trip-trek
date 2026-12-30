import { afterEach, describe, expect, it, vi } from "vitest";
import { checkDevicePush, detachPushForSignOut, disableDevicePush, enableDevicePush } from "./device-push";

function device(active = true) {
  const sub = {
    endpoint: "https://push.example.test/device",
    toJSON: () => ({ endpoint: sub.endpoint }),
    unsubscribe: vi.fn(async () => { active = false; return true; }),
  };
  const reg = {
    pushManager: {
      getSubscription: async () => active ? sub : null,
      subscribe: vi.fn(async () => { active = true; return sub; }),
    },
  };
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal("window", { Notification: {}, PushManager: {} });
  vi.stubGlobal("navigator", { serviceWorker: {
    getRegistration: async () => reg,
    ready: Promise.resolve(reg),
    register: async () => reg,
  } });
  vi.stubGlobal("fetch", fetch);
  return { sub, reg, fetch };
}

afterEach(() => vi.unstubAllGlobals());

describe("Подписка на этом устройстве", () => {
  it("выход не зависает, а опоздавшее чтение устройства не удаляет следующую подписку", async () => {
    const { sub, reg, fetch } = device();
    vi.useFakeTimers();
    try {
      let finish!: (value: typeof sub) => void;
      vi.spyOn(reg.pushManager, "getSubscription").mockImplementationOnce(() =>
        new Promise<typeof sub>(resolve => { finish = resolve; })
      );
      const done = detachPushForSignOut();
      await vi.advanceTimersByTimeAsync(3501);
      expect(await done).toBe(false);
      finish(sub);
      await vi.advanceTimersByTimeAsync(0);
      expect(fetch).not.toHaveBeenCalled();
      expect(sub.unsubscribe).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
  it("при выходе удаляет только текущий адрес и отключает его в браузере", async () => {
    const { sub, fetch } = device();
    fetch.mockResolvedValue(Response.json({ ok: true }));
    await disableDevicePush();
    expect(fetch).toHaveBeenCalledExactlyOnceWith("/api/push/subscribe", expect.objectContaining({
      method: "DELETE", headers: { "X-Push-Endpoint": sub.endpoint },
    }));
    expect(sub.unsubscribe).toHaveBeenCalledOnce();
  });
  it("без подписки не отключает другие устройства", async () => {
    const { fetch } = device(false);
    await disableDevicePush();
    expect(fetch).not.toHaveBeenCalled();
  });
  it("отзывает подписку старого аккаунта только в браузере", async () => {
    const { sub, fetch } = device();
    fetch.mockResolvedValue(Response.json({ subscribed: false }));
    expect(await checkDevicePush()).toBe(false);
    expect(sub.unsubscribe).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch.mock.calls[0][1]?.method).toBeUndefined();
  });
  it("не отключает свою подписку при ошибке проверки", async () => {
    const { sub, fetch } = device();
    fetch.mockResolvedValue(new Response(null, { status: 503 }));
    await expect(checkDevicePush()).rejects.toThrow();
    expect(sub.unsubscribe).not.toHaveBeenCalled();
  });
  it("отключает локально даже при сбое сервера и не подтверждает успех", async () => {
    const { sub, fetch } = device();
    fetch.mockRejectedValue(new Error("offline"));
    await expect(disableDevicePush()).rejects.toThrow();
    expect(sub.unsubscribe).toHaveBeenCalledOnce();
  });
  it("снимает созданную подписку, если сервер не принял её", async () => {
    const { sub, fetch } = device(false);
    fetch.mockResolvedValueOnce(Response.json({ publicKey: "dGVzdA" }))
      .mockResolvedValueOnce(new Response(null, { status: 409 }));
    await expect(enableDevicePush()).rejects.toThrow();
    expect(sub.unsubscribe).toHaveBeenCalledOnce();
  });
  it("ждёт сохранения на сервер перед проверкой и отзывом при выходе", async () => {
    const { sub, fetch } = device(false);
    fetch.mockResolvedValueOnce(Response.json({ publicKey: "dGVzdA" }))
      .mockResolvedValueOnce(Response.json({ ok: true }))
      .mockResolvedValueOnce(Response.json({ subscribed: true }))
      .mockResolvedValueOnce(Response.json({ ok: true }));
    const [, enabled] = await Promise.all([enableDevicePush(), checkDevicePush(), disableDevicePush()]);
    expect(enabled).toBe(true);
    expect(sub.unsubscribe).toHaveBeenCalledOnce();
    expect(fetch.mock.calls.map(c => c[1]?.method ?? "GET")).toEqual(["GET", "POST", "GET", "DELETE"]);
  });
});
