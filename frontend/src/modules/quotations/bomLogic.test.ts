import { describe, expect, it } from "vitest";
import { bomTotal, fromApiBom, margin, newBomRow, toApiBom } from "./bomLogic";

describe("BOM rows", () => {
  it("converts editable rows to API rows, numbering them and dropping blank ones", () => {
    const rows = [newBomRow({ etsPartNo: "ETS-CYL-32", description: "Cylinder", qty: "4", unitPrice: "1250", category: "Pneumatic" }),
                  newBomRow(), newBomRow({ description: "Harness", qty: "1" })];
    expect(toApiBom(rows)).toEqual([
      { sl_no: 1, ets_part_no: "ETS-CYL-32", description: "Cylinder", material_part_no: "", qty: 4, unit_price: 1250, category: "Pneumatic" },
      { sl_no: 2, ets_part_no: "", description: "Harness", material_part_no: "", qty: 1, unit_price: null, category: "" }]);
  });

  it("round-trips saved rows", () => {
    const rows = fromApiBom([{ sl_no: 1, ets_part_no: "E1", description: "D", material_part_no: "M", qty: 2,
                               unit_price: 10, total: 20, category: "C" }]);
    expect([rows[0].etsPartNo, rows[0].qty, rows[0].unitPrice, rows[0].materialPartNo]).toEqual(["E1", "2", "10", "M"]);
  });

  it("totals only rows with both qty and price, in paise", () => {
    expect(bomTotal([newBomRow({ qty: "4", unitPrice: "1250" }), newBomRow({ qty: "3", unitPrice: "0.1" }),
                     newBomRow({ qty: "2" })])).toBe(5000.3);
  });
});

describe("margin", () => {
  it("is quote total minus BOM total with a percentage, for rupee quotes", () => {
    expect(margin(20000, 8000, "INR")).toEqual({ amount: 12000, percent: 60 });
  });
  it("is not worked out for USD quotes or without a BOM", () => {
    expect(margin(20000, 8000, "USD")).toBeNull();
    expect(margin(20000, 0, "INR")).toBeNull();
  });
  it("can be negative when the BOM costs more than the quote", () => {
    expect(margin(5000, 8000, "INR")).toEqual({ amount: -3000, percent: -60 });
  });
});
