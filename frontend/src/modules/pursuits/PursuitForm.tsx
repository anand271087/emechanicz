import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Button, ErrorNote, Field, Input, Modal, Panel, Select, Spinner, Textarea, useToast } from "../../components/ui";
import { api, post, put, uploadFiles } from "../../lib/api";
import { formatSize } from "../customer-pos/cpoLogic";
import { UPLOAD_ICON } from "../customer-pos/FileDrop";
import type { Currency } from "../../lib/inr";
import { contactsOf, type Customer } from "../../lib/types";
import CustomerForm from "../customers/CustomerForm";
import AddressLookup from "../customers/AddressLookup";
import RegionField from "../customers/RegionField";
import { regionFromGst } from "../../lib/states";
import {
  ENQUIRY_TYPE_LABELS, FILE_KIND_LABELS, SOURCE_LABELS, tooBig,
  type EnquiryType, type FileKind, type Pursuit, type PursuitCustomer, type PursuitOptions, type PursuitSource, type PursuitStatus,
} from "./pursuitLogic";

interface Form {
  title: string;
  customer_id: string;
  prospect_name: string;
  contact_name: string;
  contact_phone: string;
  contact_email: string;
  address: string;
  region: string;
  source: PursuitSource;
  enquiry_type: EnquiryType;
  received_on: string;
  quote_due_on: string;
  owner_name: string;
  est_value: string;
  currency: Currency;
  description: string;
  status: PursuitStatus | "given";
  outcome_note: string;
}

const todayIso = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const NEW = "__new";
const ADD = "__add";
const OTHER = "__other";

/** Add a customer enquiry, or change its details. On its own page, or inside the enquiry page's
 * edit pop-up (`editId` + `onDone`, called with the saved enquiry, or nothing on Cancel). */
export default function PursuitForm({ editId, onDone }: { editId?: string; onDone?: (saved?: Pursuit) => void } = {}) {
  const params = useParams();
  const id = editId ?? params.id;
  const navigate = useNavigate();
  const toast = useToast();
  const [form, setForm] = useState<Form | null>(null);
  const [quoteId, setQuoteId] = useState<string | null>(null);
  const [customers, setCustomers] = useState<PursuitOptions["customers"]>([]);
  const [staff, setStaff] = useState<string[]>([]);
  const [isNew, setIsNew] = useState(false);
  const [hadProspect, setHadProspect] = useState(false);
  const [adding, setAdding] = useState(false);
  const [typedContact, setTypedContact] = useState(false);
  const [regionKey, setRegionKey] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [docs, setDocs] = useState<{ file: File; kind: FileKind }[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const docInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    (async () => {
      try {
        const opts = await api<PursuitOptions>("/api/v1/pursuits/options");
        setCustomers(opts.customers);
        setStaff(opts.people ?? []);
        if (id) {
          const p = await api<Pursuit>(`/api/v1/pursuits/${id}`);
          setQuoteId(p.quote_id);
          setIsNew(!p.customer_id);
          setHadProspect(!p.customer_id);
          setForm({
            title: p.title, customer_id: p.customer_id ?? "", prospect_name: p.prospect_name, contact_name: p.contact_name,
            contact_phone: p.contact_phone, contact_email: p.contact_email, address: p.address ?? "", region: p.region ?? "", source: p.source, enquiry_type: p.enquiry_type ?? "", received_on: p.received_on,
            quote_due_on: p.quote_due_on ?? "", owner_name: p.owner_name, est_value: p.est_value != null ? String(p.est_value) : "",
            currency: p.currency, description: p.description, status: p.status === "open" && p.steps.find((s) => s.key === "quote")?.status === "done" ? "given" : p.status, outcome_note: p.outcome_note ?? "",
          });
        } else {
          setForm({
            title: "", customer_id: "", prospect_name: "", contact_name: "", contact_phone: "", contact_email: "", address: "", region: "", source: "email", enquiry_type: "",
            received_on: todayIso(), quote_due_on: "", owner_name: opts.me ?? "", est_value: "", currency: "INR", description: "",
            status: "open", outcome_note: "",
          });
        }
      } catch (e) {
        setLoadError((e as Error).message);
      }
    })();
  }, [id]);

  if (loadError) return <ErrorNote message={loadError} />;
  if (!form) return <Spinner />;
  const set = (patch: Partial<Form>) => setForm({ ...form, ...patch });
  const chosen = customers.find((c) => c.id === form.customer_id);
  const people = chosen ? contactsOf(chosen) : [];
  const pickedIdx = people.findIndex((x) => x.name === form.contact_name);
  /** Picking a customer fills the contact from its main person. */
  const pickCustomer = (c: PursuitCustomer | undefined, extra: Partial<Form> = {}) => {
    const first = c ? contactsOf(c)[0] : undefined;
    setTypedContact(false);
    setForm({ ...form, ...extra, customer_id: c?.id ?? "", contact_name: first?.name ?? "", contact_phone: first?.phone ?? "",
      contact_email: first?.email ?? "", address: c?.address ?? "", region: c?.state || regionFromGst(c?.gst_no ?? "") });
  };

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    if (!form.enquiry_type) return toast("Pick what they want");
    if (form.enquiry_type === "other" && !form.title.trim()) return toast("Write what they want");
    if ((form.status === "lost" || form.status === "dropped") && !form.outcome_note.trim()) return toast("Write the reason");
    if (!isNew && !form.customer_id) return toast("Pick the customer, or choose New company");
    if (isNew && !form.prospect_name.trim()) return toast("Type the company name");
    const value = form.est_value.trim() ? Number(form.est_value.replace(/,/g, "")) : null;
    if (value !== null && (Number.isNaN(value) || value < 0)) return toast("The estimated value must be a number");
    const body = {
      ...form, title: form.enquiry_type === "other" ? form.title.trim() : ENQUIRY_TYPE_LABELS[form.enquiry_type as Exclude<EnquiryType, "">],
      customer_id: isNew ? null : form.customer_id, prospect_name: isNew ? form.prospect_name : "",
      quote_due_on: form.quote_due_on || null, est_value: value, status: form.status === "won" ? null : form.status,
    };
    setBusy(true);
    const before = quoteId;
    try {
      const saved = id ? await put<Pursuit>(`/api/v1/pursuits/${id}`, body) : await post<Pursuit>("/api/v1/pursuits", body);
      // Documents go up after the enquiry is saved, one call per kind.
      let failed = "";
      for (const k of [...new Set(docs.map((d) => d.kind))]) {
        try {
          await uploadFiles(`/api/v1/pursuits/${saved.id}/files?kind=${k}`, docs.filter((d) => d.kind === k).map((d) => d.file));
        } catch (err) {
          failed = (err as Error).message;
        }
      }
      if (failed) toast(`Saved, but some documents did not upload: ${failed}`);
      else {
        const newQuote = saved.quotes && saved.quotes.id !== before ? ` · draft quotation ${saved.quotes.ref_no} added to Quotations` : "";
        toast((id ? "Enquiry saved" : `Enquiry ${saved.enq_no} added`) + (docs.length ? ` with ${docs.length} document${docs.length === 1 ? "" : "s"}` : "") + newQuote);
      }
      // A new enquiry goes back to the New Requirement list, picked out there; an edit returns to its page.
      if (onDone) onDone(saved);
      else if (id) navigate(`/pursuits/${saved.id}`);
      else navigate("/pursuits", { state: { added: saved.id, show: saved.status } });
    } catch (err) {
      toast((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const addDocs = (files: File[]) => {
    const big = tooBig(files);
    if (big) return toast(big);
    setDocs([...docs, ...files.map((file) => ({ file, kind: "requirement" as FileKind }))]);
  };
  const cancel = () => (onDone ? onDone() : navigate(id ? `/pursuits/${id}` : "/pursuits"));

  return (
    <form onSubmit={save}>
      <div className={`mb-3 flex flex-wrap justify-between gap-3 ${onDone ? "items-center sticky top-0 z-10 -mx-5 -mt-4 border-b border-line bg-white px-5 py-3" : "items-end"}`}>
        {onDone ? <h2 className="text-lg font-semibold text-navy">Edit enquiry</h2> : <div>
          <Link to={id ? `/pursuits/${id}` : "/pursuits"} className="text-sm font-medium text-navy hover:underline">← {id ? "Enquiry" : "New Requirement"}</Link>
          <h1 className="text-2xl font-bold leading-tight text-navy">{id ? "Edit enquiry" : "New enquiry"}</h1>
        </div>}
        <div className="flex gap-2">
          <Button type="button" variant="secondary" onClick={cancel}>Cancel</Button>
          <Button type="submit" busy={busy}>Save</Button>
        </div>
      </div>

      {/* Documents: a slim strip you can drop files on; each file gets a kind before saving. */}
      <section aria-label="Documents"
        onDragOver={(e) => { e.preventDefault(); setDragOver(true); }} onDragLeave={() => setDragOver(false)}
        onDrop={(e) => { e.preventDefault(); setDragOver(false); if (e.dataTransfer.files.length) addDocs([...e.dataTransfer.files]); }}
        className={`mb-3 flex flex-wrap items-center gap-2 rounded-lg border-2 border-dashed px-3 py-2 ${dragOver ? "border-navy bg-fixture-soft" : "border-line bg-white"}`}>
        <span className="font-semibold text-navy">Documents</span>
        {docs.length === 0 && <span className="text-sm text-muted">Enquiry mail, specification, drawings, photos or 3D models · pick several at once (Ctrl / ⌘ + click) or drop them here · any type, 50 MB each{id ? " · files already added are on the enquiry page" : ""}</span>}
        {docs.map((d, i) => (
          <span key={i} className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-line bg-paper py-0.5 pr-1 pl-2 text-sm">
            <span className="max-w-48 truncate font-medium" title={`${d.file.name} · ${formatSize(d.file.size)}`}>{d.file.name}</span>
            <select aria-label={`Kind of ${d.file.name}`} value={d.kind} className="rounded border border-line bg-white px-1 py-0.5 text-xs"
              onChange={(e) => setDocs(docs.map((x, j) => (j === i ? { ...x, kind: e.target.value as FileKind } : x)))}>
              {(Object.entries(FILE_KIND_LABELS) as [FileKind, string][]).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
            <button type="button" aria-label={`Remove ${d.file.name}`} title="Remove" className="px-1 text-danger"
              onClick={() => setDocs(docs.filter((_, j) => j !== i))}>✕</button>
          </span>
        ))}
        <span className="flex-1" />
        <Button type="button" variant="secondary" onClick={() => docInput.current?.click()}>
          <span className="inline-flex items-center gap-1.5">{UPLOAD_ICON}Upload documents</span>
        </Button>
        <input ref={docInput} type="file" multiple hidden
          onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ""; if (f.length) addDocs(f); }} />
      </section>

      <div className="grid gap-3 lg:grid-cols-[2fr_3fr]">
        <Panel title="Customer">
          <div className="grid gap-2.5">
            <Field label="Customer">{(fid) => (
              <Select id={fid} value={isNew ? NEW : form.customer_id} onChange={(e) => {
                const v = e.target.value;
                if (v === ADD) return setAdding(true);
                setIsNew(v === NEW);
                pickCustomer(v === NEW ? undefined : customers.find((c) => c.id === v));
              }}>
                <option value="">Pick the customer…</option>
                <option value={ADD}>+ Add a new customer…</option>
                {hadProspect && <option value={NEW}>Typed company (not in the customer list)</option>}
                {customers.map((c) => <option key={c.id} value={c.id}>{c.company_name}</option>)}
              </Select>
            )}</Field>
            {isNew && (
              <Field label="Company name">{(fid) => (
                <Input id={fid} value={form.prospect_name} onChange={(e) => set({ prospect_name: e.target.value })} />
              )}</Field>
            )}
            {chosen?.state ? (
              <Field label="Region">{(fid) => (
                <Select id={fid} value={chosen.state} onChange={() => {}} title="The region saved for this customer">
                  <option value={chosen.state}>{chosen.state}</option>
                </Select>
              )}</Field>
            ) : (
              <RegionField key={`${form.customer_id || "none"}-${regionKey}`} value={form.region} onChange={(region) => set({ region })} />
            )}
            <div>
              <div className="mb-1 flex items-baseline justify-between gap-2">
                <label htmlFor="enq-address" className="text-sm font-medium text-muted">Address</label>
                <AddressLookup initial={chosen?.company_name ?? form.prospect_name} onPick={(a) => {
                  set(chosen?.state ? { address: a.address } : { address: a.address, region: a.region });
                  setRegionKey((k) => k + 1);
                }} />
              </div>
              <Textarea id="enq-address" rows={2} value={form.address} placeholder={chosen ? "" : "Filled from the customer, or use Find on web"}
                onChange={(e) => set({ address: e.target.value })} />
            </div>
            <div className="grid gap-2.5 sm:grid-cols-2">
              <Field label="Contact person">{(fid) => people.length > 0 && !typedContact ? (
                <Select id={fid} value={pickedIdx >= 0 ? String(pickedIdx) : form.contact_name ? OTHER : ""} onChange={(e) => {
                  if (e.target.value === OTHER) { setTypedContact(true); return set({ contact_name: "", contact_phone: "", contact_email: "" }); }
                  const x = people[Number(e.target.value)];
                  set({ contact_name: x?.name ?? "", contact_phone: x?.phone ?? "", contact_email: x?.email ?? "" });
                }}>
                  {pickedIdx < 0 && !form.contact_name && <option value="">Pick a person…</option>}
                  {people.map((x, i) => <option key={i} value={i}>{x.name || "(no name)"}{x.designation ? ` · ${x.designation}` : ""}</option>)}
                  {pickedIdx < 0 && form.contact_name && <option value={OTHER}>{form.contact_name}</option>}
                  <option value={OTHER}>Someone else…</option>
                </Select>
              ) : (
                <Input id={fid} value={form.contact_name} onChange={(e) => set({ contact_name: e.target.value })} />
              )}</Field>
              <Field label="Phone">{(fid) => <Input id={fid} type="tel" value={form.contact_phone} onChange={(e) => set({ contact_phone: e.target.value })} />}</Field>
            </div>
            <Field label="Email">{(fid) => <Input id={fid} type="email" value={form.contact_email} onChange={(e) => set({ contact_email: e.target.value })} />}</Field>
          </div>
        </Panel>

        <Panel title="Enquiry">
          <div className="grid gap-2.5 sm:grid-cols-2">
            <Field label="What do they want?" className={form.enquiry_type === "other" ? "" : "sm:col-span-2"}>{(fid) => (
              <Select id={fid} value={form.enquiry_type} onChange={(e) => set({ enquiry_type: e.target.value as EnquiryType, title: e.target.value === "other" ? form.title : "" })}>
                <option value="">Pick…</option>
                {(Object.entries(ENQUIRY_TYPE_LABELS) as [EnquiryType, string][]).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </Select>
            )}</Field>
            {form.enquiry_type === "other" && (
              <Field label="What exactly?">{(fid) => (
                <Input id={fid} value={form.title} autoFocus placeholder="e.g. Calibration of test bench" onChange={(e) => set({ title: e.target.value })} />
              )}</Field>
            )}
            <Field label="Came by">{(fid) => (
              <Select id={fid} value={form.source} onChange={(e) => set({ source: e.target.value as PursuitSource })}>
                {(Object.entries(SOURCE_LABELS) as [PursuitSource, string][]).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </Select>
            )}</Field>
            <Field label="Handled from ETS">{(fid) => (
              <Select id={fid} value={form.owner_name} onChange={(e) => set({ owner_name: e.target.value })}>
                <option value="">Pick a person</option>
                {[...(form.owner_name && !staff.includes(form.owner_name) ? [form.owner_name] : []), ...staff].map((n) => <option key={n} value={n}>{n}</option>)}
              </Select>
            )}</Field>
            <Field label="Enquiry received on">{(fid) => <Input id={fid} type="date" value={form.received_on} onChange={(e) => set({ received_on: e.target.value })} />}</Field>
            <Field label="Quote due by">{(fid) => <Input id={fid} type="date" value={form.quote_due_on} onChange={(e) => set({ quote_due_on: e.target.value })} />}</Field>
            <div className="grid grid-cols-[1fr_5.5rem] gap-2.5">
              <Field label="Target value (if any)">{(fid) => (
                <Input id={fid} inputMode="decimal" value={form.est_value} onChange={(e) => set({ est_value: e.target.value })} />
              )}</Field>
              <Field label="Currency">{(fid) => (
                <Select id={fid} value={form.currency} onChange={(e) => set({ currency: e.target.value as Currency })}>
                  <option value="INR">INR</option><option value="USD">USD</option>
                </Select>
              )}</Field>
            </div>
            <Field label="Status">{(fid) => (
              <Select id={fid} value={form.status} disabled={form.status === "won"}
                onChange={(e) => set({ status: e.target.value as PursuitStatus | "given" })}>
                <option value="open">Quotation in progress</option>
                <option value="given">Quotation given</option>
                <option value="lost">Lost</option>
                <option value="dropped">Not pursued</option>
                {form.status === "won" && <option value="won">Won</option>}
              </Select>
            )}</Field>
            {(form.status === "lost" || form.status === "dropped") && (
              <Field label={form.status === "lost" ? "Why was it lost?" : "Why not pursued?"} className="sm:col-span-2">{(fid) => (
                <Input id={fid} value={form.outcome_note} placeholder={form.status === "lost" ? "e.g. Price higher than competitor" : "e.g. Outside our field"}
                  onChange={(e) => set({ outcome_note: e.target.value })} />
              )}</Field>
            )}
            <Field label="Notes (optional)" className="sm:col-span-2">{(fid) => (
              <Textarea id={fid} rows={1} value={form.description} onChange={(e) => set({ description: e.target.value })} />
            )}</Field>
          </div>
        </Panel>
      </div>
      <Modal open={adding} onClose={() => setAdding(false)} title="Add a new customer">
        {adding && (
          <CustomerForm onCancel={() => setAdding(false)} onSaved={(c: Customer) => {
            const added: PursuitCustomer = { ...c, state: c.state ?? "", contacts: c.contacts ?? [] };
            setCustomers([...customers, added].sort((a, b) => a.company_name.localeCompare(b.company_name)));
            setIsNew(false);
            setAdding(false);
            pickCustomer(added);
            toast(`Added ${c.company_name} to the customer list`);
          }} />
        )}
      </Modal>
    </form>
  );
}
