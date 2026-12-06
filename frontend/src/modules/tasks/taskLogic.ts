/** Daily tasks: types and the sums for the day and week views. */
export interface TaskLog { id: string; task_id: string; person_id: string; on_date: string; hours: number; note: string }
export interface Task {
  id: string; person_id: string; person_name: string; team: string; title: string; details: string;
  project_id: string | null; project_title: string; customer: string; kind: "daily" | "weekly";
  start_on: string; end_on: string; planned_hours: number | null; status: "open" | "done" | "cancelled";
  done_on: string | null; assigned_by: string | null; assigned_by_name: string; self_assigned: boolean; logs: TaskLog[]; hours: number;
}
export interface TasksMe {
  person: { id: string; name: string } | null; is_manager: boolean; today: string;
  people: { id: string; name: string; team: string }[];
  projects: { id: string; title: string; customer: string }[];
}
export interface Entries {
  date: string; entered: number; not_entered: number; on_leave: number; tasks: number; done: number; hours: number;
  people: { person_id: string; name: string; team: string; has_login: boolean; tasks: number; done: number; hours: number;
    entered: boolean; on_leave: boolean }[];
}

export const QUICK_HOURS = [1, 2, 4, 8];

export const onDate = (t: Pick<Task, "start_on" | "end_on">, day: string) => t.start_on <= day && day <= t.end_on;

export const hoursOn = (t: Pick<Task, "logs">, day: string) => t.logs.find((l) => l.on_date === day)?.hours ?? 0;

/** Hours logged on a day across these tasks. */
export function dayTotal(tasks: Pick<Task, "logs">[], day: string): number {
  return Math.round(tasks.reduce((s, t) => s + hoursOn(t, day), 0) * 100) / 100;
}

/** "6 h", "6.5 h", "45 min". */
export function hoursText(h: number): string {
  if (h > 0 && h < 1) return `${Math.round(h * 60)} min`;
  return `${Number(h.toFixed(2))} h`;
}

/** Whether setting `hours` on one task keeps the day within 24 hours. */
export function fitsDay(tasks: Pick<Task, "id" | "logs">[], taskId: string, day: string, hours: number): boolean {
  return tasks.filter((t) => t.id !== taskId).reduce((s, t) => s + hoursOn(t, day), 0) + hours <= 24;
}
