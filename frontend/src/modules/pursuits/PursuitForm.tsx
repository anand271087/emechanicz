import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Button, ErrorNote, Field, Input, Modal, PageHeader, Panel, Select, Spinner, Textarea, useToast } from "../../components/ui";
import { api, post, put, uploadFiles } from "../../lib/api";
import { formatSize } from "../customer-pos/cpoLogic";
import { FileDrop } from "../customer-pos/FileDrop";
import type { Currency } from "../../lib/inr";
import { contactsOf, type Customer } from "../../lib/types";
import CustomerForm from "../customers/CustomerForm";
import {
  ENQUIRY_TYPE_LABELS, FILE_KIND_LABELS, SOURCE_LABELS, tooBig,
  type EnquiryType, type FileKind, type Pursuit, type PursuitCustomer, type PursuitOptions, type PursuitSource,
} from "./pursuitLogic";

interface Form {
  title: string;
  customer_id: string;
  prospect_name: string;
  contact_name: string;
  contact_phone: string;
  contact_email: string;
  source: PursuitSource;
  enquiry_type: EnquiryType;
  received_on: string;
  quote_due_on: string;
  owner_name: string;
  est_value: string;
  currency: Currency;
  description: string;
}

const todayIso = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const NEW = "__new";
const ADD = "__add";
const OTHER = "__other";

/** Add a customer enquiry, or change its details. */
export default function PursuitForm() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [form, setForm] = useState<Form | null>(null);
  const [customers, setCustomers] = useState<PursuitOptions["customers"]>([]);
  const [isNew, setIsNew] = useState(false);
  const [hadProspect, setHadProspect] = useState(false);
  const [adding, setAdding] = useState(false);
  const [typedContact, setTypedContact] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [docs, setDocs] = useState<{ file: File; kind: FileKind }[]>([]);

  useEffect(() => {
    (async () => {
      try {
        const opts = await api<PursuitOptions>("/api/v1/pursuits/options");
        setCustomers(opts.customers);
        if (id) {
          const p = await api<Pursuit>(`/api/v1/pursuits/${id}`);
          setIsNew(!p.customer_id);
          setHadProspect(!p.customer_id);
          setForm({
            title: p.title, customer_id: p.customer_id ?? "", prospect_name: p.prospect_name, contact_name: p.contact_name,
            contact_phone: p.contact_phone, contact_email: p.contact_email, source: p.source, enquiry_type: p.enquiry_type ?? "", received_on: p.received_on,
            quote_due_on: p.quote_due_on ?? "", owner_name: p.owner_name, est_value: p.est_value != null ? String(p.est_value) : "",
            currency: p.currency, description: p.description,
          });
        } else {
          setForm({
            title: "", customer_id: "", prospect_name: "", contact_name: "", contact_phone: "", contact_email: "", source: "email", enquiry_type: "",
            received_on: todayIso(), quote_due_on: "", owner_name: "", est_value: "", currency: "INR", description: "",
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
      contact_email: first?.email ?? "" });
  };

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    if (!form.title.trim()) return toast("Say in a few words what the customer wants");
    if (!form.enquiry_type) return toast("Pick the type of work");
    if (!isNew && !form.customer_id) return toast("Pick the customer, or choose New company");
    if (isNew && !form.prospect_name.trim()) return toast("Type the company name");
    const value = form.est_value.trim() ? Number(form.est_value.replace(/,/g, "")) : null;
    if (value !== null && (Number.isNaN(value) || value < 0)) return toast("The estimated value must be a number");
    const body = {
      ...form, customer_id: isNew ? null : form.customer_id, prospect_name: isNew ? form.prospect_name : "",
      quote_due_on: form.quote_due_on || null, est_value: value,
    };
    setBusy(true);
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
      else toast((id ? "Enquiry saved" : `Enquiry ${saved.enq_no} added`) + (docs.length ? ` with ${docs.length} document${docs.length === 1 ? "" : "s"}` : ""));
      navigate(`/pursuits/${saved.id}`);
    } catch (err) {
      toast((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save}>
      <Link to={id ? `/pursuits/${id}` : "/pursuits"} className="text-sm font-medium text-navy hover:underline">← {id ? "Enquiry" : "New Requirement"}</Link>
      <PageHeader title={id ? "Edit enquiry" : "New enquiry"} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Customer">
          <div className="grid gap-3">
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
              <Field label="Company name" hint="Add it to the customer list when they send a PO.">{(fid) => (
                <Input id={fid} value={form.prospect_name} onChange={(e) => set({ prospect_name: e.target.value })} />
              )}</Field>
            )}
            {chosen && (chosen.state || chosen.address) && (
              <p className="-mt-1 text-sm text-muted">{[chosen.address.split("\n").join(", "), chosen.state].filter(Boolean).join(" · ")}</p>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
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
          <div className="grid gap-3">
            <Field label="What do they want?" hint="e.g. Leak test fixture for brake valve, 2 stations">{(fid) => (
              <Input id={fid} value={form.title} onChange={(e) => set({ title: e.target.value })} />
            )}</Field>
            <Field label="Type of work">{(fid) => (
              <Select id={fid} value={form.enquiry_type} onChange={(e) => set({ enquiry_type: e.target.value as EnquiryType })}>
                <option value="">Pick the type…</option>
                {(Object.entries(ENQUIRY_TYPE_LABELS) as [EnquiryType, string][]).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </Select>
            )}</Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Came by">{(fid) => (
                <Select id={fid} value={form.source} onChange={(e) => set({ source: e.target.value as PursuitSource })}>
                  {(Object.entries(SOURCE_LABELS) as [PursuitSource, string][]).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </Select>
              )}</Field>
              <Field label="Handled by" hint={id ? undefined : "Leave empty for you"}>{(fid) => (
                <Input id={fid} value={form.owner_name} onChange={(e) => set({ owner_name: e.target.value })} />
              )}</Field>
              <Field label="Enquiry received on">{(fid) => <Input id={fid} type="date" value={form.received_on} onChange={(e) => set({ received_on: e.target.value })} />}</Field>
              <Field label="Quote due by">{(fid) => <Input id={fid} type="date" value={form.quote_due_on} onChange={(e) => set({ quote_due_on: e.target.value })} />}</Field>
            </div>
            <div className="grid grid-cols-[1fr_6rem] gap-3">
              <Field label="Estimated value (optional)">{(fid) => (
                <Input id={fid} inputMode="decimal" value={form.est_value} onChange={(e) => set({ est_value: e.target.value })} />
              )}</Field>
              <Field label="Currency">{(fid) => (
                <Select id={fid} value={form.currency} onChange={(e) => set({ currency: e.target.value as Currency })}>
                  <option value="INR">INR</option><option value="USD">USD</option>
                </Select>
              )}</Field>
            </div>
            <Field label="Notes (optional)">{(fid) => (
              <Textarea id={fid} rows={3} value={form.description} onChange={(e) => set({ description: e.target.value })} />
            )}</Field>
          </div>
        </Panel>
      </div>
      <Panel title={`Documents${docs.length ? ` (${docs.length})` : ""}`} className="mt-4">
        <p className="mb-3 text-sm text-muted">The customer's enquiry mail, specification, drawings, samples' photos or 3D models.
          {id && " Files already on this enquiry are on its page."}</p>
        {docs.length > 0 && (
          <ul className="mb-3 divide-y divide-line">
            {docs.map((d, i) => (
              <li key={i} className="flex flex-wrap items-center gap-3 py-2">
                <span className="min-w-0 flex-1 truncate font-medium">{d.file.name}
                  <span className="ml-2 text-xs font-normal text-muted">{formatSize(d.file.size)}</span></span>
                <Select aria-label={`Kind of ${d.file.name}`} value={d.kind} className="sm:w-60"
                  onChange={(e) => setDocs(docs.map((x, j) => (j === i ? { ...x, kind: e.target.value as FileKind } : x)))}>
                  {(Object.entries(FILE_KIND_LABELS) as [FileKind, string][]).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </Select>
                <button type="button" aria-label={`Remove ${d.file.name}`} title="Remove"
                  className="grid size-9 place-items-center rounded-md border border-line text-danger hover:bg-danger-soft"
                  onClick={() => setDocs(docs.filter((_, j) => j !== i))}>✕</button>
              </li>
            ))}
          </ul>
        )}
        <FileDrop compact onFiles={(files) => {
          const big = tooBig(files);
          if (big) return toast(big);
          setDocs([...docs, ...files.map((file) => ({ file, kind: "requirement" as FileKind }))]);
        }}>
          <p className="font-semibold text-navy">Upload documents: drop here or click</p>
          <p className="text-xs text-muted">Any type (PDF, Word, Excel, images, CAD, zip) · up to 50 MB each · uploaded when you save</p>
        </FileDrop>
      </Panel>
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
      <div className="mt-4 flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={() => navigate(id ? `/pursuits/${id}` : "/pursuits")}>Cancel</Button>
        <Button type="submit" busy={busy}>{id ? "Save" : "Add enquiry"}</Button>
      </div>
    </form>
  );
}
