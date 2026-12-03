import { Fragment, useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Button, ErrorNote, Field, Input, PageHeader, Panel, Select, Spinner, Textarea, useToast } from "../../components/ui";
import { api, ApiError, post, put } from "../../lib/api";
import { formatINR, formatMoney } from "../../lib/inr";
import TermsEditor from "../quotations/TermsEditor";
import type { Customer } from "../../lib/types";
import {
  fromPoItems, itemProblems, itemsForApi, lineTotal, newItem, num, poTotals, suggestTaxSplit,
  type EditItem, type PoDefaults, type PurchaseOrder, type TaxSplit, type Vendor,
} from "./poLogic";
import { VendorDialog } from "./Vendors";

interface QuoteOption { id: string; ref_no: string; customer: string }
export interface CustomerPoOption { id: string; po_no: string; project_name: string; customer_id: string | null; customer: string; status: string }

interface Form {
  po_no: string;
  po_date: string;
  vendor_id: string;
  quote_id: string;
  customer_id: string;
  project_name: string;
  customer_po_id: string;
  payment_terms: string;
  tax_split: TaxSplit;
  reference: string;
  delivery_address: string;
  delivery_date: string;
  gst_percent: string;
  terms: string[];
  notes: string;
  items: EditItem[];
}

const todayIso = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

/** Create a PO, or edit a draft / approved one (an approved PO goes back to draft when saved). */
export default function POBuilder() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [params] = useSearchParams();
  const fromCustomerPo = params.get("customer_po_id") ?? "";
  const [form, setForm] = useState<Form | null>(null);
  const [existing, setExisting] = useState<PurchaseOrder | null>(null);
  const [defaults, setDefaults] = useState<PoDefaults | null>(null);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [quotes, setQuotes] = useState<QuoteOption[]>([]);
  const [customers, setCustomers] = useState<Pick<Customer, "id" | "company_name">[]>([]);
  const [customerPos, setCustomerPos] = useState<CustomerPoOption[]>([]);
  const [ourGstin, setOurGstin] = useState("");
  const [addingVendor, setAddingVendor] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const [vs, qs, settings, cs, cpos] = await Promise.all([
          api<Vendor[]>("/api/v1/vendors"),
          api<QuoteOption[]>("/api/v1/purchase-orders/quote-options"),
          api<Record<string, unknown>>("/api/v1/settings"),
          api<Customer[]>("/api/v1/customers"),
          api<CustomerPoOption[]>("/api/v1/purchase-orders/customer-po-options"),
        ]);
        setVendors(vs);
        setQuotes(qs);
        setCustomers(cs);
        setCustomerPos(cpos);
        setOurGstin(((settings.company as { gst_no?: string } | undefined)?.gst_no) ?? "");
        const d = (settings.po_defaults as PoDefaults | undefined) ?? { gst_percent: 18, delivery_address: "", terms: [] };
        setDefaults(d);
        if (id) {
          const po = await api<PurchaseOrder>(`/api/v1/purchase-orders/${id}`);
          setExisting(po);
          setForm({
            po_no: po.po_no, po_date: po.po_date, vendor_id: po.vendor_id, quote_id: po.quote_id ?? "",
            customer_id: po.customer_id ?? "", project_name: po.project_name ?? "", customer_po_id: po.customer_po_id ?? "",
            payment_terms: po.payment_terms ?? "", tax_split: po.tax_split ?? "cgst_sgst",
            reference: po.reference, delivery_address: po.delivery_address, delivery_date: po.delivery_date ?? "",
            gst_percent: String(po.gst_percent), terms: po.terms, notes: po.notes, items: fromPoItems(po.items),
          });
        } else {
          const { po_no } = await api<{ po_no: string }>("/api/v1/purchase-orders/next-no");
          const cpo = cpos.find((c) => c.id === fromCustomerPo);
          setForm({
            po_no, po_date: todayIso(), vendor_id: "", quote_id: "", customer_id: cpo?.customer_id ?? "",
            project_name: cpo?.project_name ?? "", customer_po_id: cpo?.id ?? "",
            payment_terms: "", tax_split: "cgst_sgst", reference: "", delivery_address: d.delivery_address,
            delivery_date: "", gst_percent: String(d.gst_percent), terms: d.terms, notes: "", items: [newItem()],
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
  const problems = [
    ...(!form.vendor_id ? ["Pick a vendor"] : []),
    ...(!form.po_no.trim() ? ["Enter a PO number"] : []),
    ...(gst === null || gst < 0 || gst > 100 ? ["GST % must be between 0 and 100"] : []),
    ...itemProblems(form.items),
  ];
  const vendor = vendors.find((v) => v.id === form.vendor_id);
  // Picking a vendor fills in its payment terms and the GST split for its state.
  const pickVendor = (vid: string) => {
    const v = vendors.find((x) => x.id === vid);
    setForm({ ...form, vendor_id: vid, payment_terms: form.payment_terms || v?.payment_terms || "",
      tax_split: v ? suggestTaxSplit(v.gstin, ourGstin) : form.tax_split });
  };
  // Picking a customer PO fills in its customer and project.
  const pickCustomerPo = (cid: string) => {
    const c = customerPos.find((x) => x.id === cid);
    setForm({ ...form, customer_po_id: cid, customer_id: c?.customer_id ?? form.customer_id,
      project_name: c?.project_name || form.project_name });
  };
  const posForCustomer = customerPos.filter((c) => !form.customer_id || c.customer_id === form.customer_id);
  const projects = [...new Set(customerPos.filter((c) => c.customer_id === form.customer_id && c.project_name)
    .map((c) => c.project_name))];

  async function save() {
    if (!form) return;
    setBusy(true);
    setError("");
    const body = {
      po_no: form.po_no.trim(), po_date: form.po_date, vendor_id: form.vendor_id, quote_id: form.quote_id || null,
      customer_id: form.customer_id || null, project_name: form.project_name, customer_po_id: form.customer_po_id || null,
      payment_terms: form.payment_terms, tax_split: form.tax_split,
      reference: form.reference, delivery_address: form.delivery_address, delivery_date: form.delivery_date || null,
      gst_percent: gst ?? 0, terms: form.terms, notes: form.notes, items: itemsForApi(form.items),
    };
    try {
      const po = id ? await put<PurchaseOrder>(`/api/v1/purchase-orders/${id}`, body) : await post<PurchaseOrder>("/api/v1/purchase-orders", body);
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
      setBusy(false);
    }
  }

  return (
    <div>
      <PageHeader title={id ? `Edit ${existing?.po_no}` : "New purchase order"} actions={<>
        <Button variant="secondary" onClick={() => navigate(id ? `/purchase-orders/${id}` : "/purchase-orders")}>Cancel</Button>
        <Button busy={busy} disabled={problems.length > 0} onClick={save}>Save PO</Button>
      </>} />

      {existing?.status === "approved" && (
        <p className="mb-4 rounded-md border border-draft/30 bg-draft-soft px-3 py-2 text-sm text-draft">
          This PO is approved. Saving changes sends it back to draft, and an admin must approve it again.
        </p>
      )}

      <Panel title="Order" className="mb-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Vendor" className="lg:col-span-2">
            {(fid) => (
              <div className="flex gap-2">
                <Select id={fid} value={form.vendor_id} onChange={(e) => pickVendor(e.target.value)}>
                  <option value="">Pick a vendor…</option>
                  {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                </Select>
                <Button type="button" variant="secondary" onClick={() => setAddingVendor(true)} className="shrink-0">New vendor</Button>
              </div>
            )}
          </Field>
          <Field label="PO number" hint="Suggested automatically; you can change it.">
            {(fid) => <Input id={fid} value={form.po_no} onChange={(e) => set("po_no", e.target.value)} />}
          </Field>
          <Field label="PO date">
            {(fid) => <Input id={fid} type="date" value={form.po_date} onChange={(e) => set("po_date", e.target.value)} />}
          </Field>
          <Field label="Delivery by (optional)">
            {(fid) => <Input id={fid} type="date" value={form.delivery_date} onChange={(e) => set("delivery_date", e.target.value)} />}
          </Field>
          <Field label="Payment terms" hint="Printed at the bottom, e.g. 30days.">
            {(fid) => <Input id={fid} value={form.payment_terms} onChange={(e) => set("payment_terms", e.target.value)} />}
          </Field>
          <Field label="Vendor quote / reference (optional)" hint="Printed in the Note row." className="sm:col-span-2">
            {(fid) => <Input id={fid} value={form.reference} onChange={(e) => set("reference", e.target.value)} />}
          </Field>
          <Field label="Deliver to (optional)" hint="Only if different from our billing address; printed in the Note row." className="sm:col-span-2 lg:col-span-3">
            {(fid) => <Textarea id={fid} rows={2} value={form.delivery_address} onChange={(e) => set("delivery_address", e.target.value)} />}
          </Field>
        </div>
        {vendor && !vendor.email && (
          <p className="mt-2 text-sm text-muted">{vendor.name} has no email address yet; add one to email the PO.</p>
        )}
      </Panel>

      <Panel title="For which customer" className="mb-4">
        <p className="mb-3 text-sm text-muted">Not printed on the PO. Used to total what we buy for each customer, project and customer PO.</p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Customer">
            {(fid) => (
              <Select id={fid} value={form.customer_id}
                onChange={(e) => setForm({ ...form, customer_id: e.target.value,
                  customer_po_id: customerPos.find((c) => c.id === form.customer_po_id)?.customer_id === e.target.value ? form.customer_po_id : "" })}>
                <option value="">Not for a customer (own use)</option>
                {customers.map((c) => <option key={c.id} value={c.id}>{c.company_name}</option>)}
              </Select>
            )}
          </Field>
          <Field label="Customer PO">
            {(fid) => (
              <Select id={fid} value={form.customer_po_id} onChange={(e) => pickCustomerPo(e.target.value)}>
                <option value="">{posForCustomer.length ? "Pick a customer PO…" : "None saved yet"}</option>
                {posForCustomer.map((c) => (
                  <option key={c.id} value={c.id}>{c.po_no}{c.project_name ? ` · ${c.project_name}` : ""}{form.customer_id ? "" : ` (${c.customer})`}</option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Project name">
            {(fid) => <Input id={fid} value={form.project_name} list="po-projects" placeholder="e.g. Universal fixture"
              onChange={(e) => set("project_name", e.target.value)} />}
          </Field>
          <Field label="Quotation (optional)">
            {(fid) => (
              <Select id={fid} value={form.quote_id} onChange={(e) => set("quote_id", e.target.value)}>
                <option value="">Not linked</option>
                {quotes.map((q) => <option key={q.id} value={q.id}>{q.ref_no}{q.customer ? `, ${q.customer}` : ""}</option>)}
              </Select>
            )}
          </Field>
        </div>
        <datalist id="po-projects">{projects.map((p) => <option key={p} value={p} />)}</datalist>
      </Panel>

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
          <dl className="grid min-w-64 grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1">
            <dt className="text-muted">Sub total</dt><dd className="text-right tabular-nums">{formatMoney(totals.subtotal)}</dd>
            <dt className="flex items-center gap-2 text-muted">GST
              <Input aria-label="GST %" inputMode="decimal" value={form.gst_percent} onChange={(e) => set("gst_percent", e.target.value)}
                className="!w-16 !py-1 text-right" />%
              <Select aria-label="GST type" value={form.tax_split} onChange={(e) => set("tax_split", e.target.value as TaxSplit)}
                className="!w-auto !py-1 text-sm">
                <option value="cgst_sgst">CGST + SGST</option>
                <option value="igst">IGST</option>
              </Select></dt>
            <dd />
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
      </Panel>

      <Panel title="Terms and notes" className="mb-4">
        <TermsEditor terms={form.terms} onChange={(t) => set("terms", t)} hint="Printed on the PO."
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
      <div className="mt-4 flex justify-end">
        <Button busy={busy} disabled={problems.length > 0} onClick={save}>Save PO</Button>
      </div>

      {addingVendor && (
        <VendorDialog vendor={null} onClose={() => setAddingVendor(false)}
          onSaved={(v) => { setVendors([...vendors, v].sort((a, b) => a.name.localeCompare(b.name))); set("vendor_id", v.id); setAddingVendor(false); toast(`Added ${v.name}`); }} />
      )}
    </div>
  );
}
