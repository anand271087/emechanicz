import { describe, expect, it } from "vitest";
import { dayTotal, fitsDay, hoursOn, hoursText, onDate } from "./taskLogic";

const t = (id: string, logs: [string, number][]) => ({ id, start_on: "2026-12-07", end_on: "2026-12-12",
  logs: logs.map(([on_date, hours], i) => ({ id: `${id}${i}`, task_id: id, person_id: "p", on_date, hours, note: "" })) });

describe("task logic", () => {
  it("sums the day", () => {
    const tasks = [t("a", [["2026-12-09", 4], ["2026-12-08", 8]]), t("b", [["2026-12-09", 2.5]])];
    expect(hoursOn(tasks[0], "2026-12-09")).toBe(4);
    expect(dayTotal(tasks, "2026-12-09")).toBe(6.5);
    expect(fitsDay(tasks, "a", "2026-12-09", 21.5)).toBe(true);
    expect(fitsDay(tasks, "a", "2026-12-09", 22)).toBe(false);
  });
  it("places tasks on days and writes hours", () => {
    expect(onDate(t("a", []), "2026-12-12")).toBe(true);
    expect(onDate(t("a", []), "2026-12-13")).toBe(false);
    expect(hoursText(6.5)).toBe("6.5 h");
    expect(hoursText(0.75)).toBe("45 min");
  });
});
