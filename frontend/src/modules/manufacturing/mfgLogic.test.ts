import { describe, expect, it } from "vitest";
import { countDue, counts, deptOf, stockText, deptText, findMaterial, isMachine, mainFiles, otherFiles, workOpen, matches, nextStatus, qtyText, sizeText, type Job } from "./mfgLogic";

const job = (p: Partial<Job>): Job => ({
  id: "1", machine: "cnc", job_no: "CNC-001/26-27", requested_by: "u1", requester_name: "Ravi", team: "design",
  customer_id: null, customer: "Acme", project_id: null, project_name: "", project_title: "EOL tester",
  part_name: "Locating pin", drawing_no: "EOL-012", material: "EN8", grade: "", size: "Ø20", qty: 4, unit: "Nos",
  shape: "", length_mm: null, width_mm: null, thickness_mm: null, dia_mm: null,
  needed_by: null, urgent: false, notes: "", status: "requested", status_note: "", assigned_person_id: null, assigned_name: "",
  accepted_on: null, completed_on: null, stored_on: null, store_received_by: "", late: false, created_at: "", notes_log: [], files: [], work_status: "not_started", requester_team: "", ...p,
});

describe("manufacturing jobs", () => {
  it("steps through the usual flow", () => {
    expect(nextStatus("requested")).toBe("accepted");
    expect(nextStatus("completed")).toBe("given_to_store");
    expect(nextStatus("given_to_store")).toBeNull();
    expect(nextStatus("on_hold")).toBeNull();
  });
  it("knows its machines", () => {
    expect(isMachine("cnc")).toBe(true);
    expect(isMachine("mill")).toBe(false);
  });
  it("searches and counts open jobs", () => {
    expect(matches(job({}), "en8")).toBe(true);
    expect(matches(job({}), "eol-012")).toBe(true);
    expect(matches(job({}), "bracket")).toBe(false);
    const jobs = [job({ urgent: true, late: true }), job({ status: "accepted" }), job({ status: "on_hold", late: true }), job({ status: "completed", late: true })];
    expect(counts(jobs)).toEqual({ requested: 1, accepted: 1, late: 2, urgent: 1 });
  });
  it("formats quantities", () => {
    expect(qtyText(4)).toBe("4");
    expect(qtyText(2.555)).toBe("2.56");
  });
});

describe("size in mm", () => {
  it("writes plate and rod sizes like the server", () => {
    expect(sizeText("plate", { length_mm: 300, width_mm: 200.5, thickness_mm: 12 })).toBe("300 × 200.5 × 12 mm");
    expect(sizeText("rod", { dia_mm: 50, length_mm: 120 })).toBe("Ø50 × 120 mm");
    expect(sizeText("rod", { dia_mm: 40 })).toBe("Ø40 mm");
    expect(sizeText("", { length_mm: 5 })).toBe("");
  });
});

describe("materials list", () => {
  const list = [{ name: "Aluminium plate", grade: "6061-T6", size: "", shape: "plate" as const },
    { name: "Aluminium plate", grade: "7075", size: "", shape: "plate" as const }, { name: "EN8 bar", grade: "", size: "Ø50", shape: "rod" as const }];
  it("finds the entry a job points to", () => {
    expect(findMaterial(list, " en8 BAR ")?.size).toBe("Ø50");
    expect(findMaterial(list, "Aluminium plate")).toBeUndefined();
    expect(findMaterial(list, "aluminium plate", "7075")?.grade).toBe("7075");
    expect(findMaterial(list, "Brass")).toBeUndefined();
  });
});

describe("program and drawing files", () => {
  const f = (id: string, kind: "program" | "drawing" | "other") => ({ id, name: id, size: 1, content_type: "", created_at: "", uploaded_by: null, kind });
  it("splits the machine's own file from the rest", () => {
    const files = [f("a", "program"), f("b", "drawing"), f("c", "other")];
    expect(mainFiles(job({ files })).map((x) => x.id)).toEqual(["a"]);
    expect(mainFiles(job({ machine: "lathe", files })).map((x) => x.id)).toEqual(["b"]);
    expect(otherFiles(job({ machine: "lathe", files })).map((x) => x.id)).toEqual(["a", "c"]);
  });
  it("lets the machinist set open and completed jobs only", () => {
    expect(workOpen("accepted")).toBe(true);
    expect(workOpen("on_hold")).toBe(false);
    expect(workOpen("given_to_store")).toBe(false);
  });
});

describe("requester department", () => {
  it("comes from People, else the older team pick", () => {
    expect(deptText(job({ requester_team: "Machine shop", team: "design" }))).toBe("Machine shop");
    expect(deptText(job({ team: "assembly" }))).toBe("Assembly team");
    expect(deptText(job({ team: "other" }))).toBe("");
    expect(deptOf({ "Ravi Kumar": "Assembly", Asha: "" }, " ravi  KUMAR ")).toBe("Assembly");
    expect(deptOf({ Asha: "" }, "Asha")).toBe("");
    expect(deptOf({ Asha: "" }, "Visitor")).toBeUndefined();
  });
});

describe("materials stock count", () => {
  it("is due weekly", () => {
    expect(countDue({ counted_on: null }, "2026-12-07")).toBe(true);
    expect(countDue({ counted_on: "2026-11-30" }, "2026-12-07")).toBe(false);
    expect(countDue({ counted_on: "2026-11-29" }, "2026-12-07")).toBe(true);
  });
  it("writes the quantity on hand", () => {
    expect(stockText({ qty: 12, unit: "Sheets" })).toBe("12 Sheets");
    expect(stockText({ qty: 2.5 })).toBe("2.5 Nos");
    expect(stockText({ qty: null })).toBe("");
  });
});
