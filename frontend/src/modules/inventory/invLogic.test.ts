import { describe, expect, it } from "vitest";
import { filterOptions, guessItem, listQuery, optionLabel, preview, qtyText, signed } from "./invLogic";

const opts = [{ id: "1", code: "FAS-01", name: "M6 bolt", unit: "Nos", on_hand: 40 }, { id: "2", code: "", name: "Relay 24V", unit: "Nos", on_hand: 2.5 }];

describe("inventory", () => {
  it("formats quantities", () => {
    expect(qtyText(2.5)).toBe("2.5");
    expect(signed(5)).toBe("+5");
    expect(signed(-3)).toBe("−3");
    expect(optionLabel(opts[0])).toBe("FAS-01 · M6 bolt (40 Nos)");
    expect(optionLabel(opts[1])).toBe("Relay 24V (2.5 Nos)");
  });
  it("previews manual movements", () => {
    expect(preview("issue", 10, 40)).toEqual({ change: -10, after: 30, problem: "" });
    expect(preview("issue", 50, 40).problem).toBe("Only 40 in stock");
    expect(preview("in", 0, 40).problem).toBe("Enter a quantity");
    expect(preview("adjust", 37, 40)).toEqual({ change: -3, after: 37, problem: "" });
    expect(preview("adjust", 40, 40).problem).toBe("That's what the stock shows already");
    expect(preview("adjust", 0, 4)).toEqual({ change: -4, after: 0, problem: "" });
    expect(preview("return", null, 4).problem).toBe("Enter a quantity");
  });
  it("guesses the stock item for a line", () => {
    expect(guessItem(opts, " m6  BOLT")?.id).toBe("1");
    expect(guessItem(opts, "Bolt", "fas-01")?.id).toBe("1");
    expect(guessItem(opts, "Hex bolt FAS-01 SS")?.id).toBe("1");
    expect(guessItem(opts, "Cable")).toBeUndefined();
  });
});

describe("listQuery", () => {
  it("carries the same filters to the list and the download", () => {
    expect(listQuery("low", "Fasteners & bolts", " M6 ")).toBe("state=low&category=Fasteners+%26+bolts&search=M6");
    expect(listQuery("", "", "")).toBe("state=&category=&search=");
  });
});

describe("filterOptions", () => {
  const opts = [{ id: "1", code: "SEN-01", name: "Proximity sensor", unit: "Nos", on_hand: 3, part_no: "E2E-X5 / Omron" },
    { id: "2", code: "FAS-01", name: "M6 bolt", unit: "Nos", on_hand: 40 }];
  it("matches every word against code, name and part no", () => {
    expect(filterOptions(opts, "omron sensor").map((o) => o.id)).toEqual(["1"]);
    expect(filterOptions(opts, " fas ").map((o) => o.id)).toEqual(["2"]);
    expect(filterOptions(opts, "")).toHaveLength(2);
    expect(filterOptions(opts, "bolt omron")).toEqual([]);
  });
});
