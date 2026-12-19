import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { Button, ErrorNote, Field, Input, Modal, PageHeader, Panel, RefBlock, Select, Spinner, useToast } from "../../components/ui";
import { api, ApiError, del, downloadFile, post, put, uploadFile } from "../../lib/api";
import { formatINR, formatMoney } from "../../lib/inr";
import type { Quote } from "../../lib/types";
import PriceCheck from "./PriceCheck";
import {
  fromApi, newExtra, newRow, problems, rowTotal, sectionTotals, summarize, toApi,
  type EditRow, type EditSheet, type PricingResponse, type PricingSheetApi, type PricingTemplate,
} from "./pricingLogic";

const HEADER_FIELDS: [keyof EditSheet["header"], string][] = [
  ["project_name", "Project name"], ["fixture_type", "Fixture type"], ["module_no", "Module no"],
  ["prepared_by", "Prepared by"], ["checked_by", "Checked by"], ["issued_by", "Issued by"],
  ["contact", "Contact"], ["project_owner", "Project owner"], ["qty", "QTY (fixtures)"],
];

const cell = "w-full rounded border border-transparent bg-transparent px-1.5 py-1 text-[14px] hover:border-line focus:border-navy focus:bg-white focus:outline-none";

/** Internal cost sheet behind a quotation: parts cost + extras + margin → selling price for one quote line. */
export default function CostSheet() {
  const { id } = useParams();
  const toast = useToast();
  const [quote, setQuote] = useState<Quote | null>(null);
  const [sheet, setSheet] = useState<EditSheet | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"" | "save" | "apply" | "xlsx" | "upload">("");
  const [picking, setPicking] = useState(false);
  const [naming, setNaming] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    Promise.all([api<Quote>(`/api/v1/quotes/${id}`), api<PricingResponse>(`/api/v1/quotes/${id}/pricing`)])
      .then(([q, p]) => { setQuote(q); setSheet(fromApi(p.sheet)); setSavedAt(p.saved ? p.updated_at : null); })
      .catch((e) => setLoadError((e as Error).message));
  }, [id]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  if (loadError) return <ErrorNote message={loadError} />;
  if (!quote || !sheet) return <Spinner />;

  const currency = quote.currency;
  const sum = summarize(sheet, currency);
  const sections = sectionTotals(sheet.rows);
  const issues = problems(sheet);
  const pricedLines = quote.quote_items.filter((i) => i.qty !== null);
  const target = pricedLines.find((i) => i.sl_no === sheet.target_sl_no);
  const partCount = sheet.rows.filter((r) => r.kind === "part").length;

  const change = (next: EditSheet) => { setSheet(next); setDirty(true); };
  const setRow = (i: number, patch: Partial<EditRow>) =>
    change({ ...sheet, rows: sheet.rows.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  const insertAfter = (i: number, kind: EditRow["kind"]) =>
    change({ ...sheet, rows: [...sheet.rows.slice(0, i + 1), newRow(kind), ...sheet.rows.slice(i + 1)] });
  const move = (i: number, by: -1 | 1) => {
    const j = i + by;
    if (j < 0 || j >= sheet.rows.length) return;
    const rows = [...sheet.rows];
    [rows[i], rows[j]] = [rows[j], rows[i]];
    change({ ...sheet, rows });
  };

  async function save(applyPrice: boolean) {
    if (!sheet || !quote) return;
    setBusy(applyPrice ? "apply" : "save");
    setError("");
    try {
      const res = await put<PricingResponse>(`/api/v1/quotes/${quote.id}/pricing`, { ...toApi(sheet), apply_price: applyPrice });
      setSheet(fromApi(res.sheet));
      setSavedAt(res.updated_at);
      setDirty(false);
      if (applyPrice) {
        setQuote(await api<Quote>(`/api/v1/quotes/${quote.id}`));
        toast(`Saved. Line ${sheet.target_sl_no} now ${formatMoney(res.summary.selling_price_in_currency, currency)} each`);
      } else {
        toast("Cost sheet saved");
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function downloadXlsx() {
    if (dirty && !window.confirm("The download uses the last saved version. Save your changes first?\n\nOK = save and download")) return;
    setBusy("xlsx");
    setError("");
    try {
      if (dirty) await save(false);
      await downloadFile(`/api/v1/quotes/${quote!.id}/pricing/xlsx`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  function replaceWith(s: PricingSheetApi, what: string) {
    if (!sheet) return;
    if (partCount > 0 && !window.confirm(`Replace the ${partCount} parts on this sheet with ${what}?`)) return false;
    const next = fromApi(s);
    change({ ...next, target_sl_no: sheet.target_sl_no, usd_rate: next.usd_rate || sheet.usd_rate });
    return true;
  }

  async function upload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy("upload");
    setError("");
    try {
      const read = await uploadFile<{ sheet: PricingSheetApi }>("/api/v1/pricing/read", file);
      const parts = read.sheet.rows.filter((r) => r.kind === "part").length;
      if (replaceWith(read.sheet, `the ${parts} parts in ${file.name}`)) toast(`Read ${parts} parts from ${file.name}. Check them, then save.`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  }

  return (
    <div>
      <PageHeader title="Cost sheet" actions={<>
        <Button variant="secondary" onClick={() => setPicking(true)}>Load template</Button>
        <Button variant="secondary" onClick={() => setNaming(true)} disabled={!partCount}>Save as template</Button>
        <Button variant="secondary" busy={busy === "upload"} onClick={() => fileInput.current?.click()}>Upload Excel</Button>
        <Button variant="secondary" busy={busy === "xlsx"} onClick={downloadXlsx} disabled={!savedAt && !dirty}>Download Excel</Button>
        <Button busy={busy === "save"} disabled={issues.length > 0} onClick={() => save(false)}>Save</Button>
        <input ref={fileInput} type="file" accept=".xlsx,.xlsm" className="hidden" onChange={upload} aria-label="Cost sheet Excel file" />
      </>}>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <Link to={`/quotes/${quote.id}`} className="font-medium text-navy hover:underline">
            <RefBlock refNo={quote.ref_no} issue={quote.issue_status} size="sm" />
          </Link>
          <span className="text-muted">{quote.customers?.company_name}</span>
          <span className="rounded-full bg-draft-soft px-2 py-0.5 text-xs font-medium text-draft">Internal, never printed</span>
          <span className="text-muted">{dirty ? "Unsaved changes" : savedAt ? `Saved ${new Date(savedAt).toLocaleString("en-IN")}` : "Not saved yet"}</span>
        </div>
      </PageHeader>

      {(error || issues.length > 0) && (
        <div className="mb-4 space-y-2">
          {error && <ErrorNote message={error} />}
          {issues.map((p) => <ErrorNote key={p} message={p} />)}
        </div>
      )}

      <Panel title="Details" className="mb-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {HEADER_FIELDS.map(([k, label]) => (
            <Field key={k} label={label}>
              {(fid) => <Input id={fid} value={sheet.header[k]} inputMode={k === "qty" ? "decimal" : undefined}
                onChange={(e) => change({ ...sheet, header: { ...sheet.header, [k]: e.target.value } })} />}
            </Field>
          ))}
        </div>
      </Panel>

      <Panel title={`Parts (${partCount})`} className="mb-4"
        actions={<span className="text-sm text-muted">Costs are for one fixture, in rupees</span>}>
        <div className="-mx-4 overflow-x-auto px-4">
          <table className="w-full min-w-[1180px] border-collapse text-[14px]">
            <thead>
              <tr className="border-b border-line text-left text-sm text-navy">
                <th className="w-8 py-2 font-semibold">#</th>
                <th className="min-w-64 font-semibold">Particulars</th>
                <th className="w-32 font-semibold">Material</th>
                <th className="w-32 font-semibold">Part no</th>
                <th className="w-36 font-semibold">Vendor</th>
                <th className="w-16 text-center font-semibold">Qty</th>
                <th className="w-24 text-right font-semibold">Unit price</th>
                <th className="w-28 text-right font-semibold">Total</th>
                <th className="w-24 font-semibold">Received</th>
                <th className="w-40 font-semibold">Comments</th>
                <th className="w-28" />
              </tr>
            </thead>
            <tbody>
              {sheet.rows.map((r, i) => {
                const label = `Row ${i + 1}`;
                const tools = (
                  <td className="whitespace-nowrap pl-1 text-right">
                    <RowTool title="Move up" onClick={() => move(i, -1)}>↑</RowTool>
                    <RowTool title="Move down" onClick={() => move(i, 1)}>↓</RowTool>
                    <RowTool title="Add part below" onClick={() => insertAfter(i, "part")}>＋</RowTool>
                    <RowTool title="Remove row" danger onClick={() => change({ ...sheet, rows: sheet.rows.filter((_, j) => j !== i) })}>✕</RowTool>
                  </td>
                );
                if (r.kind === "section") {
                  const main = /^\s*\d/.test(r.particulars);
                  return (
                    <tr key={r.key} className={`border-b border-line ${main ? "bg-fixture-soft" : "bg-[#fff9c2]"}`}>
                      <td className="py-1 text-xs text-muted">{i + 1}</td>
                      <td colSpan={6}>
                        <input aria-label={`${label} section heading`} className={`${cell} font-semibold`} placeholder="Section heading"
                          value={r.particulars} onChange={(e) => setRow(i, { particulars: e.target.value })} />
                      </td>
                      <td className="pr-1.5 text-right font-semibold text-navy">
                        {main ? "" : formatINR(sections.get(r.key) ?? 0)}
                      </td>
                      <td colSpan={2} />
                      {tools}
                    </tr>
                  );
                }
                const t = rowTotal(r);
                const text = (k: "particulars" | "material" | "part_no" | "vendor" | "received" | "comments", extra = "") => (
                  <td><input aria-label={`${label} ${k.replace("_", " ")}`} className={`${cell} ${extra}`} value={r[k]}
                    onChange={(e) => setRow(i, { [k]: e.target.value })} /></td>
                );
                return (
                  <tr key={r.key} className="border-b border-line/60">
                    <td className="py-1 text-xs text-muted">{i + 1}</td>
                    {text("particulars")}
                    {text("material")}
                    {text("part_no")}
                    {text("vendor")}
                    <td><input aria-label={`${label} qty`} inputMode="decimal" className={`${cell} text-center`} value={r.qty}
                      onChange={(e) => setRow(i, { qty: e.target.value })} /></td>
                    <td><input aria-label={`${label} unit price`} inputMode="decimal" className={`${cell} text-right`} value={r.unit_price}
                      onChange={(e) => setRow(i, { unit_price: e.target.value })} /></td>
                    <td className="pr-1.5 text-right tabular-nums">{t === null ? <span className="text-muted">—</span> : formatINR(t)}</td>
                    {text("received")}
                    {text("comments")}
                    {tools}
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <td />
                <td colSpan={6} className="pt-3">
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" variant="secondary" onClick={() => change({ ...sheet, rows: [...sheet.rows, newRow("part")] })}>Add part</Button>
                    <Button type="button" variant="secondary" onClick={() => change({ ...sheet, rows: [...sheet.rows, newRow("section")] })}>Add section</Button>
                  </div>
                </td>
                <td className="pr-1.5 pt-3 text-right">
                  <span className="block text-xs text-muted">Parts total</span>
                  <span className="font-bold text-navy">{formatINR(sum.material_total)}</span>
                </td>
                <td colSpan={3} />
              </tr>
            </tfoot>
          </table>
        </div>
        {sheet.rows.length === 0 && (
          <p className="mt-2 text-sm text-muted">No parts yet. Add them, upload an Excel cost sheet, or load a saved template.</p>
        )}
      </Panel>

      <PriceCheck className="mb-4" />

      <div className="grid gap-4 lg:grid-cols-[1fr_22rem]">
        <Panel title="Extras and margin">
          <ul className="space-y-2">
            {sheet.extras.map((x, i) => (
              <li key={x.key} className="grid grid-cols-[1fr_9rem_2.25rem] gap-2">
                <Input aria-label={`Extra ${i + 1} name`} placeholder="e.g. Labour / assembly" value={x.label}
                  onChange={(e) => change({ ...sheet, extras: sheet.extras.map((y, j) => (j === i ? { ...y, label: e.target.value } : y)) })} />
                <Input aria-label={`Extra ${i + 1} amount`} placeholder="₹ per fixture" inputMode="decimal" className="text-right" value={x.amount}
                  onChange={(e) => change({ ...sheet, extras: sheet.extras.map((y, j) => (j === i ? { ...y, amount: e.target.value } : y)) })} />
                <button type="button" title="Remove" aria-label={`Remove extra ${i + 1}`}
                  onClick={() => change({ ...sheet, extras: sheet.extras.filter((_, j) => j !== i) })}
                  className="grid size-9 place-items-center self-center rounded-md border border-line text-danger hover:bg-danger-soft">✕</button>
              </li>
            ))}
          </ul>
          <Button type="button" variant="secondary" className="mt-2"
            onClick={() => change({ ...sheet, extras: [...sheet.extras, newExtra()] })}>Add cost line</Button>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <Field label="Margin %">
              {(fid) => <Input id={fid} inputMode="decimal" value={sheet.margin_percent}
                onChange={(e) => change({ ...sheet, margin_percent: e.target.value })} />}
            </Field>
            {currency === "USD" && (
              <Field label="Rupees per US dollar" hint="Converts the selling price for this USD quotation.">
                {(fid) => <Input id={fid} inputMode="decimal" placeholder="e.g. 85" value={sheet.usd_rate}
                  onChange={(e) => change({ ...sheet, usd_rate: e.target.value })} />}
              </Field>
            )}
          </div>
        </Panel>

        <Panel title="Selling price">
          <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-[15px]">
            <dt className="text-muted">Parts</dt><dd className="text-right tabular-nums">{formatMoney(sum.material_total)}</dd>
            <dt className="text-muted">Extras</dt><dd className="text-right tabular-nums">{formatMoney(sum.extras_total)}</dd>
            <dt className="font-medium">Cost per fixture</dt><dd className="text-right font-medium tabular-nums">{formatMoney(sum.cost_per_unit)}</dd>
            <dt className="text-muted">Margin {sheet.margin_percent || 0}%</dt><dd className="text-right tabular-nums">{formatMoney(sum.margin_amount)}</dd>
            <dt className="border-t border-line pt-1 font-semibold text-navy">Selling price per fixture</dt>
            <dd className="border-t border-line pt-1 text-right text-lg font-bold text-navy tabular-nums">{formatMoney(sum.selling_price)}</dd>
            {currency === "USD" && (<>
              <dt className="text-muted">In dollars</dt>
              <dd className="text-right font-semibold tabular-nums">{sum.selling_price_in_currency === null ? "Enter the rate" : formatMoney(sum.selling_price_in_currency, "USD")}</dd>
            </>)}
            <dt className="text-muted">× {sheet.header.qty || 1} fixture(s)</dt><dd className="text-right tabular-nums">{formatMoney(sum.total_for_qty)}</dd>
          </dl>

          <div className="mt-4 border-t border-line pt-3">
            <Field label="Quotation line that gets this price">
              {(fid) => (
                <Select id={fid} value={sheet.target_sl_no ?? ""}
                  onChange={(e) => change({ ...sheet, target_sl_no: e.target.value ? Number(e.target.value) : null })}>
                  <option value="">None</option>
                  {pricedLines.map((l) => (
                    <option key={l.sl_no} value={l.sl_no}>
                      {l.sl_no}. {l.description.slice(0, 40)} (qty {l.qty}, now {formatMoney(l.unit_price, currency)})
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            {pricedLines.length === 0 && <p className="mt-1 text-sm text-muted">The quotation has no priced lines yet.</p>}
            <Button className="mt-3 w-full" busy={busy === "apply"}
              disabled={!target || issues.length > 0 || sum.selling_price_in_currency === null}
              onClick={() => save(true)}>
              {target ? `Save and set line ${target.sl_no} to ${formatMoney(sum.selling_price_in_currency, currency)}` : "Save and update the line"}
            </Button>
            <p className="mt-2 text-sm text-muted">
              Quotation total now {formatMoney(quote.subtotal, currency)}. The line keeps its qty; only the unit price changes.
            </p>
          </div>
        </Panel>
      </div>

      {picking && <TemplatePicker onClose={() => setPicking(false)}
        onLoad={(t) => { if (t.sheet && replaceWith(t.sheet, `template "${t.name}"`) !== false) { setPicking(false); toast(`Loaded "${t.name}". Save to keep it.`); } }} />}
      {naming && <SaveTemplate onClose={() => setNaming(false)} sheet={sheet}
        defaultName={[sheet.header.module_no, sheet.header.project_name].filter(Boolean).join(" – ")}
        onSaved={(name) => { setNaming(false); toast(`Saved template "${name}"`); }} />}
    </div>
  );
}

function RowTool({ title, danger, onClick, children }: { title: string; danger?: boolean; onClick: () => void; children: string }) {
  return (
    <button type="button" title={title} aria-label={title} onClick={onClick}
      className={`inline-grid size-7 place-items-center rounded text-sm ${danger ? "text-danger hover:bg-danger-soft" : "text-muted hover:bg-paper hover:text-navy"}`}>
      {children}
    </button>
  );
}

/** Shown only while open, so it loads a fresh list each time. */
function TemplatePicker({ onClose, onLoad }: { onClose: () => void; onLoad: (t: PricingTemplate) => void }) {
  const toast = useToast();
  const [list, setList] = useState<PricingTemplate[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");

  useEffect(() => {
    api<PricingTemplate[]>("/api/v1/pricing-templates").then(setList).catch((e) => setError((e as Error).message));
  }, []);

  async function load(t: PricingTemplate) {
    setBusy(t.id);
    try {
      onLoad(await api<PricingTemplate>(`/api/v1/pricing-templates/${t.id}`));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function remove(t: PricingTemplate) {
    if (!window.confirm(`Delete template "${t.name}"? Quotations that used it keep their own copy.`)) return;
    try {
      await del(`/api/v1/pricing-templates/${t.id}`);
      setList((l) => (l ?? []).filter((x) => x.id !== t.id));
      toast(`Deleted "${t.name}"`);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <Modal open onClose={onClose} title="Load a saved cost sheet">
      {error && <div className="mb-3"><ErrorNote message={error} /></div>}
      {!list ? (!error && <Spinner />) : list.length === 0 ? (
        <p className="text-muted">No templates yet. Fill in a cost sheet and use “Save as template”.</p>
      ) : (
        <ul className="divide-y divide-line rounded-md border border-line">
          {list.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
              <span className="min-w-0">
                <span className="block font-medium">{t.name}</span>
                <span className="block text-sm text-muted">
                  {[t.fixture_type, `${t.parts} parts`, `parts ${formatMoney(t.material_total)}`].filter(Boolean).join(" · ")}
                </span>
              </span>
              <span className="flex items-center gap-3">
                <button onClick={() => remove(t)} className="text-sm font-medium text-danger hover:underline">Delete</button>
                <Button variant="secondary" busy={busy === t.id} onClick={() => load(t)}>Load</Button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

function SaveTemplate({ onClose, sheet, defaultName, onSaved }:
  { onClose: () => void; sheet: EditSheet; defaultName: string; onSaved: (name: string) => void }) {
  const [name, setName] = useState(defaultName);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(replace = false) {
    setBusy(true);
    setError("");
    try {
      const t = await post<PricingTemplate>("/api/v1/pricing-templates", { name, sheet: toApi(sheet), replace });
      onSaved(t.name);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && !replace) {
        if (window.confirm(`${e.message}. Replace it with this sheet?`)) return submit(true);
      } else {
        setError((e as Error).message);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title="Save as template">
      <form onSubmit={(e) => { e.preventDefault(); submit(); }} className="space-y-3">
        <Field label="Template name" hint="Saves the parts, extras and margin so any quotation can load them.">
          {(fid) => <Input id={fid} required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} autoFocus />}
        </Field>
        {error && <ErrorNote message={error} />}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" busy={busy}>Save template</Button>
        </div>
      </form>
    </Modal>
  );
}
