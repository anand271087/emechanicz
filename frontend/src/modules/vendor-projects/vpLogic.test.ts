import { describe, expect, it } from "vitest";
import { newPart, partProblems, partsForApi, projectBody, timeline, type VendorProject } from "./vpLogic";

describe("timeline", () => {
  const base = { status: "in_progress" as const, due_on: "2026-12-10", completed_on: null };
  it("says how long is left or how late it is", () => {
    expect(timeline({ ...base, days_left: 4 })).toBe("Due in 4 days");
    expect(timeline({ ...base, days_left: 1 })).toBe("Due in 1 day");
    expect(timeline({ ...base, days_left: 0 })).toBe("Due today");
    expect(timeline({ ...base, days_left: -1 })).toBe("1 day overdue");
    expect(timeline({ ...base, days_left: -3 })).toBe("3 days overdue");
    expect(timeline({ ...base, due_on: null, days_left: null })).toBe("No due date");
    expect(timeline({ ...base, status: "completed", completed_on: "2026-12-04", days_left: null })).toBe("Completed 04-12-2026");
  });
});

describe("parts", () => {
  it("drops blank rows and converts numbers", () => {
    const parts = [newPart({ description: "Plate", qty: "4", delivered_qty: "1" }), newPart()];
    expect(partsForApi(parts)).toEqual([{ description: "Plate", part_no: "", qty: 4, unit: "Nos", delivered_qty: 1 }]);
    expect(partProblems(parts)).toEqual([]);
  });
  it("flags missing description, bad qty and over-delivery", () => {
    expect(partProblems([newPart({ qty: "2" }), newPart({ description: "x", qty: "0" }),
      newPart({ description: "y", qty: "2", delivered_qty: "3" })])).toEqual([
      "Part 1: add a description", "Part 2: quantity must be more than 0", "Part 3: delivered is more than the quantity"]);
  });
});

it("projectBody keeps the saved fields and applies changes", () => {
  const p = { title: "T", vendor_id: "v", description: "", customer_id: null, customer_po_id: null, customer_po_no: "",
    project_name: "", given_on: "2026-12-01", due_on: null, completed_on: null, status: "not_started",
    parts: [{ id: "x", sl_no: 1, description: "Plate", part_no: "", qty: 2, unit: "Nos", delivered_qty: 0 }] } as unknown as VendorProject;
  const body = projectBody(p, { status: "in_progress" });
  expect(body.status).toBe("in_progress");
  expect(body.parts).toEqual([{ description: "Plate", part_no: "", qty: 2, unit: "Nos", delivered_qty: 0 }]);
});
