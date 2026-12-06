export interface Series {
  week: number; month: number; year: number;
  weeks: { start: string; count: number }[];
  months: { month: string; count: number }[];
}

export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "7 Dec" for the week starting 2026-12-07; "Dec '26" for the month 2026-12. */
export function periodLabel(iso: string, kind: "week" | "month"): string {
  const [y, m, d] = iso.split("-").map(Number);
  return kind === "week" ? `${d} ${MONTHS[m - 1]}` : `${MONTHS[m - 1]} '${String(y).slice(2)}`;
}
