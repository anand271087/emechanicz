import { describe, expect, it } from "vitest";
import type { DashboardMonth } from "../../lib/types";
import { dueText, monthTick, niceMax, share, spreadLabels, trendValue } from "./dashLogic";

const month = (m: string, extra: Partial<DashboardMonth> = {}): DashboardMonth => ({
  month: m, label: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(m.slice(5)) - 1],
  year: Number(m.slice(0, 4)), quotations: 3, quotation_value: 1000, customer_pos: 1, customer_po_value: 500,
  vendor_pos: 2, vendor_po_value: 200, ...extra,
});

describe("dashboard logic", () => {
  it("picks counts or values", () => {
    expect(trendValue(month("2026-09"), "customer_pos", "count")).toBe(1);
    expect(trendValue(month("2026-09"), "customer_pos", "value")).toBe(500);
    expect(trendValue(month("2026-09"), "vendor_pos", "value")).toBe(200);
  });

  it("rounds the axis top up to an even, whole figure", () => {
    expect(niceMax(0)).toBe(4);
    expect(niceMax(7)).toBe(8);
    expect(niceMax(13)).toBe(16);
    expect(niceMax(123900)).toBe(150000);
  });

  it("shows the year on the first month and on January", () => {
    expect(monthTick(month("2025-10"), true)).toBe("Oct '25");
    expect(monthTick(month("2025-11"), false)).toBe("Nov");
    expect(monthTick(month("2026-01"), false)).toBe("Jan '26");
  });

  it("works out shares only when there is a whole", () => {
    expect(share(1, 3)).toBe(33);
    expect(share(5, 0)).toBeNull();
  });

  it("pushes end labels apart without reordering them", () => {
    expect(spreadLabels([50, 50, 50], 14, 0, 200)).toEqual([50, 64, 78]);
    expect(spreadLabels([100, 20], 14, 0, 200)).toEqual([100, 20]);
    expect(spreadLabels([195, 195], 14, 0, 200)).toEqual([186, 200]);
  });

  it("describes due dates", () => {
    expect(dueText(-1)).toBe("Overdue by 1 day");
    expect(dueText(0)).toBe("Due today");
    expect(dueText(5)).toBe("Due in 5 days");
    expect(dueText(null)).toBe("No due date");
  });
});
