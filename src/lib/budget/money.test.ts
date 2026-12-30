import { describe, expect, it } from "vitest";
import { initialTripBudget, validTripBudget } from "./money";

describe("Общий лимит поездки", () => {
  it("отличает отсутствие параметра от явного нуля", () => {
    expect(initialTripBudget(undefined)).toBe(1100);
    expect(validTripBudget(undefined)).toBe(false);
    expect(initialTripBudget(0)).toBe(0);
    expect(initialTripBudget(15.25)).toBe(15.25);
    expect(initialTripBudget(1_000_000_000)).toBe(1_000_000_000);
  });
  it.each([-0.01, Infinity, NaN, 1_000_000_001, "10", null, false])("отклоняет значение %s", (amount) => {
    expect(initialTripBudget(amount)).toBeNull();
    expect(validTripBudget(amount)).toBe(false);
  });
});
