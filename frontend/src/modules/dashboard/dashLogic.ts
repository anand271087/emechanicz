import type { DashboardMonth } from "../../lib/types";

/**
 * One colour per kind of record, the same everywhere on the dashboard (validated categorical palette,
 * slots 1–6 in order). These colours are only ever used for marks and swatches; text stays in text colours.
 */
export const SERIES_COLORS = {
  quotations: "#257de0",
  customer_pos: "#f47230",
  vendor_pos: "#00b894",
  vendor_projects: "#f2a600",
  leave: "#ee7fac",
  tasks: "#008a17",
} as const;

export type TrendKey = "quotations" | "customer_pos" | "vendor_pos";
export type TrendMode = "count" | "value";

export const TREND_SERIES: { key: TrendKey; label: string; color: string }[] = [
  { key: "quotations", label: "Quotations", color: SERIES_COLORS.quotations },
  { key: "customer_pos", label: "Customer POs", color: SERIES_COLORS.customer_pos },
  { key: "vendor_pos", label: "Vendor POs", color: SERIES_COLORS.vendor_pos },
];

const VALUE_FIELD: Record<TrendKey, keyof DashboardMonth> = {
  quotations: "quotation_value", customer_pos: "customer_po_value", vendor_pos: "vendor_po_value",
};

/** The figure plotted for one series in one month: a count, or the rupee value. */
export function trendValue(m: DashboardMonth, key: TrendKey, mode: TrendMode): number {
  return Number(mode === "count" ? m[key] : m[VALUE_FIELD[key]]);
}

/** Axis top that is a whole, even number, so the midpoint tick is whole too. */
export function niceMax(n: number): number {
  if (n <= 4) return 4;
  const step = 10 ** Math.floor(Math.log10(n)) / 2;
  const top = Math.ceil(n / step) * step;
  return top % 2 === 0 ? top : top + 1;
}

/** "Jan '27" for January and for the first month shown, so the year is never in doubt; else "Feb". */
export function monthTick(m: DashboardMonth, first: boolean): string {
  return first || m.month.endsWith("-01") ? `${m.label} '${String(m.year).slice(2)}` : m.label;
}

/** Whole per cent of part in whole, or null when there's nothing to compare with. */
export function share(part: number, whole: number): number | null {
  return whole > 0 ? Math.round((part / whole) * 100) : null;
}

/**
 * Y positions for labels at the right end of the lines, pushed apart so none overlap
 * (keeps the input order). `gap` is the least distance between two labels.
 */
export function spreadLabels(ys: number[], gap: number, min: number, max: number): number[] {
  const order = ys.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y);
  for (let k = 1; k < order.length; k++) order[k].y = Math.max(order[k].y, order[k - 1].y + gap);
  const over = order.length ? order[order.length - 1].y - max : 0;
  if (over > 0) for (const o of order) o.y -= over;
  for (let k = order.length - 2; k >= 0; k--) order[k].y = Math.min(order[k].y, order[k + 1].y - gap);
  const out = new Array<number>(ys.length);
  for (const o of order) out[o.i] = Math.max(min, o.y);
  return out;
}

/** "Overdue by 3 days", "Due today", "Due in 5 days". */
export function dueText(daysLeft: number | null): string {
  if (daysLeft === null) return "No due date";
  if (daysLeft < 0) return `Overdue by ${-daysLeft} ${daysLeft === -1 ? "day" : "days"}`;
  if (daysLeft === 0) return "Due today";
  return `Due in ${daysLeft} ${daysLeft === 1 ? "day" : "days"}`;
}
