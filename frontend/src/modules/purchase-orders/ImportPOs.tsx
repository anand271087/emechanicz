import { Fragment, useEffect, useRef, useState, type ChangeEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Button, EmptyState, ErrorNote, Field, Input, PageHeader, Panel, Select, Textarea, useToast } from "../../components/ui";
import { api, post, uploadFiles } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { formatMoney } from "../../lib/inr";
import {
  CREDIT_TERMS, draftItems, itemProblems, itemsForApi, lineTotal, newItem, num, poImportStatus, poTotals,
  type EditItem, type PoImportResult, type PoImportStatus, type PurchaseOrder, type TaxSplit, type Vendor,
} from "./poLogic";
import VendorPicker from "./VendorPicker";

const ACCEPT = ".pdf,.xlsx,.xls,.docx,.doc";

const STATUS: Record<PoImportStatus, { label: string; cls: string }> = {
  ready: { label: "Ready to save", cls: "bg-sent-soft text-sent" },
  check: { label: "Needs a look", cls: "bg-draft-soft text-draft" },
  duplicate: { label: "Already in the system", cls: "bg-paper text-muted" },
  error: { label: "Couldn't read", cls: "bg-danger-soft text-danger" },
  saved: { label: "Saved", cls: "bg-sent-soft text-sent" },
};

interface Entry {
  key: string;
  file: File;
  result: PoImportResult;
  status: PoImportStatus;
  po_no: string;
  po_date: string;
  vendor_id: string;      // "" = add the vendor read from the file
  vendor_name: string;
  gst_percent: string;
  tax_split: TaxSplit;
  payment_terms: string;
  notes: string;
  items: EditItem[];
  errors: string[];
  savedId?: string;
  open: boolean;
}

function toEntry(file: File, result: PoImportResult, n: number): Entry {
  const d = result.draft;
  const status = poImportStatus(result);
  return {
    key: `${n}-${result.filename}`, file, result, status,
    po_no: d?.po_no ?? "", po_date: d?.po_date ?? "", vendor_id: result.vendor_id ?? "",
    vendor_name: d?.vendor.name ?? "", gst_percent: String(d?.gst_percent ?? 18), tax_split: d?.tax_split ?? "cgst_sgst",
    payment_terms: d?.payment_terms ?? "", notes: d?.notes ?? "",
    items: d && d.items.length ? draftItems(d) : [newItem()], errors: [], open: status === "check",
  };
}

/** Bring old vendor POs in from their PDF / Excel / Word files: read, check, save as sent with the file attached. */
export default function ImportPOs() {
  const { isAdmin } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const picker = useRef<HTMLInputElement>(null);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState("");
  const [savingAll, setSavingAll] = useState(false);

  const loadVendors = () => api<Vendor[]>("/api/v1/vendors").then(setVendors).catch(() => setVendors([]));
  useEffect(() => { loadVendors(); }, []);

  const update = (key: string, patch: Partial<Entry>) =>
    setEntries((list) => list.map((e) => (e.key === key ? { ...e, ...patch } : e)));

  async function pick(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (!files.length) return;
    setReading(true);
    setReadError("");
    try {
      const results = await uploadFiles<PoImportResult[]>("/api/v1/purchase-orders/import/read", files);
      setEntries((list) => [...list, ...results.map((r, i) =>
        toEntry(files.find((f) => f.name === r.filename) ?? files[i], r, list.length + i))]);
    } catch (err) {
      setReadError((err as Error).message);
    } finally {
      setReading(false);
    }
  }

  async function save(entry: Entry): Promise<boolean> {
    const problems = [
      ...(entry.po_no.trim() ? [] : ["Enter the PO number"]),
      ...(entry.po_date ? [] : ["Enter the PO date"]),
      ...(entry.vendor_id || entry.vendor_name.trim() ? [] : ["Pick the vendor"]),
      ...(num(entry.gst_percent) === null ? ["Enter the GST %"] : []),
      ...itemProblems(entry.items),
    ];
    if (problems.length) {
      update(entry.key, { errors: problems, open: true });
      return false;
    }
    const v = entry.result.draft?.vendor;
    try {
      const po = await post<PurchaseOrder>("/api/v1/purchase-orders/import/save", {
        po_no: entry.po_no.trim(), po_date: entry.po_date, vendor_id: entry.vendor_id,
        new_vendor: entry.vendor_id ? null : {
          name: entry.vendor_name.trim(), address: v?.address ?? "", gstin: v?.gstin ?? "", state: v?.state ?? "",
          payment_terms: entry.payment_terms,
        },
        gst_percent: num(entry.gst_percent), tax_split: entry.tax_split, payment_terms: entry.payment_terms.trim(),
        notes: entry.notes, items: itemsForApi(entry.items), terms: [],
      });
      try {
        await uploadFiles(`/api/v1/purchase-orders/${po.id}/files`, [entry.file]);
      } catch {
        toast(`${po.po_no} saved, but its file couldn't be attached. Add it on the PO.`);
      }
      update(entry.key, { status: "saved", savedId: po.id, errors: [], open: false });
      if (!entry.vendor_id) loadVendors();
      return true;
    } catch (err) {
      update(entry.key, { errors: [(err as Error).message], open: true });
      return false;
    }
  }

  async function saveAllReady() {
    setSavingAll(true);
    let done = 0;
    for (const e of entries.filter((x) => x.status === "ready")) {
      if (await save(e)) done++;
    }
    setSavingAll(false);
    toast(`Saved ${done} vendor ${done === 1 ? "PO" : "POs"}`);
  }

  const ready = entries.filter((e) => e.status === "ready").length;

  return (
    <>
      <PageHeader title="Upload vendor POs" actions={<>
        <Button variant="secondary" onClick={() => navigate("/purchase-orders")}>Back to vendor POs</Button>
        {isAdmin && <Button busy={reading} onClick={() => picker.current?.click()}>Choose files</Button>}
        <input ref={picker} type="file" multiple accept={ACCEPT} className="hidden" onChange={pick}
          aria-label="Vendor PO files to upload" />
      </>}>
        <p className="text-muted">Bring in POs already sent to vendors, from PDF, Excel or Word. Several at once.
          Each is saved as <strong>Sent</strong>, dated as printed, with its file attached.</p>
      </PageHeader>

      {!isAdmin ? (
        <EmptyState title="Only an admin can upload old POs"
          body="Uploaded POs are saved as already approved and sent, so an admin needs to do this." />
      ) : (<>
        {ready > 0 && (
          <Panel className="mb-4">
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-sm text-muted">{ready} {ready === 1 ? "file was" : "files were"} read without problems.</p>
              <Button className="ml-auto" busy={savingAll} onClick={saveAllReady}>
                Save {ready} ready {ready === 1 ? "PO" : "POs"}
              </Button>
            </div>
          </Panel>
        )}
        {readError && <div className="mb-4"><ErrorNote message={readError} /></div>}
        {!entries.length ? (
          <EmptyState title="No files chosen yet" body="Choose one or more vendor PO files. Up to 20 at a time, 10 MB each."
            action={<Button busy={reading} onClick={() => picker.current?.click()}>Choose files</Button>} />
        ) : (
          <ul className="space-y-3">
            {entries.map((e) => (
              <EntryCard key={e.key} entry={e} vendors={vendors} onChange={(p) => update(e.key, p)} onSave={() => save(e)} />
            ))}
          </ul>
        )}
      </>)}
    </>
  );
}

function EntryCard({ entry, vendors, onChange, onSave }:
  { entry: Entry; vendors: Vendor[]; onChange: (patch: Partial<Entry>) => void; onSave: () => Promise<boolean> }) {
  const [busy, setBusy] = useState(false);
  const { result, status } = entry;
  const d = result.draft;
  const s = STATUS[status];
  const totals = poTotals(entry.items, entry.gst_percent, entry.tax_split);
  const picked = vendors.find((v) => v.id === entry.vendor_id);
  const vendorLabel = picked?.name ?? (entry.vendor_name ? `${entry.vendor_name} (new)` : "No vendor");
  const editable = status !== "saved" && status !== "error";
  const mismatch = d?.printed_grand_total != null && Math.abs(d.printed_grand_total - totals.grand) > 1;
  const setItem = (i: number, patch: Partial<EditItem>) =>
    onChange({ items: entry.items.map((it, j) => (j === i ? { ...it, ...patch } : it)) });

  return (
    <li className="rounded-lg border border-line bg-white">
      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${s.cls}`}>{s.label}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{entry.po_no || result.filename}</span>
          <span className="block truncate text-sm text-muted">
            {d ? `${vendorLabel} · ${formatMoney(totals.grand)}` : result.error}
          </span>
        </span>
        <span className="flex gap-3 text-sm font-medium">
          {status === "saved" && entry.savedId && <Link to={`/purchase-orders/${entry.savedId}`} className="text-navy hover:underline">Open</Link>}
          {editable && <button type="button" onClick={() => onChange({ open: !entry.open })} className="text-navy hover:underline">
            {entry.open ? "Hide details" : "Review"}</button>}
          {editable && status !== "duplicate" && (
            <Button className="min-h-8 px-3 text-sm" busy={busy} onClick={async () => { setBusy(true); await onSave(); setBusy(false); }}>
              Save
            </Button>
          )}
        </span>
      </div>

      {entry.open && editable && d && (
        <div className="space-y-4 border-t border-line px-4 py-4">
          <p className="text-sm text-muted">From <strong>{result.filename}</strong>.
            {status === "duplicate" && " A PO with this number is already in the system, so it won't be saved again."}
          </p>
          {d.warnings.length > 0 && (
            <ul className="space-y-1 rounded-md bg-draft-soft px-3 py-2 text-sm text-draft">
              {d.warnings.map((w) => <li key={w}>{w}</li>)}
            </ul>
          )}
          <div className="grid gap-3 md:grid-cols-4">
            <Field label="PO no">
              {(id) => <Input id={id} value={entry.po_no} onChange={(e) => onChange({ po_no: e.target.value })} />}
            </Field>
            <Field label="PO date">
              {(id) => <Input id={id} type="date" value={entry.po_date} onChange={(e) => onChange({ po_date: e.target.value })} />}
            </Field>
            <Field label="Vendor" className="md:col-span-2"
              hint={entry.vendor_id ? "From your Vendor list." : entry.vendor_name.trim()
                ? "Not in your Vendor list: it will be added with the address and GSTIN read from the file."
                : "Pick a vendor from your list."}>
              {(id) => (
                <div className="flex gap-2">
                  <VendorPicker id={id} vendors={vendors} value={entry.vendor_id} onPick={(vid) => onChange({ vendor_id: vid })} />
                  {entry.vendor_id && d.vendor.name && (
                    <Button variant="secondary" className="shrink-0" onClick={() => onChange({ vendor_id: "", vendor_name: d.vendor.name })}>
                      Add as new
                    </Button>
                  )}
                </div>
              )}
            </Field>
            {!entry.vendor_id && (
              <Field label="New vendor name" className="md:col-span-2">
                {(id) => <Input id={id} value={entry.vendor_name} onChange={(e) => onChange({ vendor_name: e.target.value })} />}
              </Field>
            )}
            <Field label="GST %">
              {(id) => <Input id={id} inputMode="decimal" value={entry.gst_percent} onChange={(e) => onChange({ gst_percent: e.target.value })} />}
            </Field>
            <Field label="Tax">
              {(id) => (
                <Select id={id} value={entry.tax_split} onChange={(e) => onChange({ tax_split: e.target.value as TaxSplit })}>
                  <option value="cgst_sgst">CGST + SGST</option>
                  <option value="igst">IGST</option>
                </Select>
              )}
            </Field>
            <Field label="Payment terms" className="md:col-span-2">
              {(id) => (<>
                <Input id={id} list={`${id}-terms`} value={entry.payment_terms} onChange={(e) => onChange({ payment_terms: e.target.value })} />
                <datalist id={`${id}-terms`}>{CREDIT_TERMS.map((t) => <option key={t} value={t} />)}</datalist>
              </>)}
            </Field>
          </div>

          <div className="overflow-x-auto rounded-md border border-line">
            <table className="w-full min-w-[44rem] text-sm">
              <thead className="bg-fixture-soft text-left text-navy">
                <tr>
                  <th className="w-8 px-2 py-2">#</th><th className="px-2 py-2">Description</th>
                  <th className="w-24 px-2 py-2">HSN</th><th className="w-20 px-2 py-2">Unit</th>
                  <th className="w-20 px-2 py-2 text-right">Qty</th><th className="w-28 px-2 py-2 text-right">Rate</th>
                  <th className="w-28 px-2 py-2 text-right">Amount</th><th className="w-10" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {entry.items.map((it, i) => {
                  const amt = lineTotal(it);
                  return (
                    <tr key={it.key} className="align-top">
                      <td className="px-2 py-2 text-muted">{i + 1}</td>
                      <td className="px-1 py-1"><Textarea aria-label={`Line ${i + 1} description`} rows={Math.min(4, it.description.split("\n").length)}
                        value={it.description} onChange={(e) => setItem(i, { description: e.target.value })} /></td>
                      <td className="px-1 py-1"><Input aria-label={`Line ${i + 1} HSN`} value={it.hsn} onChange={(e) => setItem(i, { hsn: e.target.value })} /></td>
                      <td className="px-1 py-1"><Input aria-label={`Line ${i + 1} unit`} value={it.unit} onChange={(e) => setItem(i, { unit: e.target.value })} /></td>
                      <td className="px-1 py-1"><Input aria-label={`Line ${i + 1} qty`} inputMode="decimal" className="text-right" value={it.qty} onChange={(e) => setItem(i, { qty: e.target.value })} /></td>
                      <td className="px-1 py-1"><Input aria-label={`Line ${i + 1} rate`} inputMode="decimal" className="text-right" value={it.unit_price} onChange={(e) => setItem(i, { unit_price: e.target.value })} /></td>
                      <td className="px-2 py-2 text-right tabular-nums">{amt == null ? "—" : formatMoney(amt)}</td>
                      <td className="px-1 py-1">
                        <button type="button" aria-label={`Remove line ${i + 1}`} disabled={entry.items.length === 1}
                          onClick={() => onChange({ items: entry.items.filter((_, j) => j !== i) })}
                          className="grid size-9 place-items-center rounded-md border border-line text-danger hover:bg-danger-soft disabled:opacity-40">✕</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <Button variant="secondary" onClick={() => onChange({ items: [...entry.items, newItem()] })}>Add line</Button>
            <dl className="grid min-w-64 grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
              <dt className="text-muted">Total (A)</dt><dd className="text-right tabular-nums">{formatMoney(totals.subtotal)}</dd>
              {totals.lines.map((l) => (
                <Fragment key={l.label}>
                  <dt className="text-muted">{l.label}</dt><dd className="text-right tabular-nums">{formatMoney(l.amount)}</dd>
                </Fragment>
              ))}
              <dt className="font-semibold">Grand total</dt><dd className="text-right font-semibold tabular-nums">{formatMoney(totals.grand)}</dd>
            </dl>
          </div>
          {d.printed_grand_total != null && (
            <p className={`text-sm ${mismatch ? "font-semibold text-danger" : "text-muted"}`}>
              Grand total printed on the file: {formatMoney(d.printed_grand_total)}
              {mismatch ? ". The lines above come to a different amount." : ", matches."}
            </p>
          )}
          <Field label="Note">
            {(id) => <Textarea id={id} rows={Math.max(2, entry.notes.split("\n").length)} value={entry.notes} onChange={(e) => onChange({ notes: e.target.value })} />}
          </Field>
          {entry.errors.length > 0 && (
            <div role="alert" className="space-y-1 rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
              {entry.errors.map((m) => <p key={m}>{m}</p>)}
            </div>
          )}
        </div>
      )}
    </li>
  );
}
