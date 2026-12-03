import { describe, expect, it } from "vitest";
import { fromApi, newExtra, newRow, problems, sectionTotals, summarize, toApi, type EditSheet } from "./pricingLogic";

function sheet(partial: Partial<EditSheet> = {}): EditSheet {
  return {
    header: { project_name: "", fixture_type: "", module_no: "", prepared_by: "", checked_by: "", issued_by: "",
      contact: "", project_owner: "", qty: "2" },
    rows: [
      newRow("section", { particulars: "A.Aluminium parts" }),
      newRow("part", { particulars: "Lock holder", qty: "2", unit_price: "350" }),
      newRow("part", { particulars: "Probe", qty: "3", unit_price: "78.335" }),
      newRow("part", { particulars: "Connector", qty: "1" }),
    ],
    extras: [{ ...newExtra("Labour / assembly"), amount: "1000" }, newExtra("Design")],
    margin_percent: "20",
    usd_rate: "",
    target_sl_no: 1,
    ...partial,
  };
}

describe("summarize", () => {
  it("matches the server's paise rounding", () => {
    const s = summarize(sheet(), "INR");
    expect(s.material_total).toBe(935.01); // 700 + 235.005 rounded half-up
    expect(s.cost_per_unit).toBe(1935.01);
    expect(s.margin_amount).toBe(387);
    expect(s.selling_price).toBe(2322.01);
    expect(s.total_for_qty).toBe(4644.02);
    expect(s.selling_price_in_currency).toBe(2322.01);
  });

  it("converts to dollars only with a rate", () => {
    expect(summarize(sheet(), "USD").selling_price_in_currency).toBeNull();
    expect(summarize(sheet({ usd_rate: "85" }), "USD").selling_price_in_currency).toBe(27.32);
  });
});

it("totals parts under each section", () => {
  const s = sheet();
  expect(sectionTotals(s.rows).get(s.rows[0].key)).toBe(935.01);
});

it("flags values the server would refuse", () => {
  const s = sheet({ margin_percent: "abc", usd_rate: "0" });
  s.rows[1].qty = "-1";
  expect(problems(s)).toEqual(["Row 2: qty and unit price must be numbers", "Margin % must be between 0 and 1000",
    "Dollar rate must be more than 0"]);
  expect(problems(sheet())).toEqual([]);
});

it("round-trips through the API shape", () => {
  const api = toApi(sheet());
  expect(api.rows[2]).toMatchObject({ kind: "part", qty: 3, unit_price: 78.335 });
  expect(api.rows[3].unit_price).toBeNull();
  expect(api.header.qty).toBe(2);
  expect(toApi(fromApi(api))).toEqual(api);
});
