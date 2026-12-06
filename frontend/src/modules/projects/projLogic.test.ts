import { describe, expect, it } from "vitest";
import { days, dueText, onDay, stageCell, stageNumber, templateToText, textToTemplate, weekStart } from "./projLogic";

describe("project logic", () => {
  it("finds the Monday and the days of a week", () => {
    expect(weekStart("2026-12-10")).toBe("2026-12-07");
    expect(weekStart("2026-12-07")).toBe("2026-12-07");
    expect(weekStart("2026-12-13")).toBe("2026-12-07");
    expect(days("2026-12-30", 3)).toEqual(["2026-12-30", "2026-12-31", "2027-01-01"]);
  });

  it("places work on days", () => {
    const dated = { from: "2026-12-01", to: "2026-12-04", stage_status: "not_started" as const };
    expect(onDay(dated, "2026-12-04", "2026-12-07")).toBe(true);
    expect(onDay(dated, "2026-12-05", "2026-12-07")).toBe(false);
    const open = { from: null, to: null, stage_status: "in_progress" as const };
    expect(onDay(open, "2026-12-06", "2026-12-07")).toBe(false);
    expect(onDay(open, "2026-12-09", "2026-12-07")).toBe(true);
    expect(onDay({ from: null, to: null, stage_status: "not_started" }, "2026-12-09", "2026-12-07")).toBe(false);
    expect(onDay({ from: "2026-12-08", to: null, stage_status: "in_progress" }, "2026-12-20", "2026-12-07")).toBe(true);
  });

  it("describes the due date", () => {
    expect(dueText({ days_left: -2, overdue: true, status: "in_progress", completed_on: null })).toBe("Overdue by 2 days");
    expect(dueText({ days_left: 1, overdue: false, status: "in_progress", completed_on: null })).toBe("Due in 1 day");
    expect(dueText({ days_left: null, overdue: false, status: "completed", completed_on: "2026-12-01" })).toBe("Completed");
  });

  it("edits the stage template as text", () => {
    const t = [{ name: "Design", steps: ["Concept", "2D drawing"] }, { name: "Shipment", steps: [] }];
    expect(templateToText(t)).toBe("Design: Concept, 2D drawing\nShipment");
    expect(textToTemplate("Design: Concept, 2D drawing\n\n Shipment \nQC: a, , b")).toEqual([...t, { name: "QC", steps: ["a", "b"] }]);
  });
});

describe("stage numbers and colours", () => {
  const template = [{ name: "Stress analysis", steps: [] }, { name: "Procurement", steps: [] }, { name: "Design", steps: [] }];
  it("numbers stages from 0 by the standard list, else by position", () => {
    expect(stageNumber("procurement ", 5, template)).toBe(1);
    expect(stageNumber("Painting", 3, template)).toBe(3);
  });
  it("colours completed blue and current green", () => {
    expect(stageCell("done", false)).toContain("bg-stage-done");
    expect(stageCell("not_started", true)).toContain("bg-stage-now");
    expect(stageCell("in_progress", false)).toContain("bg-stage-now");
    expect(stageCell("not_started", false)).toContain("bg-white");
  });
});
