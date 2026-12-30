import { describe, expect, it } from "vitest";
import { readLook, lookKey, defaultLook } from "./trip-look";

describe("Оформление", () => {
  it("разделено по аккаунтам и поездкам", () => {
    expect(lookKey("ab", "c")).not.toBe(lookKey("a", "bc"));
    expect(lookKey("ab", "c")).not.toBe(lookKey("ab", "d"));
  });
  it("сохраняет только выбранные настройки", () => {
    const look = { landscape:"ocean", photo:"abc1", calm:true };
    expect(readLook(JSON.stringify({ ...look, url:"other" }))).toEqual(look);
    expect(readLook(JSON.stringify({ landscape:"url(test)", photo:"/uploads/private.png", calm:"true" }))).toEqual(defaultLook);
    for (const value of ["", null, "null", "{"]) expect(readLook(value)).toEqual(defaultLook);
  });
});
