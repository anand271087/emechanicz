import { describe, expect, it } from "vitest";
import { counts, lineProblems, matches, qtyText, type MaterialRequest } from "./mrLogic";

const line = (item: string, qty: string) => ({ key: item, item, specification: "", qty, unit: "Nos" });
const req = (p: Partial<MaterialRequest>): MaterialRequest => ({
  id: "1", requested_by: "u1", requester_name: "Ravi", person_id: null, project_id: null, project_title: "EOL tester",
  customer: "Acme", item: "M6 bolts", specification: "SS", qty: 5, unit: "Nos", needed_by: null, urgent: false, notes: "",
  status: "to_procure", status_note: "", status_on: null, handled_by_name: "", po_id: null, po_no: "", vendor: "",
  late: false, created_at: "", ...p,
});

describe("material requests", () => {
  it("checks lines, ignoring blank rows", () => {
    expect(lineProblems([line("", "")])).toEqual(["Add at least one item"]);
    expect(lineProblems([line("Bolts", "10"), line("", "")])).toEqual([]);
    expect(lineProblems([line("Bolts", "0"), { ...line("", "2"), specification: "6 mm" }])).toEqual([
      "Line 1: the quantity must be more than 0", "Line 2: say what is needed"]);
  });
  it("formats quantities", () => {
    expect(qtyText(12)).toBe("12");
    expect(qtyText(2.5)).toBe("2.5");
    expect(qtyText(1.333)).toBe("1.33");
  });
  it("searches across fields and counts open lines", () => {
    expect(matches(req({}), "acme")).toBe(true);
    expect(matches(req({}), "relay")).toBe(false);
    const rows = [req({ late: true, urgent: true }), req({ status: "ordered" }), req({ status: "received", late: true })];
    expect(counts(rows)).toEqual({ to_procure: 1, ordered: 1, late: 1, urgent: 1 });
  });
});
