import { afterEach, describe, expect, it, vi } from "vitest";
import { submitAuth } from "./submit-auth";

const form = {
  mode: "register" as const, email: "  demo@example.org  ", password: "example1", name: " Анна ",
  invite: " AB123456 ", inviteRequired: true, emoji: null, color: null,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("регистрация и последующий вход", () => {
  it("при ошибке кода возвращает пользователя к полю регистрации", async () => {
    const post = vi.fn().mockResolvedValue(Response.json({ error: "Введите инвайт-код" }, { status: 400 }));
    vi.stubGlobal("fetch", post);
    expect(await submitAuth(form)).toMatchObject({ mode: "register", issue: { field: "invite" } });
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("при обрыве связи после регистрации повторяет только вход", async () => {
    const post = vi.fn()
      .mockResolvedValueOnce(Response.json({ id: "demo" }))
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(Response.json({ id: "demo" }));
    vi.stubGlobal("fetch", post);
    const result = await submitAuth(form);
    expect(result?.mode).toBe("login");
    expect(result?.issue.message).toMatch(/Аккаунт создан.*Нет связи/);
    expect(await submitAuth({ ...form, mode: result!.mode })).toBeNull();
    expect(post.mock.calls.map(([url]) => url)).toEqual([
      "/api/auth/register", "/api/auth/custom-login", "/api/auth/custom-login",
    ]);
    expect(JSON.parse(post.mock.calls[0][1].body)).toMatchObject({
      name: "Анна", email: "demo@example.org", inviteCode: "AB123456",
    });
    expect(JSON.parse(post.mock.calls[2][1].body)).toEqual({ email: "demo@example.org", password: form.password });
  });

  it("при ошибке прокси на входе тоже сохраняет созданный аккаунт", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ id: "demo" }))
      .mockResolvedValueOnce(new Response("Bad gateway", { status: 502 })));
    expect(await submitAuth(form)).toMatchObject({
      mode: "login", issue: { message: expect.stringMatching(/Аккаунт создан.*недоступен/) },
    });
  });
});
