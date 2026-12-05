import { useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Button, ErrorNote, Field, Input, PageHeader, Panel, Select, Spinner, Textarea, useToast } from "../../components/ui";
import { api, post, put, uploadFiles } from "../../lib/api";
import type { Customer } from "../../lib/types";
import { fileKind, formatSize, KIND_STYLES } from "../customer-pos/cpoLogic";
import { FileDrop } from "../customer-pos/FileDrop";
import type { CustomerPoOption } from "../purchase-orders/POBuilder";
import type { Vendor } from "../purchase-orders/poLogic";
import VendorPicker from "../purchase-orders/VendorPicker";
import {
  fromParts, newPart, partProblems, partsForApi, tooBigDesign, VP_STATUS_LABELS,
  type EditPart, type VendorProject, type VpStatus,
} from "./vpLogic";

interface Form {
  title: string;
  vendor_id: string;
  description: string;
  customer_id: string;
  customer_po_no: string;
  project_name: string;
  given_on: string;
  due_on: string;
  completed_on: string;
  status: VpStatus;
  parts: EditPart[];
}

const todayIso = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

/** Give work to a vendor, or change it: what, to whom, how many, by when, for which customer, with the designs. */
export default function VPForm() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [params] = useSearchParams();
  const [form, setForm] = useState<Form | null>(null);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [customers, setCustomers] = useState<Pick<Customer, "id" | "company_name">[]>([]);
  const [customerPos, setCustomerPos] = useState<CustomerPoOption[]>([]);
  const [designs, setDesigns] = useState<File[]>([]);
  const [loadError, setLoadError] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const [opts, cs] = await Promise.all([
          api<{ vendors: Vendor[]; customer_pos: CustomerPoOption[] }>("/api/v1/vendor-projects/options"),
          api<Customer[]>("/api/v1/customers").catch(() => [] as Customer[]),
        ]);
        setVendors(opts.vendors);
        setCustomerPos(opts.customer_pos);
        setCustomers(cs);
        if (id) {
          const p = await api<VendorProject>(`/api/v1/vendor-projects/${id}`);
          setForm({
            title: p.title, vendor_id: p.vendor_id, description: p.description, customer_id: p.customer_id ?? "",
            customer_po_no: p.customer_po_no || p.customer_pos?.po_no || "", project_name: p.project_name,
            given_on: p.given_on, due_on: p.due_on ?? "", completed_on: p.completed_on ?? "", status: p.status,
            parts: p.parts.length ? fromParts(p.parts) : [newPart()],
          });
        } else {
          setForm({
            title: "", vendor_id: params.get("vendor_id") ?? "", description: "", customer_id: "", customer_po_no: "",
            project_name: "", given_on: todayIso(), due_on: "", completed_on: "", status: "not_started", parts: [newPart()],
          });
        }
      } catch (e) {
        setLoadError((e as Error).message);
      }
    })();
  }, [id, params]);

  if (loadError) return <ErrorNote message={loadError} />;
  if (!form) return <Spinner />;

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm({ ...form, [k]: v });
  const setPart = (i: number, patch: Partial<EditPart>) => set("parts", form.parts.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const savedPos = customerPos.filter((c) => c.customer_id === form.customer_id);
  const setCustomerPoNo = (no: string) => {
    const hit = savedPos.find((c) => c.po_no.trim().toLowerCase() === no.trim().toLowerCase());
    setForm({ ...form, customer_po_no: no, project_name: hit?.project_name && !form.project_name ? hit.project_name : form.project_name });
  };
  const vendor = vendors.find((v) => v.id === form.vendor_id);

  async function save() {
    if (!form) return;
    const problems = [
      ...(form.title.trim() ? [] : ["Give the project a name"]),
      ...(form.vendor_id ? [] : ["Pick the vendor"]),
      ...(form.given_on ? [] : ["Enter the date the work was given"]),
      ...(form.due_on && form.due_on < form.given_on ? ["The due date is before the date given"] : []),
      ...partProblems(form.parts),
    ];
    setErrors(problems);
    if (problems.length) return;
    setBusy(true);
    try {
      const body = {
        title: form.title.trim(), vendor_id: form.vendor_id, description: form.description,
        customer_id: form.customer_id || null, customer_po_no: form.customer_po_no.trim(), project_name: form.project_name,
        given_on: form.given_on, due_on: form.due_on || null, completed_on: form.completed_on || null, status: form.status,
        parts: partsForApi(form.parts),
      };
      const saved = id ? await put<VendorProject>(`/api/v1/vendor-projects/${id}`, body)
        : await post<VendorProject>("/api/v1/vendor-projects", body);
      if (designs.length) {
        try {
          await uploadFiles(`/api/v1/vendor-projects/${saved.id}/files`, designs);
        } catch (e) {
          toast(`Saved, but the designs didn't upload: ${(e as Error).message}`);
        }
      }
      toast(id ? "Saved" : "Vendor project created");
      navigate(`/subvendor-projects/${saved.id}`);
    } catch (e) {
      setErrors([(e as Error).message]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Link to={id ? `/subvendor-projects/${id}` : "/subvendor-projects"} className="text-sm font-medium text-navy hover:underline">
        ← {id ? "Back to the project" : "Vendor projects"}
      </Link>
      <PageHeader title={id ? "Edit vendor project" : "New vendor project"} actions={<>
        <Button variant="secondary" onClick={() => navigate(id ? `/subvendor-projects/${id}` : "/subvendor-projects")}>Cancel</Button>
        <Button busy={busy} onClick={save}>{id ? "Save changes" : "Create project"}</Button>
      </>} />

      <Panel className="mb-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="What is the work?" hint="e.g. ICT fixture plates machining, Wiring harness for FCT">
            {(fid) => <Input id={fid} value={form.title} autoFocus={!id} onChange={(e) => set("title", e.target.value)} />}
          </Field>
          <Field label="Given to vendor">
            {(fid) => <VendorPicker id={fid} vendors={vendors} value={form.vendor_id} onPick={(v) => set("vendor_id", v)} />}
          </Field>
        </div>
        {vendor && (vendor.specialisation || vendor.location) && (
          <p className="mt-2 text-sm text-muted">{[vendor.specialisation, vendor.location].filter(Boolean).join(" · ")}</p>
        )}
        <Field label="Details for the vendor (optional)" className="mt-3">
          {(fid) => <Textarea id={fid} rows={3} value={form.description} placeholder="Material, finish, tolerances, special instructions…"
            onChange={(e) => set("description", e.target.value)} />}
        </Field>
      </Panel>

      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <Panel title="Timeline">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Given on">
              {(fid) => <Input id={fid} type="date" value={form.given_on} onChange={(e) => set("given_on", e.target.value)} />}
            </Field>
            <Field label="Due on">
              {(fid) => <Input id={fid} type="date" value={form.due_on} min={form.given_on} onChange={(e) => set("due_on", e.target.value)} />}
            </Field>
            <Field label="Status">
              {(fid) => (
                <Select id={fid} value={form.status} onChange={(e) => {
                  const status = e.target.value as VpStatus;
                  setForm({ ...form, status, completed_on: status === "completed" ? form.completed_on || todayIso() : status === "cancelled" ? form.completed_on : "" });
                }}>
                  {(Object.keys(VP_STATUS_LABELS) as VpStatus[]).map((s) => <option key={s} value={s}>{VP_STATUS_LABELS[s]}</option>)}
                </Select>
              )}
            </Field>
            {form.status === "completed" && (
              <Field label="Completed on">
                {(fid) => <Input id={fid} type="date" value={form.completed_on} onChange={(e) => set("completed_on", e.target.value)} />}
              </Field>
            )}
          </div>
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
              {(fid) => <Input id={fid} value={form.customer_po_no} list="vp-customer-pos" disabled={!form.customer_id}
                placeholder={form.customer_id ? "Their PO number" : "Pick the customer first"} onChange={(e) => setCustomerPoNo(e.target.value)} />}
            </Field>
            <Field label="Project name">
              {(fid) => <Input id={fid} value={form.project_name} onChange={(e) => set("project_name", e.target.value)} />}
            </Field>
          </div>
          <datalist id="vp-customer-pos">{savedPos.map((c) => <option key={c.id} value={c.po_no}>{c.project_name}</option>)}</datalist>
        </Panel>
      </div>

      <Panel title="Parts and quantities" className="mb-4">
        <div className="hidden grid-cols-[1.5rem_1fr_9rem_6rem_5rem_6rem_2.25rem] gap-2 px-1 pb-1 text-sm font-semibold text-navy md:grid">
          <span>#</span><span>Description</span><span>Part / drawing no</span><span className="text-right">Qty</span><span>Unit</span>
          <span className="text-right">Delivered</span><span />
        </div>
        <ul className="space-y-2">
          {form.parts.map((p, i) => (
            <li key={p.key} className="grid grid-cols-2 gap-2 rounded-md border border-line p-2 md:grid-cols-[1.5rem_1fr_9rem_6rem_5rem_6rem_2.25rem] md:items-start md:border-0 md:p-0">
              <span className="col-span-2 pt-2 text-sm text-muted md:col-span-1">{i + 1}</span>
              <Input aria-label={`Part ${i + 1} description`} className="col-span-2 md:col-span-1" placeholder="Part description"
                value={p.description} onChange={(e) => setPart(i, { description: e.target.value })} />
              <Input aria-label={`Part ${i + 1} part number`} placeholder="Part / drawing no" value={p.part_no}
                onChange={(e) => setPart(i, { part_no: e.target.value })} />
              <Input aria-label={`Part ${i + 1} quantity`} inputMode="decimal" className="text-right" placeholder="Qty" value={p.qty}
                onChange={(e) => setPart(i, { qty: e.target.value })} />
              <Input aria-label={`Part ${i + 1} unit`} value={p.unit} onChange={(e) => setPart(i, { unit: e.target.value })} />
              <Input aria-label={`Part ${i + 1} delivered`} inputMode="decimal" className="text-right" placeholder="0" value={p.delivered_qty}
                onChange={(e) => setPart(i, { delivered_qty: e.target.value })} />
              <button type="button" aria-label={`Remove part ${i + 1}`} disabled={form.parts.length === 1}
                onClick={() => set("parts", form.parts.filter((_, j) => j !== i))}
                className="grid size-9 place-items-center justify-self-end rounded-md border border-line text-danger hover:bg-danger-soft disabled:opacity-40">✕</button>
            </li>
          ))}
        </ul>
        <Button variant="secondary" className="mt-3" onClick={() => set("parts", [...form.parts, newPart()])}>Add part</Button>
      </Panel>

      {!id && (
        <Panel title="Designs" className="mb-4">
          {designs.length > 0 && (
            <ul className="mb-3 divide-y divide-line">
              {designs.map((f, i) => (
                <li key={`${f.name}-${i}`} className="flex items-center gap-3 py-2 text-sm">
                  <span className={`w-12 rounded-md px-1 py-1 text-center text-[11px] font-bold ${KIND_STYLES[fileKind(f.name)] ?? "bg-paper text-muted"}`}>{fileKind(f.name)}</span>
                  <span className="min-w-0 flex-1 truncate">{f.name} <span className="text-muted">· {formatSize(f.size)}</span></span>
                  <button type="button" className="text-danger hover:underline" onClick={() => setDesigns(designs.filter((_, j) => j !== i))}>Remove</button>
                </li>
              ))}
            </ul>
          )}
          <FileDrop compact onFiles={(f) => { const big = tooBigDesign(f); if (big) setErrors([big]); else setDesigns([...designs, ...f]); }}>
            <p className="font-semibold text-navy">Drop the design files here, or click to choose</p>
            <p className="text-xs text-muted">Drawings, PDF, CAD (STEP, DWG…), images or zips · up to 50 MB each · uploaded when you create the project</p>
          </FileDrop>
        </Panel>
      )}

      {errors.length > 0 && (
        <div role="alert" className="mb-4 space-y-1 rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
          {errors.map((m) => <p key={m}>{m}</p>)}
        </div>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={() => navigate(id ? `/subvendor-projects/${id}` : "/subvendor-projects")}>Cancel</Button>
        <Button busy={busy} onClick={save}>{id ? "Save changes" : "Create project"}</Button>
      </div>
    </>
  );
}
