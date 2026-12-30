export type AndroidRelease = { code: number; version: string; bytes: number };
export type AndroidClient = number | "browser" | "legacy" | "ios";

export function androidClient(ua: string): AndroidClient {
  const match = ua.match(/\bTripTrekAndroid\/([1-9]\d*)(?:\s|$)/);
  if (match && Number.isSafeInteger(Number(match[1]))) return Number(match[1]);
  // До сборки 18 WebView не передавал номер и не умел открывать APK.
  if (/\bTripTrekNative\/1\b/.test(ua) && /Android/i.test(ua)) return "legacy";
  return /iPhone|iPad|iPod|Macintosh.*Mobile\//i.test(ua) ? "ios" : "browser";
}

export function androidAction(client: AndroidClient, latest: number) {
  if (typeof client !== "number") return client;
  if (client < latest) return "update";
  return client === latest ? "current" : "newer";
}

export function androidSize(bytes: number) {
  return bytes < 1024 * 1024
    ? Math.ceil(bytes / 1024) + " КБ"
    : (bytes / (1024 * 1024)).toFixed(1).replace(".", ",") + " МБ";
}
