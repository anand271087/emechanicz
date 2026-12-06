import { expect, it } from "vitest";
import { lineProblems, linesForApi, newLine, totalQty } from "./dcLogic";

it("keeps filled lines and checks them", () => {
  const lines = [newLine({ description: " Clamp ", qty: "4" }), newLine(), newLine({ description: "Pin", qty: "0.5", unit: "" })];
  expect(linesForApi(lines)).toEqual([
    { description: "Clamp", part_no: "", qty: 4, unit: "Nos", remarks: "", stock_item_id: null },
    { description: "Pin", part_no: "", qty: 0.5, unit: "Nos", remarks: "", stock_item_id: null }]);
  expect(totalQty(lines)).toBe(4.5);
  expect(lineProblems(lines)).toEqual([]);
  expect(lineProblems([newLine()])).toEqual(["Add at least one item"]);
  expect(lineProblems([newLine({ part_no: "X", qty: "a" })])).toEqual(["Item 1: add a description", "Item 1: qty must be more than 0"]);
});
