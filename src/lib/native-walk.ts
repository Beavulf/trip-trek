// В APK право на запрос выдаёт отдельный канал от активной страницы после касания.
// Здесь нет идентификаторов аккаунта, маршрута или сообщений с координатами.
const statuses = [
  "waiting", "walking", "weak", "fast", "paused", "expired",
  "notifications", "denied", "unavailable", "timeout", "gpsOff",
] as const;
type NativeState = typeof statuses[number];
export type NativeStep = { state: NativeState; meters: number; finished: boolean };

export function supportsNativeWalk(agent: string) {
  return /\bTripTrekNative\/1\b/.test(agent) && /\bTripTrekWalk\/1(?:\s|$)/.test(agent);
}

export function nativeStep(data: unknown, previous: number): NativeStep | null {
  if (typeof data !== "string" || data.length > 128) return null;
  try {
    const value = JSON.parse(data);
    if (!value || !statuses.includes(value.state) || !Number.isSafeInteger(value.meters) ||
        value.meters < previous || value.meters > 350000) return null;
    const state = value.state as NativeState;
    const finished = !["waiting", "walking", "weak", "fast"].includes(state);
    return { state, meters: value.meters - previous, finished };
  } catch { return null; }
}

export function walkHandshake(event: Pick<MessageEvent, "isTrusted" | "source" | "origin" | "data" | "ports">,
  token: string, origin: string) {
  return event.isTrusted && event.source === null &&
    (!event.origin || event.origin === "null" || event.origin === origin) &&
    event.data === "triptrek:walk:" + token && event.ports.length === 1;
}

// Команда должна исходить из исходного касания, до await и таймеров.
// WebView перехватывает локальную схему, не передавая её браузеру или другим приложениям.
export function beginNativeWalk(receive: (step: NativeStep) => void) {
  if (window !== window.top || location.pathname !== "/" || !supportsNativeWalk(navigator.userAgent)) {
    throw new Error("Счётчик Android недоступен");
  }
  const token = Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, "0")).join("");
  let port: MessagePort | undefined;
  let previous = 0;
  let finished = false;
  const timer = window.setTimeout(failed, 5000);
  function close() {
    if (finished) return;
    finished = true;
    window.removeEventListener("message", accept);
    window.clearTimeout(timer);
    if (port) {
      port.onmessage = port.onmessageerror = null;
      port.postMessage("stop");
      port.close();
    }
  }
  function failed() {
    if (finished) return;
    close();
    receive({ state: "unavailable", meters: 0, finished: true });
  }
  function accept(event: MessageEvent) {
    if (finished || port || !walkHandshake(event, token, location.origin)) return;
    window.removeEventListener("message", accept);
    window.clearTimeout(timer);
    port = event.ports[0];
    port.onmessageerror = failed;
    port.onmessage = e => {
      if (finished) return;
      const step = nativeStep(e.data, previous);
      if (!step) return failed();
      previous += step.meters;
      if (step.finished) close();
      receive(step);
    };
    port.postMessage("ready");
  }
  window.addEventListener("message", accept);
  try { location.assign("triptrek-walk://start/" + token); }
  catch { close(); throw new Error("Не удалось связаться с Android"); }
  return close;
}
