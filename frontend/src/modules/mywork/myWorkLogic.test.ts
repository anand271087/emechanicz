import { describe, expect, it } from "vitest";
import { periodLabel } from "./myWorkLogic";

describe("periodLabel", () => {
  it("labels weeks by their Monday and months with the year", () => {
    expect(periodLabel("2026-12-07", "week")).toBe("7 Dec");
    expect(periodLabel("2027-01", "month")).toBe("Jan '27");
  });
});
