import { Fragment, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Button, ErrorNote, Field, Input, PageHeader, Panel, Select, Spinner, Textarea, useToast } from "../../components/ui";
import { api, ApiError, del, downloadFile, post, put, uploadFile, uploadFiles } from "../../lib/api";
import { formatINR, formatMoney } from "../../lib/inr";
import type { Customer } from "../../lib/types";
import TermsEditor from "../quotations/TermsEditor";
import { fileKind, formatSize, KIND_STYLES, tooBig } from "../customer-pos/cpoLogic";
import { DOWNLOAD_ICON, UPLOAD_ICON } from "../customer-pos/FileDrop";
import {
  fromPoItems, itemProblems, itemsForApi, lineTotal, newItem, num, poTotals, suggestTaxSplit,
  type EditItem, type PoDefaults, type PurchaseOrder, type TaxSplit, type Vendor,
} from "./poLogic";
import { VendorDialog } from "./Vendors";

export interface CustomerPoOption { id: string; po_no: string; project_name: string; customer_id: string | null; customer: string; status: string }

interface Form {
  po_no: string;
  po_date: string;
  vendor_id: string;
  quote_id: string;
  customer_id: string;
  customer_po_no: string;
  project_name: string;
  location: string;
  payment_terms: string;
  tax_split: TaxSplit;
  reference: string;
  deliver: "office" | "site";
  site_address: string;
  delivery_date: string;
  gst_percent: string;
  terms: string[];
  notes: string;
  items: EditItem[];
}

interface ImportResult { added: string[]; updated: string[]; unchanged: number }

const todayIso = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

/** Create a PO, or edit a draft / approved one (an approved PO goes back to draft when saved). */
export default function POBuilder() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [params] = useSearchParams();
  const fromCustomerPo = params.get("customer_po_id") ?? "";
  // From the home card's "Upload vendor quote": start a new PO with the quote upload in view.
  const quoteFirst = !id && params.get("step") === "quote";
  const [form, setForm] = useState<Form | null>(null);
  const [existing, setExisting] = useState<PurchaseOrder | null>(null);
  const [defaults, setDefaults] = useState<PoDefaults | null>(null);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [customers, setCustomers] = useState<Pick<Customer, "id" | "company_name">[]>([]);
  const [customerPos, setCustomerPos] = useState<CustomerPoOption[]>([]);
  const [ourGstin, setOurGstin] = useState("");
  const [quoteFiles, setQuoteFiles] = useState<File[]>([]);
  const [addingVendor, setAddingVendor] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const vendorFile = useRef<HTMLInputElement>(null);
  const quoteInput = useRef<HTMLInputElement>(null);
  const quoteBox = useRef<HTMLDivElement>(null);
  const loaded = form !== null;

  useEffect(() => {
    if (quoteFirst && loaded) quoteBox.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [quoteFirst, loaded]);

  useEffect(() => {
    (async () => {
      try {
        const [vs, settings, cs, cpos] = await Promise.all([
          api<Vendor[]>("/api/v1/vendors"),
          api<Record<string, unknown>>("/api/v1/settings"),
          api<Customer[]>("/api/v1/customers"),
          api<CustomerPoOption[]>("/api/v1/purchase-orders/customer-po-options"),
        ]);
        setVendors(vs);
        setCustomers(cs);
        setCustomerPos(cpos);
        setOurGstin(((settings.company as { gst_no?: string } | undefined)?.gst_no) ?? "");
        const d = (settings.po_defaults as PoDefaults | undefined) ?? { gst_percent: 18, delivery_address: "", terms: [] };
        setDefaults(d);
        const office = (d.delivery_address || d.billing_address || "").trim();
        if (id) {
          const po = await api<PurchaseOrder>(`/api/v1/purchase-orders/${id}`);
          setExisting(po);
          const addr = (po.delivery_address ?? "").trim();
          const atOffice = !addr || addr === office;
          setForm({
            po_no: po.po_no, po_date: po.po_date, vendor_id: po.vendor_id, quote_id: po.quote_id ?? "",
            customer_id: po.customer_id ?? "", customer_po_no: po.customer_po_no || po.customer_pos?.po_no || "",
            project_name: po.project_name ?? "", location: po.location ?? "", payment_terms: po.payment_terms ?? "",
            tax_split: po.tax_split ?? "cgst_sgst", reference: po.reference,
            deliver: atOffice ? "office" : "site", site_address: atOffice ? "" : addr, delivery_date: po.delivery_date ?? "",
            gst_percent: String(po.gst_percent), terms: po.terms, notes: po.notes, items: fromPoItems(po.items),
          });
        } else {
          const { po_no } = await api<{ po_no: string }>("/api/v1/purchase-orders/next-no");
          const cpo = cpos.find((c) => c.id === fromCustomerPo);
          setForm({
            po_no, po_date: todayIso(), vendor_id: "", quote_id: "", customer_id: cpo?.customer_id ?? "",
            customer_po_no: cpo?.po_no ?? "", project_name: cpo?.project_name ?? "", location: d.location || "Bangalore",
            payment_terms: "", tax_split: "cgst_sgst", reference: "", deliver: "office", site_address: "",
            delivery_date: "", gst_percent: String(d.gst_percent ?? 18), terms: d.terms, notes: "", items: [newItem()],
          });
        }
      } catch (e) {
        setLoadError((e as Error).message);
      }
    })();
  }, [id, fromCustomerPo]);

  if (loadError) return <ErrorNote message={loadError} />;
  if (!form) return <Spinner />;

  if (existing && (!["draft", "approved"].includes(existing.status) || existing.receipts.length > 0)) {
    return (
      <div>
        <PageHeader title={`Edit ${existing.po_no}`} />
        <ErrorNote message={existing.receipts.length
          ? "Goods have been received against this PO, so it can't be changed."
          : "A sent or cancelled PO can't be changed. Duplicate it to make a new one."} />
        <Link to={`/purchase-orders/${existing.id}`} className="mt-3 inline-block font-medium text-navy hover:underline">← Back to the PO</Link>
      </div>
    );
  }

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm({ ...form, [k]: v });
  const setItem = (i: number, patch: Partial<EditItem>) => set("items", form.items.map((it, j) => (j === i ? { ...it, ...patch } : it)));
  const totals = poTotals(form.items, form.gst_percent, form.tax_split);
  const gst = num(form.gst_percent);
  const office = (defaults?.delivery_address || defaults?.billing_address || "").trim();
  const vendor = vendors.find((v) => v.id === form.vendor_id);
  const problems = [
    ...(!form.vendor_id ? ["Pick a vendor"] : []),
    ...(!form.po_no.trim() ? ["Enter a PO number"] : []),
    ...(gst === null || gst < 0 || gst > 100 ? ["GST % must be between 0 and 100"] : []),
    ...(form.deliver === "site" && !form.site_address.trim() ? ["Type the customer site address"] : []),
    ...itemProblems(form.items),
  ];

  // Picking a vendor fills in its payment terms and the GST type for its state.
  const pickVendor = (vid: string, list = vendors) => {
    const v = list.find((x) => x.id === vid);
    setForm((f) => f && ({ ...f, vendor_id: vid, payment_terms: f.payment_terms || v?.payment_terms || "",
      tax_split: v ? suggestTaxSplit(v.gstin, ourGstin, v.state) : f.tax_split }));
  };
  const savedPos = customerPos.filter((c) => c.customer_id === form.customer_id);
  // Typing (or picking) a saved customer PO number fills in its project.
  const setCustomerPoNo = (no: string) => {
    const hit = savedPos.find((c) => c.po_no.trim().toLowerCase() === no.trim().toLowerCase());
    setForm({ ...form, customer_po_no: no, project_name: hit?.project_name && !form.project_name ? hit.project_name : form.project_name });
  };
  const projects = [...new Set(savedPos.map((c) => c.project_name).filter(Boolean))];

  const body = () => ({
    po_no: form.po_no.trim(), po_date: form.po_date, vendor_id: form.vendor_id, quote_id: form.quote_id || null,
    customer_id: form.customer_id || null, customer_po_no: form.customer_po_no.trim(), project_name: form.project_name,
    location: form.location, payment_terms: form.payment_terms, tax_split: form.tax_split, reference: form.reference,
    delivery_address: form.deliver === "office" ? office : form.site_address, delivery_date: form.delivery_date || null,
    gst_percent: gst ?? 0, terms: form.terms, notes: form.notes, items: itemsForApi(form.items),
  });

  async function save() {
    if (!form) return;
    setBusy("save");
    setError("");
    try {
      const po = id ? await put<PurchaseOrder>(`/api/v1/purchase-orders/${id}`, body())
        : await post<PurchaseOrder>("/api/v1/purchase-orders", body());
      if (quoteFiles.length) {
        try {
          await uploadFiles(`/api/v1/purchase-orders/${po.id}/files`, quoteFiles);
        } catch (e) {
          toast(`Saved ${po.po_no}, but the vendor quote didn't upload: ${(e as Error).message}. Add it again from Edit.`);
        }
      }
      toast(`Saved ${po.po_no}${existing?.status === "approved" ? ". It needs approval again." : ""}`);
      navigate(`/purchase-orders/${po.id}`);
    } catch (e) {
      const detail = e instanceof ApiError ? (e.detail as { suggested_po_no?: string } | null) : null;
      if (detail?.suggested_po_no) {
        set("po_no", detail.suggested_po_no);
        setError(`${(e as Error).message}. Changed to ${detail.suggested_po_no}; save again to use it.`);
      } else {
        setError((e as Error).message);
      }
    } finally {
      setBusy("");
    }
  }

  async function downloadPdf() {
    setBusy("pdf");
    setError("");
    try {
      await downloadFile("/api/v1/purchase-orders/preview?format=pdf", { method: "POST", body: JSON.stringify(body()) });
    } catch (e) {
      setError(`Couldn't make the PDF: ${(e as Error).message}`);
    } finally {
      setBusy("");
    }
  }

  async function importVendors(file: File) {
    setBusy("vendors");
    setError("");
    try {
      const r = await uploadFile<ImportResult>("/api/v1/vendors/import", file);
      const list = await api<Vendor[]>("/api/v1/vendors");
      setVendors(list);
      const touched = [...r.added, ...r.updated];
      if (touched.length === 1) pickVendor(list.find((v) => v.name === touched[0])?.id ?? "", list);
      toast(`Vendors: ${r.added.length} added, ${r.updated.length} updated${r.unchanged ? `, ${r.unchanged} already up to date` : ""}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  const PdfButton = (
    <Button variant="secondary" busy={busy === "pdf"} disabled={problems.length > 0} onClick={downloadPdf}
      title={problems.length ? `To download: ${problems.join("; ")}` : "Download the PO as it will print (marked DRAFT until approved)"}>
      <span className="inline-flex items-center gap-1.5">{DOWNLOAD_ICON}Download PDF</span>
    </Button>
  );

  return (
    <div>
      <PageHeader title={id ? `Edit ${existing?.po_no}` : "New vendor purchase order"} actions={<>
        <Button variant="secondary" onClick={() => navigate(id ? `/purchase-orders/${id}` : "/purchase-orders")}>Cancel</Button>
        {PdfButton}
        <Button busy={busy === "save"} disabled={problems.length > 0} onClick={save}>Save PO</Button>
      </>} />

      {existing?.status === "approved" && (
        <p className="mb-4 rounded-md border border-draft/30 bg-draft-soft px-3 py-2 text-sm text-draft">
          This PO is approved. Saving changes sends it back to draft, and an admin must approve it again.
        </p>
      )}

      <Panel className="mb-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Vendor" className="sm:col-span-2">
            {(fid) => (
              <div className="flex flex-wrap gap-2">
                <Select id={fid} value={form.vendor_id} onChange={(e) => pickVendor(e.target.value)} className="min-w-0 flex-1">
                  <option value="">Pick a vendor…</option>
                  {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                </Select>
                <Button type="button" variant="secondary" onClick={() => setAddingVendor(true)}>New vendor</Button>
                <Button type="button" variant="secondary" busy={busy === "vendors"} onClick={() => vendorFile.current?.click()}
                  title="Upload an Excel or CSV file with your vendors' details">
                  <span className="inline-flex items-center gap-1.5">{UPLOAD_ICON}Upload vendors</span>
                </Button>
                <input ref={vendorFile} type="file" accept=".xlsx,.xlsm,.csv" hidden
                  onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) importVendors(f); }} />
              </div>
            )}
          </Field>
          <Field label="PO number" hint="Suggested automatically; you can change it.">
            {(fid) => <Input id={fid} value={form.po_no} onChange={(e) => set("po_no", e.target.value)} />}
          </Field>
          <Field label="PO date">
            {(fid) => <Input id={fid} type="date" value={form.po_date} onChange={(e) => set("po_date", e.target.value)} />}
          </Field>
        </div>
        <p className="mt-1.5 text-xs text-muted">
          Have your vendor list in Excel? Use Upload vendors (columns: Vendor name, Address, GSTIN, State, Contact person, Phone, Email,
          Payment terms). <button type="button" className="font-medium text-navy hover:underline"
            onClick={() => downloadFile("/api/v1/vendors/template.xlsx").catch((e) => setError(e.message))}>Download the template</button>
        </p>
        {vendor && (
          <p className="mt-2 rounded-md bg-paper px-3 py-2 text-sm text-muted">
            <b className="text-ink">{vendor.name}</b>{vendor.gstin && ` · GSTIN ${vendor.gstin}`}{vendor.state && ` · ${vendor.state}`}
            {!vendor.email && " · no email yet (add one to email the PO)"}
          </p>
        )}

        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Location" hint="Place of supply; printed on the PO.">
            {(fid) => <Input id={fid} value={form.location} list="po-locations" onChange={(e) => set("location", e.target.value)} />}
          </Field>
          <Field label="Delivery date (optional)">
            {(fid) => <Input id={fid} type="date" value={form.delivery_date} onChange={(e) => set("delivery_date", e.target.value)} />}
          </Field>
          <Field label="Payment terms" hint="From the vendor; e.g. 30days.">
            {(fid) => <Input id={fid} value={form.payment_terms} onChange={(e) => set("payment_terms", e.target.value)} />}
          </Field>
          <Field label="Vendor quote ref (optional)" hint="Their quote no. and date.">
            {(fid) => <Input id={fid} value={form.reference} onChange={(e) => set("reference", e.target.value)} />}
          </Field>
        </div>
        <datalist id="po-locations">{["Bangalore", "Chennai", "Pondicherry", "Hyderabad", "Pune", "Mumbai", "Delhi"].map((l) => <option key={l} value={l} />)}</datalist>

        <div ref={quoteBox} className={`mt-3 ${quoteFirst && !quoteFiles.length ? "rounded-lg bg-fixture-soft p-3 ring-2 ring-navy/30" : ""}`}>
          <p className="text-sm font-medium text-muted">Vendor quote{quoteFirst && !quoteFiles.length ? ": upload their quote, then fill in the PO" : ""}</p>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <Button type="button" variant="secondary" onClick={() => quoteInput.current?.click()}>
              <span className="inline-flex items-center gap-1.5">{UPLOAD_ICON}Upload vendor quote</span>
            </Button>
            <span className="text-xs text-muted">PDF, Excel, Word, photo or email · up to 25 MB · kept with the PO, not printed</span>
            <input ref={quoteInput} type="file" multiple hidden onChange={(e) => {
              const f = [...(e.target.files ?? [])]; e.target.value = "";
              const big = tooBig(f);
              if (big) setError(big); else setQuoteFiles([...quoteFiles, ...f]);
            }} />
          </div>
          {(existing?.files.length || quoteFiles.length) ? (
            <ul className="mt-2 space-y-1">
              {existing?.files.map((f) => (
                <li key={f.id} className="flex items-center gap-2 text-sm">
                  <span className={`w-11 rounded px-1 py-0.5 text-center text-[10px] font-bold ${KIND_STYLES[fileKind(f.name)] ?? "bg-paper text-muted"}`}>{fileKind(f.name)}</span>
                  <button type="button" className="min-w-0 truncate text-navy hover:underline"
                    onClick={() => downloadFile(`/api/v1/purchase-orders/${existing.id}/files/${f.id}`).catch((e) => setError(e.message))}>{f.name}</button>
                  <span className="text-muted">{formatSize(f.size)}</span>
                  <button type="button" aria-label={`Delete ${f.name}`} className="px-1 text-danger" onClick={async () => {
                    if (!confirm(`Delete ${f.name}?`)) return;
                    await del(`/api/v1/purchase-orders/${existing.id}/files/${f.id}`);
                    setExisting({ ...existing, files: existing.files.filter((x) => x.id !== f.id) });
                  }}>✕</button>
                </li>
              ))}
              {quoteFiles.map((f, i) => (
                <li key={`${f.name}-${i}`} className="flex items-center gap-2 text-sm">
                  <span className={`w-11 rounded px-1 py-0.5 text-center text-[10px] font-bold ${KIND_STYLES[fileKind(f.name)] ?? "bg-paper text-muted"}`}>{fileKind(f.name)}</span>
                  <span className="min-w-0 truncate">{f.name}</span>
                  <span className="text-muted">{formatSize(f.size)} · uploads when you save</span>
                  <button type="button" aria-label={`Remove ${f.name}`} className="px-1 text-danger"
                    onClick={() => setQuoteFiles(quoteFiles.filter((_, j) => j !== i))}>✕</button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </Panel>

      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <Panel title="Deliver to">
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Deliver to">
            {([["office", "Emechanicz (our office)"], ["site", "Customer site"]] as const).map(([k, label]) => (
              <button key={k} type="button" role="radio" aria-checked={form.deliver === k} onClick={() => set("deliver", k)}
                className={`rounded-full border px-4 py-1.5 text-sm font-semibold transition ${form.deliver === k
                  ? "border-navy bg-navy text-white" : "border-line text-navy hover:border-navy"}`}>{label}</button>
            ))}
          </div>
          {form.deliver === "office" ? (
            <p className="mt-3 whitespace-pre-line rounded-md bg-paper px-3 py-2 text-sm">
              {office || <span className="text-muted">Set our address in Settings → Purchase order defaults.</span>}
            </p>
          ) : (
            <Textarea aria-label="Customer site address" rows={4} className="mt-3" autoFocus value={form.site_address}
              placeholder="Customer name, site address, contact person and phone"
              onChange={(e) => set("site_address", e.target.value)} />
          )}
        </Panel>

        <Panel title="For which customer">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Customer name" className="sm:col-span-2">
              {(fid) => (
                <Select id={fid} value={form.customer_id} onChange={(e) => setForm({ ...form, customer_id: e.target.value })}>
                  <option value="">Not for a customer (own use)</option>
                  {customers.map((c) => <option key={c.id} value={c.id}>{c.company_name}</option>)}
                </Select>
              )}
            </Field>
            <Field label="Customer PO no">
              {(fid) => <Input id={fid} value={form.customer_po_no} list="po-customer-pos" disabled={!form.customer_id}
                placeholder={form.customer_id ? "Their PO number" : "Pick the customer first"} onChange={(e) => setCustomerPoNo(e.target.value)} />}
            </Field>
            <Field label="Project name">
              {(fid) => <Input id={fid} value={form.project_name} list="po-projects" onChange={(e) => set("project_name", e.target.value)} />}
            </Field>
          </div>
          <datalist id="po-customer-pos">{savedPos.map((c) => <option key={c.id} value={c.po_no}>{c.project_name}</option>)}</datalist>
          <datalist id="po-projects">{projects.map((p) => <option key={p} value={p} />)}</datalist>
          <p className="mt-2 text-xs text-muted">Not printed. Used to total purchases per customer PO and project.</p>
        </Panel>
      </div>

      <Panel title="Items" className="mb-4">
        <div className="hidden grid-cols-[1.5rem_1fr_8rem_6rem_4.5rem_4.5rem_7rem_7.5rem_2.25rem] gap-2 px-1 pb-1 text-sm font-semibold text-navy lg:grid">
          <span>#</span><span>Description</span><span>Part no</span><span>HSN/SAC</span><span className="text-center">Qty</span>
          <span>Unit</span><span className="text-right">Rate (₹)</span><span className="text-right">Amount (₹)</span><span />
        </div>
        <ol className="space-y-3 lg:space-y-2">
          {form.items.map((it, i) => {
            const t = lineTotal(it);
            const L = `Line ${i + 1}`;
            return (
              <li key={it.key} className="grid grid-cols-2 gap-2 rounded-md border border-line p-2 lg:grid-cols-[1.5rem_1fr_8rem_6rem_4.5rem_4.5rem_7rem_7.5rem_2.25rem] lg:items-start lg:border-0 lg:p-0">
                <span className="col-span-2 pt-2 font-semibold text-navy lg:col-span-1">{i + 1}</span>
                <Textarea aria-label={`${L} description`} placeholder="Description" rows={1} value={it.description}
                  onChange={(e) => setItem(i, { description: e.target.value })} className="col-span-2 min-h-10 lg:col-span-1" />
                <Input aria-label={`${L} part no`} placeholder="Part no" value={it.part_no} onChange={(e) => setItem(i, { part_no: e.target.value })} />
                <Input aria-label={`${L} HSN`} placeholder="HSN/SAC" value={it.hsn} onChange={(e) => setItem(i, { hsn: e.target.value })} />
                <Input aria-label={`${L} qty`} placeholder="Qty" inputMode="decimal" className="text-center" value={it.qty}
                  onChange={(e) => setItem(i, { qty: e.target.value })} />
                <Input aria-label={`${L} unit`} placeholder="Unit" value={it.unit} list="po-units" onChange={(e) => setItem(i, { unit: e.target.value })} />
                <Input aria-label={`${L} rate`} placeholder="Rate" inputMode="decimal" className="text-right" value={it.unit_price}
                  onChange={(e) => setItem(i, { unit_price: e.target.value })} />
                <p className="py-2 text-right font-semibold">{t === null ? "—" : formatINR(t)}</p>
                <button type="button" title="Remove line" aria-label={`Remove ${L.toLowerCase()}`}
                  onClick={() => set("items", form.items.filter((_, j) => j !== i))}
                  className="grid size-9 place-items-center justify-self-end rounded-md border border-line text-danger hover:bg-danger-soft">✕</button>
              </li>
            );
          })}
        </ol>
        <datalist id="po-units">{["Nos", "Set", "Kg", "Mtr", "Roll", "Box", "Pair", "Lot", "Ltr"].map((u) => <option key={u} value={u} />)}</datalist>
        <div className="mt-3 flex flex-wrap items-start justify-between gap-4 border-t border-line pt-3">
          <Button type="button" variant="secondary" onClick={() => set("items", [...form.items, newItem()])}>Add line</Button>
          <dl className="grid min-w-72 grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1">
            <dt className="text-muted">Total (A)</dt><dd className="text-right tabular-nums">{formatMoney(totals.subtotal)}</dd>
            <dt className="col-span-2 flex flex-wrap items-center gap-2 text-muted">GST
              <Input aria-label="GST %" inputMode="decimal" value={form.gst_percent} onChange={(e) => set("gst_percent", e.target.value)}
                className="!w-16 !py-1 text-right" />%
              <Select aria-label="GST type" value={form.tax_split} onChange={(e) => set("tax_split", e.target.value as TaxSplit)}
                className="!w-auto !py-1 text-sm">
                <option value="cgst_sgst">Within Karnataka: CGST + SGST</option>
                <option value="igst">Other state: IGST</option>
              </Select></dt>
            {totals.lines.map((l) => (
              <Fragment key={l.label}>
                <dt className="pl-4 text-sm text-muted">{l.label} @ {(gst ?? 0) / (form.tax_split === "igst" ? 1 : 2)}%</dt>
                <dd className="text-right tabular-nums">{formatMoney(l.amount)}</dd>
              </Fragment>
            ))}
            <dt className="font-semibold text-navy">Grand total</dt>
            <dd className="text-right text-lg font-bold text-navy tabular-nums">{formatMoney(totals.grand)}</dd>
          </dl>
        </div>
        {vendor && <p className="mt-2 text-right text-xs text-muted">GST type set from {vendor.name}'s {vendor.gstin ? "GSTIN" : vendor.state ? "state" : "details (none given: Karnataka assumed)"}; change it if needed.</p>}
      </Panel>

      <Panel title="Terms and conditions" className="mb-4">
        <TermsEditor terms={form.terms} onChange={(t) => set("terms", t)}
          hint="Emechanicz standard terms are filled in. Edit them or add extra terms for this PO."
          onReset={defaults ? () => set("terms", defaults.terms) : undefined} />
        <Field label="Note (optional)" className="mt-4" hint="Printed in the Note row under the items, e.g. scope, location, packing.">
          {(fid) => <Textarea id={fid} rows={2} value={form.notes} onChange={(e) => set("notes", e.target.value)} />}
        </Field>
      </Panel>

      {(error || problems.length > 0) && (
        <div className="space-y-2">
          {error && <ErrorNote message={error} />}
          {problems.length > 0 && <p className="text-sm text-muted">To save: {problems.join("; ")}.</p>}
        </div>
      )}
      <div className="mt-4 flex justify-end gap-2">
        {PdfButton}
        <Button busy={busy === "save"} disabled={problems.length > 0} onClick={save}>Save PO</Button>
      </div>

      {addingVendor && (
        <VendorDialog vendor={null} onClose={() => setAddingVendor(false)}
          onSaved={(v) => {
            const list = [...vendors, v].sort((a, b) => a.name.localeCompare(b.name));
            setVendors(list); pickVendor(v.id, list); setAddingVendor(false); toast(`Added ${v.name}`);
          }} />
      )}
    </div>
  );
}
