import { apiFetch } from "../../lib/api";

export type Machine = "cnc" | "lathe";
export type Team = "design" | "assembly" | "other";
export type JobStatus = "requested" | "accepted" | "completed" | "given_to_store" | "on_hold" | "cancelled";

export const MACHINES: Record<Machine, string> = { cnc: "CNC", lathe: "Lathe" };
export const TEAMS: Record<Team, string> = { design: "Design team", assembly: "Assembly team", other: "Other" };
export const JOB_LABELS: Record<JobStatus, string> = {
  requested: "Requested", accepted: "Accepted", completed: "Completed", given_to_store: "Given to store",
  on_hold: "On hold", cancelled: "Cancelled",
};
export const JOB_STYLES: Record<JobStatus, string> = {
  requested: "bg-draft-soft text-draft", accepted: "bg-fixture-soft text-navy", completed: "bg-sent-soft text-sent",
  given_to_store: "bg-sent-soft text-sent", on_hold: "bg-paper text-muted", cancelled: "bg-danger-soft text-danger",
};
/** The usual order a job moves through; on hold and cancelled sit beside it. */
export const FLOW: JobStatus[] = ["requested", "accepted", "completed", "given_to_store"];

export type FileKind = "program" | "drawing" | "other";
export interface JobFile { id: string; name: string; size: number; content_type: string; created_at: string; uploaded_by: string | null; kind: FileKind }

/** The file each machine works from, uploaded in the job's material box: the CNC runs a program, the lathe follows a drawing. */
export const MAIN_FILE: Record<Machine, { kind: Exclude<FileKind, "other">; label: string; inText: string }> = {
  cnc: { kind: "program", label: "CNC program", inText: "CNC program" }, lathe: { kind: "drawing", label: "Drawing", inText: "drawing" },
};
export const mainFiles = (job: Pick<Job, "machine" | "files">) => job.files.filter((f) => f.kind === MAIN_FILE[job.machine].kind);
export const otherFiles = (job: Pick<Job, "machine" | "files">) => job.files.filter((f) => f.kind !== MAIN_FILE[job.machine].kind);

/** The machinist's own word on a job. */
export type WorkStatus = "not_started" | "in_progress" | "completed";
export const WORK_LABELS: Record<WorkStatus, string> = { not_started: "Yet to start", in_progress: "In progress", completed: "Completed" };
export const WORK_STYLES: Record<WorkStatus, string> = {
  not_started: "border-line bg-white text-muted", in_progress: "border-draft bg-draft-soft text-draft", completed: "border-sent bg-sent-soft text-sent",
};
/** A job the machinist can still set: not on hold, cancelled or already with the store. */
export const workOpen = (status: JobStatus) => status === "requested" || status === "accepted" || status === "completed";
export interface JobNote { id: string; on_date: string; text: string; created_by: string | null; by_name: string }

export interface Job {
  id: string; machine: Machine; job_no: string; requested_by: string; requester_name: string; team: Team;
  customer_id: string | null; customer: string; project_id: string | null; project_name: string; project_title: string;
  part_name: string; drawing_no: string; material: string; grade: string; size: string; qty: number; unit: string;
  shape: Shape; length_mm: number | null; width_mm: number | null; thickness_mm: number | null; dia_mm: number | null;
  needed_by: string | null; urgent: boolean; notes: string;
  status: JobStatus; status_note: string; assigned_person_id: string | null; assigned_name: string;
  accepted_on: string | null; completed_on: string | null; stored_on: string | null; store_received_by: string;
  late: boolean; created_at: string; notes_log: JobNote[]; files: JobFile[];
  work_status: WorkStatus;
  /** The requester's department from People (empty when the name isn't a People record). */
  requester_team: string;
  /** Only on a single job: the caller is its machinist or on the manufacturing team. */
  can_set_work?: boolean;
}

export interface MfgMe {
  can_manage: boolean; can_count: boolean; today: string; team: Team;
  customers: { id: string; name: string }[];
  projects: { id: string; title: string; customer: string; customer_id: string | null }[];
  people: { id: string; name: string }[];
  my_name: string; requesters: string[]; materials: MfgMaterial[];
  /** People name → department (People → team). */
  departments: Record<string, string>;
}

export type Shape = "" | "plate" | "rod";
/** A board / bar the machine shop uses: name, grade or part number, the stock size we keep, and its shape. */
export interface MfgMaterial {
  name: string; grade: string; size: string;
  /** Older entries only: no longer asked for on the Materials page. */
  shape?: "plate" | "rod";
  /** The machine whose list it is on (CNC boards, lathe bars); unset = both. */
  machine?: Machine | null;
  /** The inventory lead's last count: quantity on hand, its unit, the day counted and who counted. */
  qty?: number | null; unit?: string; counted_on?: string | null; counted_by?: string;
}

/** The materials on one machine's list: its own and those kept for both. */
export function forMachine<T extends Pick<MfgMaterial, "machine">>(list: T[], machine: Machine): T[] {
  return list.filter((m) => !m.machine || m.machine === machine);
}

/** Days between counts of the materials on hand: the inventory lead updates them weekly. */
export const COUNT_EVERY_DAYS = 7;

/** True when a material has never been counted or its count is older than a week. */
export function countDue(m: Pick<MfgMaterial, "counted_on">, today: string): boolean {
  if (!m.counted_on) return true;
  return (Date.parse(today) - Date.parse(m.counted_on)) / 86_400_000 > COUNT_EVERY_DAYS;
}

/** "12 Sheets" / "2.5 Nos"; empty when never counted. */
export const stockText = (m: Pick<MfgMaterial, "qty" | "unit">) =>
  m.qty == null ? "" : `${Number.isInteger(m.qty) ? m.qty : Number(m.qty.toFixed(3))} ${m.unit || "Nos"}`;

/** The listed material a job's name (and grade, if typed) points to: an exact grade match, else the only entry with that name. */
export function findMaterial(list: MfgMaterial[], name: string, grade = ""): MfgMaterial | undefined {
  const n = name.trim().toLowerCase(), g = grade.trim().toLowerCase();
  if (!n) return undefined;
  const same = list.filter((m) => m.name.toLowerCase() === n);
  return (g ? same.find((m) => (m.grade ?? "").toLowerCase() === g) : undefined) ?? (same.length === 1 ? same[0] : undefined);
}
export const SHAPES: Record<"plate" | "rod", string> = { plate: "Plate / board (L × W × T)", rod: "Rod / bar (Ø × L)" };

const mm = (v: number | null | undefined) => (v == null ? "" : String(Number(v.toFixed(2))));

/** "300 × 200 × 12 mm" for a plate, "Ø50 × 120 mm" for a rod, "" with no mm size (same as the server). */
export function sizeText(shape: Shape, d: { length_mm?: number | null; width_mm?: number | null; thickness_mm?: number | null; dia_mm?: number | null }): string {
  const parts = shape === "plate" ? [d.length_mm, d.width_mm, d.thickness_mm].filter((v) => v != null).map(mm)
    : shape === "rod" ? [...(d.dia_mm != null ? [`Ø${mm(d.dia_mm)}`] : []), ...(d.length_mm != null ? [mm(d.length_mm)] : [])] : [];
  return parts.length ? `${parts.join(" × ")} mm` : "";
}

export const isMachine = (m: string | undefined): m is Machine => m === "cnc" || m === "lathe";

/** The next step in the usual flow, or null at the end (or when held / cancelled). */
export function nextStatus(s: JobStatus): JobStatus | null {
  const i = FLOW.indexOf(s);
  return i >= 0 && i < FLOW.length - 1 ? FLOW[i + 1] : null;
}

/** Jobs matching the search text (job no, part, drawing, material, size, customer, project, who asked, machinist). */
export function matches(j: Job, search: string): boolean {
  const s = search.trim().toLowerCase();
  if (!s) return true;
  return [j.job_no, j.part_name, j.drawing_no, j.material, j.grade, j.size, j.customer, j.project_title, j.requester_name, j.assigned_name]
    .some((x) => x.toLowerCase().includes(s));
}

export function counts(jobs: Job[]) {
  const open = jobs.filter((j) => j.status === "requested" || j.status === "accepted" || j.status === "on_hold");
  return {
    requested: open.filter((j) => j.status === "requested").length,
    accepted: open.filter((j) => j.status === "accepted").length,
    late: open.filter((j) => j.late).length,
    urgent: open.filter((j) => j.urgent).length,
  };
}

/** "12", "2.5" — quantities without trailing zeros. */
export function qtyText(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2)));
}

export const MAX_FILE_MB = 50;
export function tooBig(files: File[]): string {
  const big = files.find((f) => f.size > MAX_FILE_MB * 1024 * 1024);
  return big ? `${big.name} is larger than ${MAX_FILE_MB} MB.` : "";
}

export async function openJobFile(jobId: string, file: JobFile): Promise<void> {
  const tab = window.open("", "_blank");
  const res = await apiFetch(`/api/v1/manufacturing/jobs/${jobId}/files/${file.id}?inline=true`);
  const url = URL.createObjectURL(await res.blob());
  if (tab) tab.location.href = url;
  else window.location.href = url;
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** The requester's department: from People, else the team picked on older jobs. */
export const deptText = (j: Pick<Job, "requester_team" | "team">) => j.requester_team || (j.team && j.team !== "other" ? TEAMS[j.team] : "");

/** The department of a typed / picked requester name, matched like the server (case and spaces ignored). */
export function deptOf(departments: Record<string, string>, name: string): string | undefined {
  const key = name.split(/\s+/).filter(Boolean).join(" ").toLowerCase();
  const hit = Object.keys(departments).find((n) => n.split(/\s+/).filter(Boolean).join(" ").toLowerCase() === key);
  return hit === undefined ? undefined : departments[hit];
}
