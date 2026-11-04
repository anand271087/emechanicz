import { useRef, useState, type ChangeEvent } from "react";
import { Button, ErrorNote, Input } from "../../components/ui";
import { uploadFile } from "../../lib/api";
import { formatINR, formatMoney } from "../../lib/inr";
import type { BomRowIn, Currency } from "../../lib/types";
import { bomRowTotal, bomTotal, fromApiBom, margin, newBomRow, type BomEditRow } from "./bomLogic";
import { CATEGORY_LIST_ID } from "./ItemsEditor";
import PartInput from "./PartInput";

interface Props {
  rows: BomEditRow[];
  onChange: (rows: BomEditRow[]) => void;
  showBom: boolean;
  onShowBomChange: (show: boolean) => void;
  quoteTotal: number;
  currency: Currency;
}

/** Caption shown above a field on phones; desktop has column headings instead. */
function Cell({ caption, className = "", children }: { caption: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={className}>
      <span className="mb-0.5 block text-xs text-muted lg:hidden">{caption}</span>
      {children}
    </div>
  );
}

/** Optional Bill of Materials: prices always in INR; the margin is for the team and never printed. */
export default function BomEditor({ rows, onChange, showBom, onShowBomChange, quoteTotal, currency }: Props) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const update = (i: number, patch: Partial<BomEditRow>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const total = bomTotal(rows);
  const m = margin(quoteTotal, total, currency);

  async function upload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploading(true);
    setError("");
    try {
      const read = await uploadFile<BomRowIn[]>("/api/v1/bom/read", file);
      const kept = rows.filter((r) => [r.etsPartNo, r.description, r.qty, r.unitPrice].some((v) => v.trim()));
      onChange([...kept, ...fromApiBom(read)]);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="hidden grid-cols-[2rem_9rem_1fr_9rem_8rem_4.5rem_7rem_7rem_2.5rem] gap-2 px-1 text-sm font-semibold text-navy lg:grid">
        <span className="text-center">Sl</span><span>ETS part no</span><span>Description</span><span>Material part no</span>
        <span>Category</span><span className="text-center">Qty</span><span className="text-right">Unit price (₹)</span>
        <span className="text-right">Total (₹)</span><span />
      </div>
      {rows.length === 0 && <p className="text-sm text-muted">No BOM yet. It's optional: add rows or upload an Excel sheet.</p>}
      <ol className="space-y-3 lg:space-y-2">
        {rows.map((r, i) => {
          const t = bomRowTotal(r);
          return (
            <li key={r.key} className="grid grid-cols-2 gap-2 rounded-md border border-line p-2 lg:grid-cols-[2rem_9rem_1fr_9rem_8rem_4.5rem_7rem_7rem_2.5rem]
              lg:items-center lg:border-0 lg:p-0">
              <span className="col-span-2 font-semibold text-navy lg:col-span-1 lg:text-center">{i + 1}</span>
              <Cell caption="ETS part no"><PartInput label={`BOM row ${i + 1} ETS part no`} value={r.etsPartNo}
                onChange={(etsPartNo) => update(i, { etsPartNo })}
                onPick={(p) => update(i, {
                  etsPartNo: p.ets_part_no, description: p.description || r.description,
                  materialPartNo: p.material_part_no || r.materialPartNo, category: p.category || r.category,
                  unitPrice: p.unit_price !== null ? String(p.unit_price) : r.unitPrice,
                })} /></Cell>
              <Cell caption="Description" className="col-span-2 lg:col-span-1">
                <Input aria-label={`BOM row ${i + 1} description`} placeholder="Description" value={r.description}
                  onChange={(e) => update(i, { description: e.target.value })} />
              </Cell>
              <Cell caption="Material part no"><Input aria-label={`BOM row ${i + 1} material part no`} placeholder="Material part no"
                value={r.materialPartNo} onChange={(e) => update(i, { materialPartNo: e.target.value })} /></Cell>
              <Cell caption="Category"><Input aria-label={`BOM row ${i + 1} category`} placeholder="Category" list={CATEGORY_LIST_ID}
                value={r.category} onChange={(e) => update(i, { category: e.target.value })} /></Cell>
              <Cell caption="Qty"><Input aria-label={`BOM row ${i + 1} qty`} placeholder="Qty" inputMode="decimal" value={r.qty}
                onChange={(e) => update(i, { qty: e.target.value })} className="text-center" /></Cell>
              <Cell caption="Unit price (₹)"><Input aria-label={`BOM row ${i + 1} unit price`} placeholder="Unit price" inputMode="decimal"
                value={r.unitPrice} onChange={(e) => update(i, { unitPrice: e.target.value })} className="text-right" /></Cell>
              <Cell caption="Total (₹)"><p className="py-2 text-right font-semibold">{t === null ? "—" : formatINR(t)}</p></Cell>
              <button type="button" aria-label={`Remove BOM row ${i + 1}`} title="Remove row"
                onClick={() => onChange(rows.filter((_, j) => j !== i))}
                className="grid size-9 place-items-center justify-self-end rounded-md border border-line text-danger hover:bg-danger-soft">✕</button>
            </li>
          );
        })}
      </ol>

      <div className="flex flex-wrap items-start justify-between gap-3 border-t border-line pt-3">
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" onClick={() => onChange([...rows, newBomRow()])}>Add BOM row</Button>
          <Button type="button" variant="secondary" busy={uploading} onClick={() => fileInput.current?.click()}>Upload Excel</Button>
          <a href="/bom-template.xlsx" download="bom-template.xlsx"
            className="inline-flex min-h-10 items-center rounded-md px-3 text-[15px] font-semibold text-navy hover:bg-fixture-soft">
            Download template
          </a>
          <input ref={fileInput} type="file" accept=".xlsx,.xls" className="hidden" onChange={upload} aria-label="BOM Excel file" />
        </div>
        <div className="text-right">
          <p className="text-sm text-muted">BOM total (INR)</p>
          <p className="text-xl font-bold text-navy">{formatMoney(total, "INR")}</p>
          {m && (
            <p className={`text-sm font-medium ${m.amount < 0 ? "text-danger" : "text-sent"}`}>
              Margin {formatMoney(m.amount, "INR")} ({m.percent}%). For your team only, never printed.
            </p>
          )}
          {currency === "USD" && total > 0 && <p className="text-sm text-muted">Margin isn't worked out for USD quotations.</p>}
        </div>
      </div>
      {error && <ErrorNote message={error} />}
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={showBom} onChange={(e) => onShowBomChange(e.target.checked)} className="size-4 accent-navy" />
        Include the BOM in the quotation document (printed as an annexure page, with prices)
      </label>
    </div>
  );
}
