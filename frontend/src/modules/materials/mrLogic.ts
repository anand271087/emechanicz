import { apiFetch } from "../../lib/api";

export type MrStatus = "to_procure" | "ordered" | "received" | "cancelled";

export const MR_LABELS: Record<MrStatus, string> = {
  to_procure: "To procure", ordered: "Ordered", received: "Received", cancelled: "Cancelled",
};
export const MR_STYLES: Record<MrStatus, string> = {
  to_procure: "bg-draft-soft text-draft", ordered: "bg-fixture-soft text-navy",
  received: "bg-sent-soft text-sent", cancelled: "bg-danger-soft text-danger",
};

export interface MrFile { id: string; name: string; size: number; content_type: string; created_at: string }

export interface MaterialRequest {
  id: string; requested_by: string; requester_name: string; person_id: string | null;
  batch_id: string; line_no: number; summary: string;
  customer_id: string | null; project_id: string | null; project_name: string; project_title: string; customer: string;
  item: string; specification: string; part_no: string; size: string; grade: string; link: string; files: MrFile[];
  qty: number; unit: string; needed_by: string | null; urgent: boolean; notes: string;
  status: MrStatus; status_note: string; status_on: string | null; handled_by_name: string;
  po_id: string | null; po_no: string; vendor: string; late: boolean; created_at: string;
  /** The stock item behind the line (issued from it, or the same part no / code / name), with stock on hand and photos. */
  stock?: { id: string; code: string; name: string; unit: string; on_hand: number; issued: boolean; images: { id: string; name: string }[] } | null;
}

export interface MrMe {
  can_procure: boolean; can_issue: boolean; today: string;
  projects: { id: string; title: string; customer: string; customer_id: string | null }[];
  pos: { id: string; po_no: string; vendor: string }[];
  customers: { id: string; name: string }[];
}

/** A line on the request form; `files` are datasheets uploaded once the request is saved. */
export interface Line {
  key: string; item: string; part_no: string; size: string; grade: string; link: string; qty: string; unit: string;
  specification?: string; files?: File[];
}

export const MAX_DATASHEET_MB = 25;

export function tooBig(files: File[]): string {
  const big = files.find((f) => f.size > MAX_DATASHEET_MB * 1024 * 1024);
  return big ? `${big.name} is larger than ${MAX_DATASHEET_MB} MB.` : "";
}

/** A typed link as something safe to open: web addresses only, "www.x.com" gets https://. */
export function safeLink(link: string): string {
  const v = link.trim();
  if (!v) return "";
  return /^https?:\/\//i.test(v) ? v : `https://${v}`;
}

/** "example.com/datasheet…" — a short label for a link. */
export function linkLabel(link: string): string {
  const v = link.replace(/^https?:\/\//i, "").replace(/^www\./i, "");
  return v.length > 32 ? `${v.slice(0, 31)}…` : v;
}

/** Problems with the lines of a new request, or [] when it can be sent. Blank rows are ignored. */
export function lineProblems(lines: Line[]): string[] {
  const filled = lines.filter((l) => [l.item, l.part_no, l.size, l.grade, l.link, l.specification ?? ""].some((x) => x.trim())
    || (l.files?.length ?? 0) > 0);
  if (!filled.length) return ["Add at least one item"];
  return filled.flatMap((l, i) => {
    const q = Number(l.qty);
    return [
      ...(l.item.trim() ? [] : [`Line ${i + 1}: add a description`]),
      ...(l.qty.trim() && Number.isFinite(q) && q > 0 ? [] : [`Line ${i + 1}: the quantity must be more than 0`]),
    ];
  });
}

/** "12", "2.5" — quantities without trailing zeros. */
export function qtyText(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2)));
}

/** Lines matching the search text (description, part no, size, grade, project, customer, who asked, PO, vendor). */
export function matches(r: MaterialRequest, search: string): boolean {
  const s = search.trim().toLowerCase();
  if (!s) return true;
  return [r.summary, r.item, r.specification, r.part_no, r.size, r.grade, r.project_title, r.customer, r.requester_name,
    r.po_no, r.vendor, r.notes]
    .some((x) => x.toLowerCase().includes(s));
}

/** Open lines counted for the header: to procure, ordered, late, urgent. */
export function counts(rows: MaterialRequest[]) {
  const open = rows.filter((r) => r.status === "to_procure" || r.status === "ordered");
  return {
    to_procure: open.filter((r) => r.status === "to_procure").length,
    ordered: open.filter((r) => r.status === "ordered").length,
    late: open.filter((r) => r.late).length,
    urgent: open.filter((r) => r.urgent).length,
  };
}

/** Rows grouped by request (lines saved together), keeping the order the server gave. */
export function groupRequests(rows: MaterialRequest[]): MaterialRequest[][] {
  const groups = new Map<string, MaterialRequest[]>();
  for (const r of rows) {
    const g = groups.get(r.batch_id);
    if (g) g.push(r);
    else groups.set(r.batch_id, [r]);
  }
  return [...groups.values()];
}

export async function openDatasheet(requestId: string, file: MrFile): Promise<void> {
  const tab = window.open("", "_blank");
  const res = await apiFetch(`/api/v1/material-requests/${requestId}/files/${file.id}?inline=true`);
  const url = URL.createObjectURL(await res.blob());
  if (tab) tab.location.href = url;
  else window.location.href = url;
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
