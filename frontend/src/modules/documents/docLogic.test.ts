import { expect, it } from "vitest";
import { when } from "./docLogic";

it("formats activity times as DD-MM-YYYY HH:MM", () => {
  const iso = new Date(2026, 11, 6, 9, 5).toISOString();
  expect(when(iso)).toBe("06-12-2026 09:05");
});
