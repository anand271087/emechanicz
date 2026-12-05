import { describe, expect, it } from "vitest";
import { countDays, earliestStart, emptyPerson, filterPeople, monthGrid, pyWeekday } from "./peopleLogic";

describe("leave dates", () => {
  it("counts days without the weekly off, like the server", () => {
    expect(pyWeekday("2026-12-13")).toBe(6); // Sunday
    expect(countDays("2026-12-09", "2026-12-14", [6])).toBe(5);
    expect(countDays("2026-12-13", "2026-12-13", [6])).toBe(0);
    expect(countDays("2026-12-21", "2026-12-26", [6], ["2026-12-25"])).toBe(5);
    expect(countDays("2026-12-14", "2026-12-09", [6])).toBe(0);
    expect(countDays("2026-12-12", "2026-12-14", [5, 6])).toBe(1);
  });
  it("needs notice only for casual and others", () => {
    const s = { notice_days: 2 };
    expect(earliestStart("casual", "2026-12-30", s, ["casual", "others"])).toBe("2027-01-01");
    expect(earliestStart("sick", "2026-12-30", s, ["casual", "others"])).toBeNull();
  });
  it("builds Monday-first month weeks", () => {
    const weeks = monthGrid(2026, 11); // December 2026 starts on a Tuesday
    expect(weeks[0][0]).toBe("2026-11-30");
    expect(weeks[0][1]).toBe("2026-12-01");
    expect(weeks.at(-1)!.includes("2026-12-31")).toBe(true);
    expect(weeks.every((w) => w.length === 7)).toBe(true);
  });
});

describe("filterPeople", () => {
  const people = [
    { ...emptyPerson, name: "Ravi Kumar", team: "Design", phone: "98450" },
    { ...emptyPerson, name: "Asha", team: "Testing", active: false },
  ];
  it("searches, filters by column and by status", () => {
    expect(filterPeople(people, "design", {}).map((p) => p.name)).toEqual(["Ravi Kumar"]);
    expect(filterPeople(people, "", { team: "test" }).map((p) => p.name)).toEqual(["Asha"]);
    expect(filterPeople(people, "", { status: "active" }).map((p) => p.name)).toEqual(["Ravi Kumar"]);
    expect(filterPeople(people, "", { status: "left" }).map((p) => p.name)).toEqual(["Asha"]);
  });
});
