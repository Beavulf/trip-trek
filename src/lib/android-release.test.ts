import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { createHash } from "node:crypto";
import { androidAction, androidClient, androidSize } from "./android-release";
import { getAndroidPackage, verifyPackage } from "./android-package";
import { GET, HEAD } from "@/app/api/android/download/route";

describe("Загрузка TripTrek для Android", () => {
  const agent = "Mozilla/5.0 (Android 15; wv) Chrome/124 TripTrekNative/1";
  it("у обычного браузера нет сведений об установленном APK", () => {
    expect(androidClient("Mozilla/5.0 Android 15 Chrome/124")).toBe("browser");
    expect(androidClient("Mozilla/5.0 (iPhone) Safari TripTrekNative/1")).toBe("ios");
    expect(androidClient(agent)).toBe("legacy");
  });

  it.each([[17, "update"], [18, "current"], [19, "newer"]] as const)("установлена сборка %d", (n, state) => {
    expect(androidAction(androidClient(agent + " TripTrekAndroid/" + n), 18)).toBe(state);
  });

  it("показывает размер по байтам APK", () => {
    expect(androidSize(246481)).toBe("241 КБ");
    expect(androidSize(1572864)).toBe("1,5 МБ");
  });

  it("отклоняет чужой файл, невалидные метаданные и неполное обновление", async () => {
    const pkg = (await getAndroidPackage())!;
    const meta = { ...pkg.release, sha256: createHash("sha256").update(pkg.data).digest("hex") };
    expect(verifyPackage(meta, pkg.data.subarray(1))).toBeNull();
    expect(verifyPackage({ ...meta, sha256: "wrong" }, pkg.data)).toBeNull();
    expect(verifyPackage({ ...meta, version: "../file" }, pkg.data)).toBeNull();
    expect(verifyPackage({ ...meta, code: -1 }, pkg.data)).toBeNull();
  });

  it("анонимная старая ссылка и HEAD указывают на тот же APK, что в карточке", async () => {
    const url = "https://example.test/api/android/download?version=1";
    const pkg = (await getAndroidPackage())!;
    const head = await HEAD(new NextRequest(url, { method: "HEAD" }));
    const response = await GET(new NextRequest(url));
    expect(head.body).toBeNull();
    for (const r of [head, response]) {
      expect(r.status).toBe(200);
      expect(r.headers.get("content-type")).toBe("application/vnd.android.package-archive");
      expect(r.headers.get("content-disposition")).toBe(`attachment; filename="TripTrek-${pkg.release.version}.apk"`);
      expect(r.headers.get("content-length")).toBe(String(pkg.release.bytes));
      expect(r.headers.get("cache-control")).toContain("no-store");
    }
    const file = Buffer.from(await response.arrayBuffer());
    expect(file.subarray(0, 2).toString()).toBe("PK");
    expect(file.equals(pkg.data)).toBe(true);
  });
});
