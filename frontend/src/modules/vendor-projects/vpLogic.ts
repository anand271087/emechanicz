/** Vendor projects: work given to a vendor, with parts and quantities, a timeline, notes and design files. */
import { apiFetch } from "../../lib/api";
import type { CpoFile } from "../customer-pos/cpoLogic";

export type VpStatus = "not_started" | "in_progress" | "on_hold" | "completed" | "cancelled";

export interface VpPart {
  id: string;
  sl_no: number;
  description: string;
  part_no: string;
  qty: number;
  unit: string;
  delivered_qty: number;
}

export interface VpNote { id: string; noted_on: string; text: string; created_at: string }

export interface VendorProject {
  id: string;
  title: string;
  vendor_id: string;
  vendors: { id: string; name: string; specialisation: string; location: string; phone: string; email: string; contact_person: string } | null;
  description: string;
  customer_id: string | null;
  customers: { id: string; company_name: string } | null;
  customer_po_id: string | null;
  customer_pos: { id: string; po_no: string; project_name: string } | null;
  customer_po_no: string;
  project_name: string;
  given_on: string;
  due_on: string | null;
  completed_on: string | null;
  status: VpStatus;
  parts: VpPart[];
  notes: VpNote[];
  files: CpoFile[];
  total_qty: number;
  delivered_qty: number;
  progress: number;
  overdue: boolean;
  days_left: number | null;
  latest_note?: VpNote | null;
  file_count?: number;
  created_at: string;
}

export const VP_STATUS_LABELS: Record<VpStatus, string> = {
  not_started: "Not started", in_progress: "In progress", on_hold: "On hold", completed: "Completed", cancelled: "Cancelled",
};

export const VP_STATUS_STYLES: Record<VpStatus, string> = {
  not_started: "bg-paper text-muted",
  in_progress: "bg-fixture-soft text-navy",
  on_hold: "bg-draft-soft text-draft",
  completed: "bg-sent-soft text-sent",
  cancelled: "bg-danger-soft text-danger",
};

/** "Due today", "Due in 5 days", "3 days overdue", "Completed 04-12-2026" … for the list and the page. */
export function timeline(p: Pick<VendorProject, "status" | "due_on" | "days_left" | "completed_on">): string {
  if (p.status === "completed") return p.completed_on ? `Completed ${fmt(p.completed_on)}` : "Completed";
  if (p.status === "cancelled") return "Cancelled";
  if (p.days_left == null) return "No due date";
  if (p.days_left === 0) return "Due today";
  if (p.days_left > 0) return `Due in ${p.days_left} day${p.days_left === 1 ? "" : "s"}`;
  return `${-p.days_left} day${p.days_left === -1 ? "" : "s"} overdue`;
}

const fmt = (iso: string) => iso.slice(0, 10).split("-").reverse().join("-");

/** Editable part; numbers are strings while typing. */
export interface EditPart { key: string; description: string; part_no: string; qty: string; unit: string; delivered_qty: string }

let nextKey = 0;
export const newPart = (p: Partial<EditPart> = {}): EditPart => ({
  key: `p${nextKey++}`, description: "", part_no: "", qty: "", unit: "Nos", delivered_qty: "", ...p,
});

export const fromParts = (parts: VpPart[]): EditPart[] => parts.map((p) => newPart({
  description: p.description, part_no: p.part_no, qty: String(p.qty), unit: p.unit,
  delivered_qty: p.delivered_qty ? String(p.delivered_qty) : "",
}));

const n = (s: string): number | null => (s.trim() === "" || Number.isNaN(Number(s)) ? null : Number(s));
const blank = (p: EditPart) => ![p.description, p.part_no, p.qty, p.delivered_qty].some((v) => v.trim());

export function partsForApi(parts: EditPart[]) {
  return parts.filter((p) => !blank(p)).map((p) => ({
    description: p.description.trim(), part_no: p.part_no.trim(), qty: n(p.qty) ?? 0, unit: p.unit.trim() || "Nos",
    delivered_qty: n(p.delivered_qty) ?? 0,
  }));
}

/** Problems to fix before saving, in the order the parts appear. Parts are optional. */
export function partProblems(parts: EditPart[]): string[] {
  const out: string[] = [];
  parts.filter((p) => !blank(p)).forEach((p, i) => {
    const q = n(p.qty);
    const d = n(p.delivered_qty);
    if (!p.description.trim()) out.push(`Part ${i + 1}: add a description`);
    if (q === null || q <= 0) out.push(`Part ${i + 1}: quantity must be more than 0`);
    if (p.delivered_qty.trim() && (d === null || d < 0)) out.push(`Part ${i + 1}: delivered must be a number`);
    else if (q !== null && d !== null && d > q) out.push(`Part ${i + 1}: delivered is more than the quantity`);
  });
  return out;
}

/** The saved project as a PUT body, with some fields changed (status from the page, delivered quantities). */
export function projectBody(p: VendorProject, patch: Record<string, unknown> = {}) {
  return {
    title: p.title, vendor_id: p.vendor_id, description: p.description, customer_id: p.customer_id,
    customer_po_id: p.customer_po_id, customer_po_no: p.customer_po_no, project_name: p.project_name,
    given_on: p.given_on, due_on: p.due_on, completed_on: p.completed_on, status: p.status,
    parts: p.parts.map(({ description, part_no, qty, unit, delivered_qty }) => ({ description, part_no, qty, unit, delivered_qty })),
    ...patch,
  };
}

export const MAX_DESIGN_MB = 50;

export function tooBigDesign(files: File[]): string {
  const big = files.find((f) => f.size > MAX_DESIGN_MB * 1024 * 1024);
  return big ? `${big.name} is larger than ${MAX_DESIGN_MB} MB.` : "";
}

export async function openDesign(projectId: string, file: CpoFile): Promise<void> {
  const tab = window.open("", "_blank");
  const res = await apiFetch(`/api/v1/vendor-projects/${projectId}/files/${file.id}?inline=true`);
  const url = URL.createObjectURL(await res.blob());
  if (tab) tab.location.href = url;
  else window.location.href = url;
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
