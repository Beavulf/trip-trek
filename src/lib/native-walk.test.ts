import { describe, expect, it, vi } from "vitest";
import { beginNativeWalk, nativeStep, supportsNativeWalk, walkHandshake } from "./native-walk";

const agent = "Android TripTrekNative/1 TripTrekWalk/1 TripTrekAndroid/19";
const origin = "https://app.example";

describe("Подключение счётчика Android", () => {
  it("доступно только при поддержке канала самим APK", () => {
    expect(supportsNativeWalk(agent)).toBe(true);
    expect(supportsNativeWalk("Android TripTrekNative/1 TripTrekAndroid/19")).toBe(false);
    expect(supportsNativeWalk("TripTrekWalk/1")).toBe(false);
    expect(supportsNativeWalk(agent.replace("Walk/1", "Walk/10"))).toBe(false);
  });

  it("отвергает посторонние окна, неподходящие источники и чужие запросы", () => {
    const event = { isTrusted: true, source: null, origin: "", data: "triptrek:walk:abc", ports: [{} as MessagePort] };
    expect(walkHandshake(event, "abc", origin)).toBe(true);
    expect(walkHandshake(event, "def", origin)).toBe(false);
    for (const change of [{ isTrusted: false }, { source: {} as Window }, { origin: "https://example.net" }, { ports: [] }]) {
      expect(walkHandshake({ ...event, ...change }, "abc", origin)).toBe(false);
    }
  });

  it("добавляет только приращение и итог после остановки из уведомления", () => {
    expect(nativeStep('{"state":"walking","meters":25}', 11)).toEqual({ state: "walking", meters: 14, finished: false });
    expect(nativeStep('{"state":"walking","meters":25}', 25)?.meters).toBe(0);
    expect(nativeStep('{"state":"paused","meters":28}', 25)).toEqual({ state: "paused", meters: 3, finished: true });
    expect(nativeStep('{"state":"expired","meters":25}', 25)?.finished).toBe(true);
  });

  it("игнорирует испорченные и устаревшие сообщения", () => {
    for (const value of ["", null, 2, "{", '[]', '{"state":"unknown","meters":8}', '{"state":"weak","meters":7}',
      '{"state":"walking","meters":2.5}', '{"state":"walking","meters":-1}', '{"state":"walking","meters":999999}']) {
      expect(nativeStep(value, 8)).toBeNull();
    }
  });

  it("разрывает старый канал после отзыва доступа и при запоздалом подтверждении", () => {
    const assign = vi.fn();
    const receive = vi.fn();
    const channel = { postMessage: vi.fn(), close: vi.fn(), onmessage: null as null | ((event: {data: string}) => void) };
    const handler = vi.fn();
    const win: {top?: object; addEventListener: typeof handler; removeEventListener: typeof handler} = {
      addEventListener: handler, removeEventListener: vi.fn(),
    };
    win.top = win;
    vi.stubGlobal("window", Object.assign(win, { setTimeout, clearTimeout }));
    vi.stubGlobal("location", { assign, origin, pathname: "/" });
    vi.stubGlobal("navigator", { userAgent: agent });
    try {
      const close = beginNativeWalk(receive);
      const url: string = assign.mock.calls[0][0];
      expect(url).toMatch(/^triptrek-walk:\/\/start\/[a-f0-9]{32}$/);
      const confirm = handler.mock.calls[0][1];
      const event = { isTrusted: true, source: null, origin, data: "triptrek:walk:" + url.slice(-32), ports: [channel] };
      confirm(event);
      expect(channel.postMessage).toHaveBeenCalledWith("ready");
      const dispatch = channel.onmessage!;
      dispatch({ data: '{"state":"walking","meters":11}' });
      close();
      confirm(event);
      dispatch({ data: '{"state":"walking","meters":22}' });
      expect(receive).toHaveBeenCalledTimes(1);
      expect(channel.postMessage.mock.calls).toEqual([["ready"], ["stop"]]);
      expect(channel.close).toHaveBeenCalledTimes(1);
    } finally { vi.unstubAllGlobals(); }
  });
});
