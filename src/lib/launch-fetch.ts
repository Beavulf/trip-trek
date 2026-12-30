// Ранние ответы принадлежат только первому открытию документа /. Они проходят
// обычные проверки в queryFn. Не переносим содержимое API в HTML или кэш SW.
declare global {
  interface Window {
    __tripLaunch?: Map<string, Promise<Response | null>>;
  }
}

export function finishLaunch() {
  if (typeof window === "undefined") return;
  window.__tripLaunch?.clear();
  delete window.__tripLaunch;
}

export async function launchFetch(url: string): Promise<Response> {
  const pending = typeof window !== "undefined" ? window.__tripLaunch : undefined;
  const response = pending?.get(url);
  if (pending && response) {
    pending.delete(url);
    const ready = await response;
    if (ready) return ready;
  }
  return fetch(url, { cache: "no-store" });
}
