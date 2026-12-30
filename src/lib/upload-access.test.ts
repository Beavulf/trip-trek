import { describe, it, expect, vi } from "vitest";
import { uploadKind } from "./upload-access";
import { foodRestoreToken, readFoodRestore } from "./food-restore";
import { boundedBody, limitedForm } from "./limited-body";
import { guestPhotoLocation, publicPlaceAllowed } from "./public-share";

describe("Выдача вложений", () => {
  it("каждому виду файла соответствует своя область доступа", () => {
    expect(uploadKind("/uploads/123-thumb.jpg")).toBe("photo");
    expect(uploadKind("/uploads/food-123.jpg")).toBe("food");
    expect(uploadKind("/uploads/avatars/avatar-123.jpg")).toBe("avatar");
    expect(uploadKind("/uploads/feedback/feedback-123.jpg")).toBe("feedback");
    for (const invalid of ["../file.jpg", "food-1.png", "avatars/../123.jpg", "a%2fb.jpg",
      "a.html", "file.jpg/extra.jpg", "x\\file.jpg", "a.jpg?t", "zzz.svg", ".hidden.jpg"]) {
      expect(uploadKind("/uploads/" + invalid)).toBeNull();
    }
  });

  it("отмена удаления привязана к блюду, редактору, поездке и времени", () => {
    const file = "/uploads/food-123.jpg";
    const token = foodRestoreToken("key", "me", "trip", file);
    expect(readFoodRestore("key", "me", "trip", token)).toBe(file);
    expect(readFoodRestore("key", "other", "trip", token)).toBeNull();
    expect(readFoodRestore("key", "me", "other", token)).toBeNull();
    expect(readFoodRestore("key", "me", "trip", file)).toBeNull();
    expect(foodRestoreToken("key", "me", "trip", "/uploads/123.jpg")).toBeUndefined();
    vi.useFakeTimers();
    try {
      vi.advanceTimersByTime(61000);
      expect(readFoodRestore("key", "me", "trip", token)).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it("скрывает жильё и точные координаты независимо и учитывает привязанные точки", () => {
    const photo = { lat: 54, lng: 27, place: { name: "Дом", category: "hotel", lodgingId: null } };
    const settings = { shareLodging: false, sharePhotoGps: true };
    expect(guestPhotoLocation(settings, photo)).toEqual({ lat: null, lng: null, placeName: null });
    expect(publicPlaceAllowed(settings, { name: "Заезд", category: "other", lodgingId: "a" })).toBe(false);
    expect(guestPhotoLocation({ shareLodging: true, sharePhotoGps: false }, photo)).toEqual({ lat: null, lng: null, placeName: "Дом" });
    expect(guestPhotoLocation(settings, { ...photo, place: null })).toEqual({ lat: 54, lng: 27, placeName: null });
  });
});

describe("Размер тела загрузки", () => {
  function request(declared?: number) {
    const body = new ReadableStream({
      start(c) {
        c.enqueue(new Uint8Array([65, 66]));
        c.enqueue(new Uint8Array([67]));
        c.close();
      },
    });
    return new Request("http://localhost", { method: "POST", body, duplex: "half",
      headers: declared === undefined ? {} : { "Content-Length": String(declared) } } as RequestInit);
  }
  it("считает поток без Content-Length и при заниженном размере", async () => {
    expect((await boundedBody(request(), 2)).error?.status).toBe(413);
    expect((await boundedBody(request(1), 2)).error?.status).toBe(413);
    expect((await boundedBody(request(4), 3)).error?.status).toBe(413);
    expect(await (await boundedBody(request(), 3)).body?.text()).toBe("ABC");
    expect((await limitedForm(request(), 5)).error?.status).toBe(400);
  });
});
