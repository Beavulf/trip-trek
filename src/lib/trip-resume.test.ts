import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tripResume } from "./trip-resume";

function setup() {
  const actions = {
    connected: vi.fn(() => true),
    available: vi.fn(() => true),
    join: vi.fn(),
    reconnect: vi.fn(),
  };
  const monitor = tripResume(actions);
  const pause = (ms: number) => {
    monitor.hidden();
    vi.advanceTimersByTime(ms);
    monitor.visible();
  };
  return { ...actions, monitor, pause };
}

describe("возвращение в поездку после сворачивания PWA", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
  });
  afterEach(() => { vi.useRealTimers(); });

  it("не переподключается после короткого фона и одиночных событий браузера", () => {
    const s = setup();
    s.monitor.visible();
    s.pause(59_999);
    s.monitor.online();
    vi.advanceTimersByTime(6000);
    expect(s.join).not.toHaveBeenCalled();
    expect(s.reconnect).not.toHaveBeenCalled();
  });

  it("после минуты достаточно одного подтверждения комнаты", () => {
    const s = setup();
    s.pause(60_000);
    s.monitor.visible();
    s.monitor.online();
    expect(s.join).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(3999);
    s.monitor.answered();
    vi.advanceTimersByTime(60_000);
    expect(s.reconnect).not.toHaveBeenCalled();
  });

  it("при тишине в канале инициирует одно переподключение за 4 секунды", () => {
    const s = setup();
    s.pause(70_000);
    vi.advanceTimersByTime(3999);
    expect(s.reconnect).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(s.reconnect).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(60_000);
    expect(s.reconnect).toHaveBeenCalledOnce();
  });

  it("при отсутствии сети дожидается подключения и снимает ожидание после первого повтора", () => {
    const s = setup();
    s.available.mockReturnValue(false);
    s.connected.mockReturnValue(false);
    s.pause(90_000);
    expect(s.reconnect).not.toHaveBeenCalled();
    s.available.mockReturnValue(true);
    s.monitor.online();
    s.monitor.online();
    expect(s.join).not.toHaveBeenCalled();
    expect(s.reconnect).toHaveBeenCalledOnce();
  });

  it("не перезапускает сокет в фоне и после ухода со страницы или смены поездки", () => {
    const s = setup();
    s.pause(60_000);
    s.monitor.hidden();
    vi.advanceTimersByTime(4200);
    expect(s.reconnect).not.toHaveBeenCalled();
    s.monitor.visible();
    expect(s.join).toHaveBeenCalledTimes(2);
    s.monitor.reset();
    vi.advanceTimersByTime(5000);
    s.monitor.visible();
    expect(s.reconnect).not.toHaveBeenCalled();
    expect(s.join).toHaveBeenCalledTimes(2);
  });
});
