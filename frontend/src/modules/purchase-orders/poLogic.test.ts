import { describe, expect, it } from "vitest";
import { itemProblems, itemsForApi, lineTotal, newItem, poTotals } from "./poLogic";

describe("PO totals", () => {
  const items = [
    newItem({ description: "AL lock holder", qty: "2", unit_price: "350.5" }),
    newItem({ description: "Probe", qty: "3", unit_price: "78.335" }),
    newItem(),
  ];

  it("rounds the rate to paise first, like the printed PO", () => {
    expect(lineTotal(items[1])).toBe(235.02); // 3 × 78.34
  });

  it("matches the server's subtotal, GST and grand total", () => {
    expect(poTotals(items, "18")).toEqual({ subtotal: 936.02, gst: 168.48, grand: 1104.5 });
    expect(poTotals(items, "")).toEqual({ subtotal: 936.02, gst: 0, grand: 936.02 });
  });

  it("drops blank lines when saving", () => {
    expect(itemsForApi(items)).toHaveLength(2);
    expect(itemsForApi(items)[0]).toEqual({ description: "AL lock holder", part_no: "", hsn: "", unit: "Nos", qty: 2, unit_price: 350.5 });
  });
});

it("lists what to fix before saving", () => {
  expect(itemProblems([newItem()])).toEqual(["Add at least one line"]);
  expect(itemProblems([newItem({ qty: "0", unit_price: "x" })])).toEqual([
    "Line 1: add a description", "Line 1: qty must be more than 0", "Line 1: enter a rate"]);
  expect(itemProblems([newItem({ description: "A", qty: "1", unit_price: "0" })])).toEqual([]);
});
