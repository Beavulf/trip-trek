import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { logger } from "./logger";
import type { AndroidRelease } from "./android-release";

type AndroidPackage = { release: AndroidRelease; data: Uint8Array<ArrayBuffer> };

export function verifyPackage(meta: AndroidRelease & { sha256: string }, bytes: Uint8Array): AndroidPackage | null {
  if (!meta || !Number.isSafeInteger(meta.code) || meta.code < 1 ||
      typeof meta.version !== "string" || !/^[0-9A-Za-z._-]{1,48}$/.test(meta.version) ||
      !bytes.length || meta.bytes !== bytes.length ||
      createHash("sha256").update(bytes).digest("hex") !== meta.sha256) return null;
  const { code, version } = meta;
  return { release: { code, version, bytes: bytes.length }, data: new Uint8Array(bytes) };
}

// Версия и подписанный файл входят в один образ. Проверяем один раз на процесс,
// чтобы не открывать APK при каждом опросе статуса и не выдавать несовпадающие данные.
async function readPackage(): Promise<AndroidPackage | null> {
  const dir = join(process.cwd(), "mobile", "release");
  try {
    const [json, apk] = await Promise.all([
      readFile(join(dir, "android.json"), "utf8"),
      readFile(join(dir, "TripTrek.apk")),
    ]);
    const result = verifyPackage(JSON.parse(json), apk);
    if (result) return result;
  } catch { /* При неполной сборке оставляем вход и профиль рабочими. */ }
  logger.error("Сборка Android отсутствует или не соответствует mobile/release/android.json");
  return null;
}

let packaged: Promise<AndroidPackage | null> | undefined;
export function getAndroidPackage() {
  return packaged ??= readPackage();
}
