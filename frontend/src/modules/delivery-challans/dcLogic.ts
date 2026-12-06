/** Delivery challans: outward (goods we send) and inward (goods we receive). */
export type Direction = "outward" | "inward";
export type DcType = "returnable" | "non_returnable";
export type PartyType = "customer" | "vendor" | "other";
export type ReturnStatus = "" | "pending" | "overdue" | "returned";

export interface DcItem { id: string; sl_no: number; description: string; part_no: string; qty: number; unit: string; remarks: string; stock_item_id?: string | null }
export interface DcFile { id: string; idx: number; name: string; size: number; content_type: string; caption: string; created_at: string }

export interface DeliveryChallan {
  id: string;
  direction: Direction;
  dc_no: string;
  dc_date: string;
  dc_type: DcType;
  party_type: PartyType;
  customer_id: string | null;
  vendor_id: string | null;
  party_name: string;
  party_address: string;
  kind_attn: string;
  party_phone: string;
  party_gstin: string;
  po_no: string;
  party_dc_no: string;
  party_dc_date: string | null;
  reference: string;
  vehicle_no: string;
  expected_return_date: string | null;
  returned_on: string | null;
  remarks: string;
  notes: string;
  items: DcItem[];
  files: DcFile[];
  total_qty: number;
  return_status: ReturnStatus;
  created_by: string | null;
}

export interface DcDefaults { header_lines: string[]; vat_line: string; outward_remarks: string; inward_remarks: string }

export const DIRECTION_LABELS: Record<Direction, string> = { outward: "Outward", inward: "Inward" };
export const TYPE_LABELS: Record<DcType, string> = { returnable: "Returnable", non_returnable: "Non-returnable" };
export const RETURN_LABELS: Record<Exclude<ReturnStatus, "">, string> = { pending: "To be returned", overdue: "Return overdue", returned: "Returned" };
export const RETURN_STYLES: Record<Exclude<ReturnStatus, "">, string> = {
  pending: "bg-draft-soft text-draft", overdue: "bg-danger-soft text-danger", returned: "bg-sent-soft text-sent",
};

/** stock_item_id: on an outward challan, the stock item the line takes out of stock ("" = none). */
export interface EditLine { key: string; description: string; part_no: string; qty: string; unit: string; remarks: string; stock_item_id: string }
let next = 0;
export const newLine = (p: Partial<EditLine> = {}): EditLine => ({ key: `l${next++}`, description: "", part_no: "", qty: "", unit: "Nos", remarks: "", stock_item_id: "", ...p });

const blank = (l: EditLine) => ![l.description, l.part_no, l.qty, l.remarks].some((v) => v.trim());

export function linesForApi(lines: EditLine[]) {
  return lines.filter((l) => !blank(l)).map((l) => ({
    description: l.description.trim(), part_no: l.part_no.trim(), qty: Number(l.qty), unit: l.unit.trim() || "Nos", remarks: l.remarks.trim(),
    stock_item_id: l.stock_item_id || null,
  }));
}

export function lineProblems(lines: EditLine[]): string[] {
  const kept = lines.filter((l) => !blank(l));
  if (!kept.length) return ["Add at least one item"];
  const out: string[] = [];
  kept.forEach((l, i) => {
    if (!l.description.trim()) out.push(`Item ${i + 1}: add a description`);
    const q = Number(l.qty);
    if (!l.qty.trim() || Number.isNaN(q) || q <= 0) out.push(`Item ${i + 1}: qty must be more than 0`);
  });
  return out;
}

export const totalQty = (lines: EditLine[]) =>
  linesForApi(lines).reduce((t, l) => t + Math.round((Number.isNaN(l.qty) ? 0 : l.qty) * 100), 0) / 100;
