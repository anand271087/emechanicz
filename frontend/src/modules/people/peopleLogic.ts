/** People list and leave: types, filters and the date maths the leave form and calendar use. */

export interface Person {
  id: string;
  name: string;
  employee_code: string;
  team: string;
  designation: string;
  phone: string;
  email: string;
  address: string;
  dob: string | null;
  emergency_contact: string;
  blood_group: string;
  joining_date: string | null;
  user_id: string | null;
  active: boolean;
  notes: string;
}

export type PersonIn = Omit<Person, "id">;

export const emptyPerson: PersonIn = {
  name: "", employee_code: "", team: "", designation: "", phone: "", email: "", address: "", dob: null, emergency_contact: "", blood_group: "",
  joining_date: null, user_id: null, active: true, notes: "",
};

export type PersonColumn = "employee_code" | "name" | "team" | "designation" | "phone";
export type PersonFilters = Partial<Record<PersonColumn | "status", string>>;

/** Search every text column, then per-column filters; status "active" / "left" / "" (all). */
export function filterPeople<T extends PersonIn>(list: T[], search: string, filters: PersonFilters): T[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter((p) => {
    const hay = [p.employee_code ?? "", p.name, p.team, p.designation, p.phone, p.email, p.address, p.emergency_contact].join(" ").toLowerCase();
    if (!words.every((w) => hay.includes(w))) return false;
    if (filters.status === "active" && !p.active) return false;
    if (filters.status === "left" && p.active) return false;
    return (["employee_code", "name", "team", "designation", "phone"] as const).every((c) => {
      const want = (filters[c] ?? "").trim().toLowerCase();
      return !want || (p[c] ?? "").toLowerCase().includes(want);
    });
  });
}

// ---- leave ------------------------------------------------------------------------------------

export type LeaveType = "family_emergency" | "sick" | "casual" | "others";
export type LeaveStatus = "pending" | "approved" | "rejected" | "cancelled";

export const LEAVE_TYPES: LeaveType[] = ["casual", "sick", "family_emergency", "others"];
export const LEAVE_LABELS: Record<LeaveType, string> = {
  family_emergency: "Family emergency", sick: "Sick", casual: "Casual", others: "Others",
};
/** Chip colours per type on the calendar and lists. */
export const LEAVE_STYLES: Record<LeaveType, string> = {
  casual: "bg-[#dbeafe] text-[#1e40af]",
  sick: "bg-[#fde68a] text-[#854d0e]",
  family_emergency: "bg-[#fecaca] text-[#991b1b]",
  others: "bg-[#e5e7eb] text-[#374151]",
};
export const STATUS_LABELS: Record<LeaveStatus, string> = {
  pending: "Waiting for approval", approved: "Approved", rejected: "Rejected", cancelled: "Cancelled",
};
export const STATUS_STYLES: Record<LeaveStatus, string> = {
  pending: "bg-draft-soft text-draft", approved: "bg-sent-soft text-sent", rejected: "bg-danger-soft text-danger",
  cancelled: "bg-paper text-muted",
};

export interface LeaveSettings { allowance: Record<LeaveType, number | null>; notice_days: number; weekly_off: number[] }

export interface LeaveRequest {
  id: string;
  person_id: string;
  person_name: string;
  team: string;
  leave_type: LeaveType;
  from_date: string;
  to_date: string;
  days: number;
  reason?: string;
  status: LeaveStatus;
  decision_note?: string;
  decided_at?: string | null;
  created_at?: string;
  mine: boolean;
  over_allowance?: boolean;
}

export interface Balance { leave_type: LeaveType; label: string; allowance: number | null; taken: number; pending: number; left: number | null }

export interface Holiday { id: string; on_date: string; name: string }

/** Company holiday chip colour (not a leave type). */
export const HOLIDAY_STYLE = "bg-[#ede9fe] text-[#5b21b6]";

export interface LeaveMe {
  person: Person | null;
  /** Company holidays this financial year and next. */
  holidays: Holiday[];
  balances: Balance[];
  settings: LeaveSettings;
  today: string;
  fy: string;
  needs_notice: LeaveType[];
}

/** ISO date ↔ Date in local time without timezone drift. */
export const toDate = (iso: string) => { const [y, m, d] = iso.split("-").map(Number); return new Date(y, m - 1, d); };
export const toIso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const addDays = (iso: string, n: number) => { const d = toDate(iso); d.setDate(d.getDate() + n); return toIso(d); };

/** Python weekday (Mon 0 … Sun 6) of an ISO date, to compare with the weekly_off setting. */
export const pyWeekday = (iso: string) => (toDate(iso).getDay() + 6) % 7;

/** Leave days from–to inclusive without weekly offs or company holidays: same count as the server. */
export function countDays(from: string, to: string, weeklyOff: number[], holidays: readonly string[] = []): number {
  if (!from || !to || to < from) return 0;
  let n = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) if (!weeklyOff.includes(pyWeekday(d)) && !holidays.includes(d)) n++;
  return n;
}

/** The first day a request of this type may start, or null when the type needs no notice. */
export function earliestStart(type: LeaveType, today: string, s: Pick<LeaveSettings, "notice_days">, needsNotice: LeaveType[]): string | null {
  return needsNotice.includes(type) ? addDays(today, s.notice_days) : null;
}

/** Weeks (Mon–Sun) covering a month, as ISO dates; days outside the month are included to fill the rows. */
export function monthGrid(year: number, month: number): string[][] {
  const first = new Date(year, month, 1);
  const start = new Date(year, month, 1 - ((first.getDay() + 6) % 7));
  const weeks: string[][] = [];
  for (let w = 0; w < 6; w++) {
    const week = Array.from({ length: 7 }, (_, i) => toIso(new Date(start.getFullYear(), start.getMonth(), start.getDate() + w * 7 + i)));
    if (w > 3 && toDate(week[0]).getMonth() !== month) break;
    weeks.push(week);
  }
  return weeks;
}

export const dmy = (iso: string) => iso.slice(0, 10).split("-").reverse().join("-");
