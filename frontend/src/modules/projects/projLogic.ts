/** Project tracking: types, labels and the date maths for the resource and day views. */
import { addDays, toDate } from "../people/peopleLogic";

export type ProjectStatus = "not_started" | "in_progress" | "on_hold" | "completed" | "cancelled";
export type ProjectType = "new" | "reusable" | "service" | "buy_and_sell" | "other";
export type StageStatus = "not_started" | "in_progress" | "done" | "skipped";

export const STATUS_LABELS: Record<ProjectStatus, string> = {
  not_started: "Not started", in_progress: "In progress", on_hold: "On hold", completed: "Completed", cancelled: "Cancelled",
};
export const STATUS_STYLES: Record<ProjectStatus, string> = {
  not_started: "bg-paper text-muted", in_progress: "bg-fixture-soft text-navy", on_hold: "bg-draft-soft text-draft",
  completed: "bg-sent-soft text-sent", cancelled: "bg-danger-soft text-danger",
};
export const TYPE_LABELS: Record<ProjectType, string> = {
  new: "New", reusable: "Reusable", service: "Service", buy_and_sell: "Buy and sell", other: "Other",
};
export const STAGE_LABELS: Record<StageStatus, string> = {
  not_started: "To do", in_progress: "Working", done: "Done", skipped: "Not needed",
};
export const STAGE_STYLES: Record<StageStatus, string> = {
  not_started: "border-line bg-white text-muted", in_progress: "border-navy bg-fixture-soft text-navy",
  done: "border-sent/40 bg-sent-soft text-sent", skipped: "border-dashed border-line bg-paper text-muted line-through",
};

/** Colour of a stage's numbered cell: completed blue, current green, skipped struck through, the rest plain. */
export function stageCell(status: StageStatus, current: boolean): string {
  if (status === "done") return "border-stage-done bg-stage-done text-white";
  if (current || status === "in_progress") return "border-stage-now bg-stage-now text-white";
  if (status === "skipped") return "border-dashed border-line bg-paper text-muted line-through";
  return "border-line bg-white text-muted";
}

/** A stage's number: its place in the standard stages (0 = first), else its place in the project. */
export function stageNumber(name: string, index: number, template: { name: string }[]): number {
  const k = name.trim().toLowerCase();
  const at = template.findIndex((t) => t.name.trim().toLowerCase() === k);
  return at >= 0 ? at : index;
}

export interface Step { name: string; done: boolean; note: string }
export interface StagePerson { id: string; person_id: string; name: string; team: string; start_on: string | null; end_on: string | null; from: string | null; to: string | null }
export interface Stage {
  id: string; sl_no: number; name: string; status: StageStatus; start_on: string | null; end_on: string | null;
  done_on: string | null; steps: Step[]; notes: string; people: StagePerson[]; steps_done: number;
}
export interface ProjectItem { id?: string; sl_no?: number; description: string; qty: number | null; unit: string; delivered_qty: number }
export interface Project {
  id: string; title: string; customer_id: string | null; customer_po_id: string | null; customer_po_no: string;
  po_date: string | null; amount: number | null; currency: "INR" | "USD"; project_type: ProjectType; status: ProjectStatus;
  start_on: string | null; due_on: string | null; completed_on: string | null; remarks: string;
  customers: { id: string; company_name: string } | null;
  items: ProjectItem[]; stages: Stage[];
  current_stage: { id: string; name: string; status: StageStatus; people: string[] } | null;
  stages_done: number; stages_total: number; progress: number; people: string[];
  overdue: boolean; days_left: number | null;
  /** Files of the linked customer PO (only on a single project). */
  po_files?: PoFile[];
}
export interface PoFile { id: string; name: string; size: number; content_type: string; uploaded_by: string | null; created_at: string }
export interface StageTemplate { name: string; steps: string[] }
export interface PersonOption { id: string; name: string; team: string }
export interface ProjectOptions {
  customers: { id: string; company_name: string }[];
  customer_pos: { id: string; po_no: string; project_name: string; customer_id: string | null; customer: string; status: string }[];
  people: PersonOption[];
  stages: StageTemplate[];
}
export interface Work {
  assignment_id: string; project_id: string; project: string; customer: string; stage_id: string; stage: string;
  stage_status: StageStatus; from: string | null; to: string | null; due_on: string | null;
}
export interface Resources { start: string; end: string; people: { person_id: string; name: string; team: string; work: Work[] }[] }

/** Monday of the week holding iso. */
export function weekStart(iso: string): string {
  return addDays(iso, -((toDate(iso).getDay() + 6) % 7));
}

export function days(start: string, n: number): string[] {
  return Array.from({ length: n }, (_, i) => addDays(start, i));
}

/** Whether a piece of work falls on a day; open-ended work (no dates, stage under way) counts from today on. */
export function onDay(w: Pick<Work, "from" | "to" | "stage_status">, day: string, today: string): boolean {
  const from = w.from ?? (w.stage_status === "in_progress" ? today : null);
  if (!from) return false;
  return from <= day && (w.to ? day <= w.to : w.stage_status === "in_progress" || day === from);
}

/** "Due in 5 days", "Overdue by 2 days", "" when there's no due date. */
export function dueText(p: Pick<Project, "days_left" | "overdue" | "status" | "completed_on">): string {
  if (p.status === "completed") return "Completed";
  if (p.days_left === null) return "";
  if (p.days_left < 0) return `Overdue by ${-p.days_left} ${p.days_left === -1 ? "day" : "days"}`;
  if (p.days_left === 0) return "Due today";
  return `Due in ${p.days_left} ${p.days_left === 1 ? "day" : "days"}`;
}

/** Stage template as text for editing: one stage per line, "Name: step, step". */
export function templateToText(t: StageTemplate[]): string {
  return t.map((s) => (s.steps.length ? `${s.name}: ${s.steps.join(", ")}` : s.name)).join("\n");
}

export function textToTemplate(text: string): StageTemplate[] {
  return text.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
    const [name, rest = ""] = l.split(/:(.*)/s);
    return { name: name.trim(), steps: rest.split(",").map((s) => s.trim()).filter(Boolean) };
  });
}

export const shortDate = (iso: string | null) => {
  if (!iso) return "";
  const d = toDate(iso);
  return `${d.getDate()} ${d.toLocaleString("en-IN", { month: "short" })}`;
};
