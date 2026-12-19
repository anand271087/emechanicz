import { describe, expect, it } from "vitest";
import { regionFromGst } from "./states";

describe("regionFromGst", () => {
  it("reads the state code", () => {
    expect(regionFromGst("29aabcu9603r1zm")).toBe("Karnataka");
    expect(regionFromGst("33AABCU9603R1ZM")).toBe("Tamil Nadu");
  });
  it("ignores anything that is not a GSTIN", () => {
    expect(regionFromGst("29AAB")).toBe("");
    expect(regionFromGst("")).toBe("");
  });
});
