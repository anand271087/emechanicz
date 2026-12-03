import type { Currency } from "../../lib/types";

/** Cost sheet as the API sends and receives it (backend/app/schemas/pricing.py). */
export interface PricingHeader {
  project_name: string;
  fixture_type: string;
  module_no: string;
  prepared_by: string;
  checked_by: string;
  issued_by: string;
  contact: string;
  project_owner: string;
  qty: number;
}

export interface PricingRowApi {
  kind: "section" | "part";
  particulars: string;
  material: string;
  part_no: string;
  vendor: string;
  qty: number | null;
  unit_price: number | null;
  received: string;
  comments: string;
}

export interface PricingSheetApi {
  header: PricingHeader;
  rows: PricingRowApi[];
  extras: { label: string; amount: number | null }[];
  margin_percent: number;
  usd_rate: number | null;
  target_sl_no: number | null;
}

export interface PricingSummary {
  material_total: number;
  extras_total: number;
  cost_per_unit: number;
  margin_amount: number;
  selling_price: number;
  total_for_qty: number;
  currency: Currency;
  selling_price_in_currency: number | null;
}

export interface PricingResponse {
  sheet: PricingSheetApi;
  summary: PricingSummary;
  saved: boolean;
  updated_at: string | null;
  quote_subtotal?: number;
}

export interface PricingTemplate {
  id: string;
  name: string;
  updated_at: string | null;
  parts: number;
  material_total: number;
  fixture_type: string;
  sheet?: PricingSheetApi;
}

/** Editable sheet: numbers are strings while typing; rows carry a stable key. */
export interface EditRow extends Omit<PricingRowApi, "qty" | "unit_price"> {
  key: string;
  qty: string;
  unit_price: string;
}

export interface EditExtra {
  key: string;
  label: string;
  amount: string;
}

export interface EditSheet {
  header: Omit<PricingHeader, "qty"> & { qty: string };
  rows: EditRow[];
  extras: EditExtra[];
  margin_percent: string;
  usd_rate: string;
  target_sl_no: number | null;
}

let nextKey = 0;
const key = () => `p${nextKey++}`;
const str = (n: number | null | undefined) => (n === null || n === undefined ? "" : String(n));

export const num = (s: string): number | null => (s.trim() === "" || Number.isNaN(Number(s)) ? null : Number(s));

export const newRow = (kind: EditRow["kind"] = "part", partial: Partial<EditRow> = {}): EditRow => ({
  key: key(), kind, particulars: "", material: "", part_no: "", vendor: "", qty: "", unit_price: "",
  received: "", comments: "", ...partial,
});

export const newExtra = (label = ""): EditExtra => ({ key: key(), label, amount: "" });

export function fromApi(s: PricingSheetApi): EditSheet {
  return {
    header: { ...s.header, qty: str(s.header.qty) },
    rows: s.rows.map((r) => newRow(r.kind, { ...r, qty: str(r.qty), unit_price: str(r.unit_price) })),
    extras: s.extras.map((e) => ({ ...newExtra(e.label), amount: str(e.amount) })),
    margin_percent: str(s.margin_percent),
    usd_rate: str(s.usd_rate),
    target_sl_no: s.target_sl_no,
  };
}

export function toApi(s: EditSheet): PricingSheetApi {
  return {
    header: { ...s.header, qty: num(s.header.qty) ?? 1 },
    rows: s.rows.map(({ key: _k, ...r }) => ({ ...r, qty: num(r.qty), unit_price: num(r.unit_price) })),
    extras: s.extras.map((e) => ({ label: e.label, amount: num(e.amount) })),
    margin_percent: num(s.margin_percent) ?? 0,
    usd_rate: num(s.usd_rate),
    target_sl_no: s.target_sl_no,
  };
}

/** Problems that would make the server refuse the sheet (it only accepts zero or more). */
export function problems(s: EditSheet): string[] {
  const out: string[] = [];
  const bad = (v: string) => v.trim() !== "" && (num(v) === null || (num(v) as number) < 0);
  s.rows.forEach((r, i) => {
    if (r.kind === "part" && (bad(r.qty) || bad(r.unit_price))) out.push(`Row ${i + 1}: qty and unit price must be numbers`);
  });
  s.extras.forEach((e) => { if (bad(e.amount)) out.push(`"${e.label || "Extra"}": amount must be a number`); });
  if (bad(s.header.qty)) out.push("QTY must be a number");
  if (bad(s.margin_percent) || (num(s.margin_percent) ?? 0) > 1000) out.push("Margin % must be between 0 and 1000");
  if (s.usd_rate.trim() && !((num(s.usd_rate) ?? 0) > 0)) out.push("Dollar rate must be more than 0");
  return out;
}

// Money in whole paise using BigInt, rounded half-up like the server's Decimal maths
// (plain floats turn 3 × 78.335 into 235.00499… and round the wrong way).
const SCALE = 10_000n; // inputs carry up to 4 decimal places

function scaled(v: number): bigint {
  return BigInt(Math.round(v * Number(SCALE)));
}

function halfUp(n: bigint, d: bigint): bigint {
  return n >= 0n ? (2n * n + d) / (2n * d) : -((2n * -n + d) / (2n * d));
}

/** qty × unit price in paise, or null when either is missing. */
export function rowPaise(r: Pick<EditRow, "kind" | "qty" | "unit_price">): bigint | null {
  const q = num(r.qty);
  const p = num(r.unit_price);
  if (r.kind !== "part" || q === null || p === null) return null;
  return halfUp(scaled(q) * scaled(p), (SCALE * SCALE) / 100n);
}

const rupees = (paise: bigint) => Number(paise) / 100;

export function rowTotal(r: EditRow): number | null {
  const p = rowPaise(r);
  return p === null ? null : rupees(p);
}

/** Same figures as the server's summary() in backend/app/services/pricing.py. */
export function summarize(s: EditSheet, currency: Currency): PricingSummary {
  const material = s.rows.reduce((t, r) => t + (rowPaise(r) ?? 0n), 0n);
  const extras = s.extras.reduce((t, e) => t + halfUp(scaled(num(e.amount) ?? 0), SCALE / 100n), 0n);
  const cost = material + extras;
  const margin = halfUp(cost * scaled(num(s.margin_percent) ?? 0), 100n * SCALE);
  const selling = cost + margin;
  const qty = num(s.header.qty) ?? 1;
  const rate = num(s.usd_rate);
  let inCurrency: number | null = rupees(selling);
  if (currency === "USD") inCurrency = rate && rate > 0 ? Math.round(Number(selling) / rate) / 100 : null;
  return {
    material_total: rupees(material), extras_total: rupees(extras), cost_per_unit: rupees(cost),
    margin_amount: rupees(margin), selling_price: rupees(selling),
    total_for_qty: rupees(halfUp(selling * scaled(qty), SCALE)), currency, selling_price_in_currency: inCurrency,
  };
}

/** Parts total under each section heading, for the subtotal shown on the heading row. */
export function sectionTotals(rows: EditRow[]): Map<string, number> {
  const totals = new Map<string, number>();
  let current: string | null = null;
  let sum = 0n;
  const close = () => { if (current) totals.set(current, rupees(sum)); };
  for (const r of rows) {
    if (r.kind === "section") {
      close();
      current = r.key;
      sum = 0n;
    } else {
      sum += rowPaise(r) ?? 0n;
    }
  }
  close();
  return totals;
}
