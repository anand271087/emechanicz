import { describe, expect, it } from "vitest";
import { formatMoney } from "./inr";

describe("formatMoney", () => {
  it("uses Indian grouping with ₹ for INR", () => {
    expect(formatMoney(1051944, "INR")).toBe("₹ 10,51,944.00");
  });
  it("uses western grouping with $ for USD", () => {
    expect(formatMoney(18090, "USD")).toBe("$ 18,090.00");
    expect(formatMoney(1250000.5, "USD")).toBe("$ 1,250,000.50");
  });
  it("defaults to INR", () => {
    expect(formatMoney(500)).toBe("₹ 500.00");
  });
});
