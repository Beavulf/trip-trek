import { describe, expect, it } from "vitest";
import { settingLimit } from "./settings-limits";

describe("поля лимитов", () => {
  it.each(["", " ", "-1", "1.5", "+2", "1e2", "Infinity", "1000001"])("отклоняет %j", (v) => {
    expect(settingLimit(v)).toBeNull();
  });
  it("различает выключенный порог и минимум участников", () => {
    expect(settingLimit("0")).toBe(0);
    expect(settingLimit("0", 1)).toBeNull();
    expect(settingLimit("01", 1)).toBe(1);
    expect(settingLimit("1000000")).toBe(1_000_000);
  });
});
