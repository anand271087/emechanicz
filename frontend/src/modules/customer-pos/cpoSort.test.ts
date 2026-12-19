import { describe, expect, it } from "vitest";
import { sortCpos } from "./cpoLogic";

const list = [
  { id: "a", po_date: "2026-11-04" },
  { id: "b", po_date: null },
  { id: "c", po_date: "2026-12-10" },
  { id: "d", po_date: "2026-11-24" },
];
const ids = (l: { id: string }[]) => l.map((x) => x.id).join("");

describe("sortCpos", () => {
  it("sorts by PO date with undated POs last", () => {
    expect(ids(sortCpos(list, "date_desc"))).toBe("cdab");
    expect(ids(sortCpos(list, "date_asc"))).toBe("adcb");
  });
  it("keeps the server order for recently added", () => {
    expect(ids(sortCpos(list, "added"))).toBe("abcd");
  });
});
