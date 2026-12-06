export type MrStatus = "to_procure" | "ordered" | "received" | "cancelled";

export const MR_LABELS: Record<MrStatus, string> = {
  to_procure: "To procure", ordered: "Ordered", received: "Received", cancelled: "Cancelled",
};
export const MR_STYLES: Record<MrStatus, string> = {
  to_procure: "bg-draft-soft text-draft", ordered: "bg-fixture-soft text-navy",
  received: "bg-sent-soft text-sent", cancelled: "bg-danger-soft text-danger",
};

export interface MaterialRequest {
  id: string; requested_by: string; requester_name: string; person_id: string | null;
  project_id: string | null; project_title: string; customer: string;
  item: string; specification: string; qty: number; unit: string; needed_by: string | null; urgent: boolean; notes: string;
  status: MrStatus; status_note: string; status_on: string | null; handled_by_name: string;
  po_id: string | null; po_no: string; vendor: string; late: boolean; created_at: string;
}

export interface MrMe {
  can_procure: boolean; can_issue: boolean; today: string;
  projects: { id: string; title: string; customer: string }[];
  pos: { id: string; po_no: string; vendor: string }[];
}

export interface Line { key: string; item: string; specification: string; qty: string; unit: string }

/** Problems with the lines of a new request, or [] when it can be sent. Blank rows are ignored. */
export function lineProblems(lines: Line[]): string[] {
  const filled = lines.filter((l) => l.item.trim() || l.specification.trim());
  if (!filled.length) return ["Add at least one item"];
  return filled.flatMap((l, i) => {
    const q = Number(l.qty);
    return [
      ...(l.item.trim() ? [] : [`Line ${i + 1}: say what is needed`]),
      ...(l.qty.trim() && Number.isFinite(q) && q > 0 ? [] : [`Line ${i + 1}: the quantity must be more than 0`]),
    ];
  });
}

/** "12", "2.5" — quantities without trailing zeros. */
export function qtyText(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2)));
}

/** Lines matching the search text (item, spec, project, customer, who asked, PO, vendor). */
export function matches(r: MaterialRequest, search: string): boolean {
  const s = search.trim().toLowerCase();
  if (!s) return true;
  return [r.item, r.specification, r.project_title, r.customer, r.requester_name, r.po_no, r.vendor, r.notes]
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
