/** Purchase order types and the on-screen totals (same maths as backend/app/services/purchase_orders.py). */

export interface Vendor {
  id: string;
  name: string;
  address: string;
  gstin: string;
  state: string;
  contact_person: string;
  phone: string;
  email: string;
  payment_terms: string;
  bank_details: string;
  notes: string;
  specialisation: string;
  location: string;
}

export type VendorIn = Omit<Vendor, "id">;

export const emptyVendor: VendorIn = {
  name: "", address: "", gstin: "", state: "", contact_person: "", phone: "", email: "", payment_terms: "",
  bank_details: "", notes: "", specialisation: "", location: "",
};

/** Credit terms offered in the Vendor list; a vendor's other wording (e.g. "Immediate with Invoice") is kept. */
export const CREDIT_TERMS = ["Advance", "30 days", "45 days", "60 days", "90 days"];

/** Vendors whose name, specialisation, location, address or GSTIN contains every word typed. */
export function filterVendors<T extends VendorIn>(list: T[], search: string): T[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return list;
  return list.filter((v) => {
    const hay = [v.name, v.specialisation, v.location, v.address, v.gstin, v.payment_terms].join(" ").toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

export type VendorColumn = "name" | "address" | "specialisation" | "gstin" | "location" | "payment_terms";
export type VendorFilters = Partial<Record<VendorColumn, string>>;

/**
 * Per-column filters: text columns match when they contain what was typed (case ignored); credit terms match
 * exactly, with "(none)" for vendors without terms and "(other)" for wording outside CREDIT_TERMS.
 */
export function filterVendorColumns<T extends VendorIn>(list: T[], filters: VendorFilters): T[] {
  const active = (Object.entries(filters) as [VendorColumn, string][]).filter(([, v]) => v.trim());
  if (!active.length) return list;
  return list.filter((v) => active.every(([col, want]) => {
    const have = (v[col] ?? "").trim();
    if (col === "payment_terms") {
      if (want === "(none)") return !have;
      if (want === "(other)") return !!have && !CREDIT_TERMS.includes(have);
      return have === want;
    }
    return have.toLowerCase().includes(want.trim().toLowerCase());
  }));
}

export type PoStatus = "draft" | "approved" | "sent" | "cancelled";
export type PoDisplayStatus = PoStatus | "partly_received" | "received";

export interface PoItem {
  id: string;
  sl_no: number;
  description: string;
  part_no: string;
  hsn: string;
  unit: string;
  qty: number;
  unit_price: number;
  total: number;
  received_qty: number;
  stock_item_id?: string | null;
}

export interface PoReceipt {
  id: string;
  item_id: string;
  item: string;
  qty: number;
  received_on: string;
  note: string;
  grn_id?: string | null;
}

export interface PoFile { id: string; name: string; size: number; content_type: string; created_at: string }

/** One delivery received against a PO: what came per line, the vendor's DC no and the uploaded DC / photos. */
export interface PoGrn {
  id: string;
  received_on: string;
  dc_no: string;
  dc_date: string | null;
  note: string;
  lines: PoReceipt[];
  files: PoFile[];
}

export interface PoPayment {
  id: string;
  paid_on: string;
  amount: number;
  mode: string;
  reference: string;
  note: string;
}

export interface PurchaseOrder {
  id: string;
  po_no: string;
  po_date: string;
  vendor_id: string;
  vendors: Vendor | null;
  quote_id: string | null;
  quotes: { id: string; ref_no: string } | null;
  customer_id: string | null;
  customers: { id: string; company_name: string } | null;
  project_name: string;
  customer_po_id: string | null;
  customer_po_no: string;
  location: string;
  files: PoFile[];
  customer_pos: { id: string; po_no: string; project_name: string } | null;
  reference: string;
  delivery_address: string;
  delivery_date: string | null;
  gst_percent: number;
  tax_split: TaxSplit;
  tax_lines: { label: string; percent: number; amount: number }[];
  payment_terms: string;
  subtotal: number;
  gst_amount: number;
  grand_total: number;
  amount_in_words: string;
  terms: string[];
  notes: string;
  status: PoStatus;
  display_status: PoDisplayStatus;
  receipt_status: "none" | "partial" | "full";
  payment_status: "unpaid" | "partial" | "paid";
  paid_total: number;
  balance: number;
  approved_at: string | null;
  sent_at: string | null;
  created_at: string;
  items: PoItem[];
  receipts: PoReceipt[];
  grns: PoGrn[];
  payments: PoPayment[];
}

export type TaxSplit = "cgst_sgst" | "igst";

export interface PoDefaults {
  gst_percent: number;
  billing_address?: string;
  billing_contact?: string;
  tin_line?: string;
  location?: string;
  delivery_address: string;
  terms: string[];
}

export const STATUS_LABELS: Record<PoDisplayStatus, string> = {
  draft: "Draft", approved: "Approved", sent: "Sent", partly_received: "Partly received",
  received: "Received", cancelled: "Cancelled",
};

export const STATUS_STYLES: Record<PoDisplayStatus, string> = {
  draft: "bg-draft-soft text-draft",
  approved: "bg-fixture-soft text-navy",
  sent: "bg-fixture-soft text-navy",
  partly_received: "bg-sent-soft text-sent",
  received: "bg-sent-soft text-sent",
  cancelled: "bg-danger-soft text-danger",
};

/** Editable PO line; numbers are strings while typing. */
export interface EditItem {
  key: string;
  description: string;
  part_no: string;
  hsn: string;
  unit: string;
  qty: string;
  unit_price: string;
}

let nextKey = 0;
export const newItem = (partial: Partial<EditItem> = {}): EditItem => ({
  key: `i${nextKey++}`, description: "", part_no: "", hsn: "", unit: "Nos", qty: "", unit_price: "", ...partial,
});

export const num = (s: string): number | null => (s.trim() === "" || Number.isNaN(Number(s)) ? null : Number(s));

const blank = (it: EditItem) => ![it.description, it.part_no, it.hsn, it.qty, it.unit_price].some((v) => v.trim());

export function itemsForApi(items: EditItem[]) {
  return items.filter((it) => !blank(it)).map((it) => ({
    description: it.description.trim(), part_no: it.part_no.trim(), hsn: it.hsn.trim(), unit: it.unit.trim() || "Nos",
    qty: num(it.qty) ?? 0, unit_price: num(it.unit_price) ?? 0,
  }));
}

/** Problems to fix before saving, in the order the lines appear. */
export function itemProblems(items: EditItem[]): string[] {
  const kept = items.filter((it) => !blank(it));
  if (!kept.length) return ["Add at least one line"];
  const out: string[] = [];
  kept.forEach((it, i) => {
    const q = num(it.qty);
    const p = num(it.unit_price);
    if (!it.description.trim()) out.push(`Line ${i + 1}: add a description`);
    if (q === null || q <= 0) out.push(`Line ${i + 1}: qty must be more than 0`);
    if (p === null || p < 0) out.push(`Line ${i + 1}: enter a rate`);
  });
  return out;
}

// Paise as BigInt, half-up, with qty and rate first rounded to 2 decimals (as printed), like the server.
// toPrecision(12) undoes float noise first: 78.335 × 100 is 7833.4999… in binary, but 7833.5 in decimal.
const paise = (v: number) => BigInt(Math.round(Number((v * 100).toPrecision(12))));
const halfUp = (n: bigint, d: bigint) => (n >= 0n ? (2n * n + d) / (2n * d) : -((2n * -n + d) / (2n * d)));

export function lineTotal(it: EditItem): number | null {
  const q = num(it.qty);
  const p = num(it.unit_price);
  if (q === null || p === null) return null;
  return Number(halfUp(paise(q) * paise(p), 100n)) / 100;
}

/** CGST and SGST are each rounded to paise and then added, as on the printed PO; IGST is one amount. */
export function poTotals(items: EditItem[], gstPercent: string, split: TaxSplit = "cgst_sgst") {
  const sub = items.reduce((t, it) => t + paise(lineTotal(it) ?? 0), 0n);
  const rate = paise(num(gstPercent) ?? 0);
  const half = halfUp(sub * rate, 20_000n);
  const gst = split === "igst" ? halfUp(sub * rate, 10_000n) : half * 2n;
  const lines = split === "igst"
    ? [{ label: "IGST", amount: Number(gst) / 100 }]
    : [{ label: "CGST", amount: Number(half) / 100 }, { label: "SGST", amount: Number(half) / 100 }];
  return { subtotal: Number(sub) / 100, gst: Number(gst) / 100, grand: Number(sub + gst) / 100, lines };
}

/**
 * CGST + SGST for a vendor in our state (Karnataka), IGST for one in another state.
 * Decided by the first two GSTIN digits (state code); without a GSTIN, by the state name.
 */
export function suggestTaxSplit(vendorGstin: string, ourGstin: string, vendorState = "", ourState = "Karnataka"): TaxSplit {
  const a = vendorGstin.trim().slice(0, 2);
  const b = ourGstin.trim().slice(0, 2) || "29";
  if (/^\d\d$/.test(a)) return a === b ? "cgst_sgst" : "igst";
  const st = vendorState.trim().toLowerCase();
  return st && st !== ourState.toLowerCase() ? "igst" : "cgst_sgst";
}

export const fromPoItems = (items: PoItem[]): EditItem[] => items.map((it) => newItem({
  description: it.description, part_no: it.part_no, hsn: it.hsn, unit: it.unit,
  qty: String(it.qty), unit_price: String(it.unit_price),
}));

/** An old PO read from a file (POST /purchase-orders/import/read). */
export interface PoImportDraft {
  po_no: string;
  po_date: string | null;
  vendor: { name: string; address: string; gstin: string; state: string };
  items: { description: string; part_no: string; hsn: string; unit: string; qty: number | null; unit_price: number | null }[];
  notes: string;
  gst_percent: number;
  tax_split: TaxSplit;
  payment_terms: string;
  printed_grand_total: number | null;
  warnings: string[];
}

export interface PoImportResult {
  filename: string;
  draft: PoImportDraft | null;
  error: string | null;
  already_imported: boolean;
  vendor_id: string | null;
}

export type PoImportStatus = "ready" | "check" | "duplicate" | "error" | "saved";

/** Ready when nothing was flagged and a vendor is known or was read; otherwise someone should look first. */
export function poImportStatus(r: PoImportResult): PoImportStatus {
  if (!r.draft) return "error";
  if (r.already_imported) return "duplicate";
  if (r.draft.warnings.length || (!r.vendor_id && !r.draft.vendor.name.trim())) return "check";
  return "ready";
}

export const draftItems = (d: PoImportDraft): EditItem[] => d.items.map((it) => newItem({
  description: it.description, part_no: it.part_no, hsn: it.hsn, unit: it.unit || "Nos",
  qty: it.qty == null ? "" : String(it.qty), unit_price: it.unit_price == null ? "" : String(it.unit_price),
}));
