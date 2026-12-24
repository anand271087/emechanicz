import { describe, expect, it } from "vitest";
import { fileKindText, pipeline, standing, STEP_ORDER, type Step } from "./pursuitLogic";

const steps = STEP_ORDER.map((key) => ({ key, status: "pending" } as Step));

describe("pursuit helpers", () => {
  it("says where an open enquiry stands, or its outcome", () => {
    expect(standing({ status: "open", current_step: "requirements", steps, closed_on: null })).toBe("Step 2 of 3: Requirements");
    expect(standing({ status: "won", current_step: null, steps, closed_on: "2026-12-18" })).toBe("Won");
    expect(standing({ status: "dropped", current_step: null, steps, closed_on: "2026-12-18" })).toBe("Not pursued");
  });

  it("counts open enquiries by current step, in flow order", () => {
    const got = pipeline([
      { status: "open", current_step: "quote" }, { status: "open", current_step: "quote" },
      { status: "open", current_step: "requirements" }, { status: "won", current_step: null },
    ]);
    expect(got[0]).toEqual({ key: "requirements", count: 1 });
    expect(got.find((x) => x.key === "quote")?.count).toBe(2);
    expect(got.map((x) => x.key)).not.toContain("enquiry");
  });
});

describe("fileKindText", () => {
  it("lists every kind and puts the typed text in place of Other", () => {
    expect(fileKindText({ kind: "requirement", kinds: ["requirement", "drawing", "other"], kind_note: "Sample photos" }))
      .toBe("Requirement / customer file, Concept drawing, Sample photos");
    expect(fileKindText({ kind: "bom" })).toBe("BOM / costing");
    expect(fileKindText({ kind: "other", kinds: ["other"], kind_note: "" })).toBe("Other");
  });
});
