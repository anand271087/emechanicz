import { describe, expect, it } from "vitest";
import { draftItems, emptyVendor, poImportStatus, filterVendorColumns, filterVendors, itemProblems, itemsForApi, lineTotal, newItem, poTotals, suggestTaxSplit } from "./poLogic";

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
    expect(poTotals(items, "18")).toMatchObject({ subtotal: 936.02, gst: 168.48, grand: 1104.5 });
    expect(poTotals(items, "18").lines).toEqual([{ label: "CGST", amount: 84.24 }, { label: "SGST", amount: 84.24 }]);
    expect(poTotals(items, "")).toMatchObject({ subtotal: 936.02, gst: 0, grand: 936.02 });
  });

  it("rounds CGST and SGST separately, IGST as one amount (same as the server)", () => {
    const one = [newItem({ description: "X", qty: "1", unit_price: "100.03" })];
    expect(poTotals(one, "18")).toMatchObject({ gst: 18, grand: 118.03 }); // 9.0027 → 9.00, twice
    expect(poTotals(one, "18", "igst")).toMatchObject({ gst: 18.01, grand: 118.04, lines: [{ label: "IGST", amount: 18.01 }] });
  });

  it("suggests IGST only for a vendor registered in another state", () => {
    expect(suggestTaxSplit("29ABCDE1234F1Z5", "29AADCE7362F1ZI")).toBe("cgst_sgst");
    expect(suggestTaxSplit("33ABCDE1234F1Z5", "29AADCE7362F1ZI")).toBe("igst");
    expect(suggestTaxSplit("", "29AADCE7362F1ZI")).toBe("cgst_sgst");
    expect(suggestTaxSplit("", "29AADCE7362F1ZI", "Tamil Nadu")).toBe("igst");
    expect(suggestTaxSplit("", "29AADCE7362F1ZI", "karnataka")).toBe("cgst_sgst");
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

describe("filterVendors", () => {
  const v = (name: string, specialisation = "", location = "") => ({ ...emptyVendor, name, specialisation, location });
  const list = [v("KWK Resistors", "Resistors", "Peenya"), v("Rimsone Wood", "Wooden Pallet", "Hosur")];
  it("matches every word across name, specialisation and location", () => {
    expect(filterVendors(list, "").length).toBe(2);
    expect(filterVendors(list, "pallet hosur").map((x) => x.name)).toEqual(["Rimsone Wood"]);
    expect(filterVendors(list, "peenya resist").map((x) => x.name)).toEqual(["KWK Resistors"]);
    expect(filterVendors(list, "pallet peenya")).toEqual([]);
  });
});

describe("filterVendorColumns", () => {
  const v = (name: string, payment_terms = "", location = "") => ({ ...emptyVendor, name, payment_terms, location });
  const list = [v("A", "30 days", "Peenya"), v("B", "Immediate with Invoice"), v("C", "", "Hosur"), v("D", "30 days", "Hosur")];
  const names = (f: Parameters<typeof filterVendorColumns>[1]) => filterVendorColumns(list, f).map((x) => x.name);
  it("combines column filters", () => {
    expect(names({})).toEqual(["A", "B", "C", "D"]);
    expect(names({ payment_terms: "30 days" })).toEqual(["A", "D"]);
    expect(names({ payment_terms: "30 days", location: "hos" })).toEqual(["D"]);
    expect(names({ payment_terms: "(none)" })).toEqual(["C"]);
    expect(names({ payment_terms: "(other)" })).toEqual(["B"]);
    expect(names({ name: " ", location: "" })).toEqual(["A", "B", "C", "D"]);
  });
});

describe("poImportStatus", () => {
  const draft = {
    po_no: "ETS-PO-22", po_date: "2026-10-22", vendor: { name: "Yale", address: "", gstin: "", state: "" },
    items: [{ description: "Probe", part_no: "", hsn: "", unit: "Nos", qty: 2, unit_price: null }], notes: "",
    gst_percent: 18, tax_split: "cgst_sgst" as const, payment_terms: "", printed_grand_total: null, warnings: [],
  };
  const res = { filename: "a.pdf", draft, error: null, already_imported: false, vendor_id: null };
  it("sorts files into ready / check / duplicate / error", () => {
    expect(poImportStatus(res)).toBe("ready");
    expect(poImportStatus({ ...res, draft: { ...draft, warnings: ["x"] } })).toBe("check");
    expect(poImportStatus({ ...res, draft: { ...draft, vendor: { ...draft.vendor, name: " " } } })).toBe("check");
    expect(poImportStatus({ ...res, already_imported: true })).toBe("duplicate");
    expect(poImportStatus({ ...res, draft: null, error: "bad" })).toBe("error");
  });
  it("turns read lines into editable lines, blanks for missing numbers", () => {
    const [it] = draftItems(draft);
    expect([it.description, it.qty, it.unit_price]).toEqual(["Probe", "2", ""]);
  });
});
