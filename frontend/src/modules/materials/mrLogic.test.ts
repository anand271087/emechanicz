import { describe, expect, it } from "vitest";
import { counts, groupRequests, lineProblems, linkLabel, matches, qtyText, safeLink, type MaterialRequest } from "./mrLogic";

const line = (item: string, qty: string) => ({ key: item, item, part_no: "", size: "", grade: "", link: "", qty, unit: "Nos" });
const req = (p: Partial<MaterialRequest>): MaterialRequest => ({
  id: "1", requested_by: "u1", requester_name: "Ravi", person_id: null, batch_id: "b1", line_no: 1, summary: "Fasteners",
  customer_id: null, project_id: null, project_name: "", project_title: "EOL tester",
  customer: "Acme", item: "M6 bolts", specification: "SS", part_no: "Unbrako", size: "M6", grade: "SS304", link: "", files: [], qty: 5, unit: "Nos", needed_by: null, urgent: false, notes: "",
  status: "to_procure", status_note: "", status_on: null, handled_by_name: "", po_id: null, po_no: "", vendor: "",
  late: false, created_at: "", ...p,
});

describe("material requests", () => {
  it("checks lines, ignoring blank rows", () => {
    expect(lineProblems([line("", "")])).toEqual(["Add at least one item"]);
    expect(lineProblems([line("Bolts", "10"), line("", "")])).toEqual([]);
    expect(lineProblems([line("Bolts", "0"), { ...line("", "2"), size: "6 mm" }])).toEqual([
      "Line 1: the quantity must be more than 0", "Line 2: add a description"]);
  });
  it("formats quantities", () => {
    expect(qtyText(12)).toBe("12");
    expect(qtyText(2.5)).toBe("2.5");
    expect(qtyText(1.333)).toBe("1.33");
  });
  it("searches across fields and counts open lines", () => {
    expect(matches(req({}), "acme")).toBe(true);
    expect(matches(req({}), "relay")).toBe(false);
    expect(matches(req({}), "unbrako")).toBe(true);
    const rows = [req({ late: true, urgent: true }), req({ status: "ordered" }), req({ status: "received", late: true })];
    expect(counts(rows)).toEqual({ to_procure: 1, ordered: 1, late: 1, urgent: 1 });
  });
  it("makes typed links safe and short", () => {
    expect(safeLink("www.example.com/a")).toBe("https://www.example.com/a");
    expect(safeLink("javascript:alert(1)")).toBe("https://javascript:alert(1)");
    expect(safeLink("HTTP://x.com")).toBe("HTTP://x.com");
    expect(linkLabel("https://www.example.com/a")).toBe("example.com/a");
  });
  it("groups lines by request in order", () => {
    const g = groupRequests([req({ id: "a" }), req({ id: "b", batch_id: "b2" }), req({ id: "c" })]);
    expect(g.map((x) => x.map((r) => r.id))).toEqual([["a", "c"], ["b"]]);
  });
});
