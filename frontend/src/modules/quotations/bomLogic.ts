import type { BomRowIn, Currency } from "../../lib/types";

/** Editable BOM row; numbers are strings while typing. */
export interface BomEditRow {
  key: string;
  etsPartNo: string;
  description: string;
  materialPartNo: string;
  qty: string;
  unitPrice: string;
  category: string;
}

let nextKey = 0;
export const newBomRow = (partial: Partial<BomEditRow> = {}): BomEditRow => ({
  key: `b${nextKey++}`, etsPartNo: "", description: "", materialPartNo: "", qty: "", unitPrice: "", category: "",
  ...partial,
});

const num = (s: string) => (s.trim() === "" || Number.isNaN(Number(s)) ? null : Number(s));
const blank = (r: BomEditRow) =>
  ![r.etsPartNo, r.description, r.materialPartNo, r.qty, r.unitPrice, r.category].some((v) => v.trim());

export function toApiBom(rows: BomEditRow[]): BomRowIn[] {
  return rows.filter((r) => !blank(r)).map((r, i) => ({
    sl_no: i + 1, ets_part_no: r.etsPartNo.trim(), description: r.description.trim(),
    material_part_no: r.materialPartNo.trim(), qty: num(r.qty), unit_price: num(r.unitPrice), category: r.category.trim(),
  }));
}

export const fromApiBom = (rows: (BomRowIn & { total?: number | null })[]): BomEditRow[] =>
  [...rows].sort((a, b) => a.sl_no - b.sl_no).map((r) => newBomRow({
    etsPartNo: r.ets_part_no ?? "", description: r.description ?? "", materialPartNo: r.material_part_no ?? "",
    qty: r.qty === null ? "" : String(r.qty), unitPrice: r.unit_price === null ? "" : String(r.unit_price),
    category: r.category ?? "",
  }));

/** qty × unit price in whole paise, rounded half-up like the server. */
export function bomRowTotal(r: BomEditRow): number | null {
  const q = num(r.qty);
  const p = num(r.unitPrice);
  if (q === null || p === null) return null;
  return Math.round((Math.round(q * 100) * Math.round(p * 100)) / 100) / 100;
}

export const bomTotal = (rows: BomEditRow[]) =>
  rows.reduce((sum, r) => sum + Math.round((bomRowTotal(r) ?? 0) * 100), 0) / 100;

/** Quote total minus BOM cost, for rupee quotes only (BOM prices are always INR). */
export function margin(quoteTotal: number, bom: number, currency: Currency): { amount: number; percent: number } | null {
  if (currency !== "INR" || bom <= 0) return null;
  const amount = Math.round((quoteTotal - bom) * 100) / 100;
  return { amount, percent: quoteTotal ? Math.round((amount / quoteTotal) * 1000) / 10 : 0 };
}
