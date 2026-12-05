import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Button, ErrorNote, Field, Input, PageHeader, Panel, Select, Spinner, Textarea } from "../../components/ui";
import { api, post, put } from "../../lib/api";
import {
  STATUS_LABELS, TYPE_LABELS, type Project, type ProjectOptions, type ProjectStatus, type ProjectType,
} from "./projLogic";

interface Item { key: string; description: string; qty: string; unit: string; delivered_qty: string }
interface Form {
  title: string; customer_id: string; customer_po_no: string; po_date: string; amount: string; currency: "INR" | "USD";
  project_type: ProjectType; status: ProjectStatus; start_on: string; due_on: string; completed_on: string; remarks: string;
  items: Item[];
}

let n = 0;
const newItem = (): Item => ({ key: `i${++n}`, description: "", qty: "1", unit: "Nos", delivered_qty: "0" });
const todayIso = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const num = (s: string) => (s.trim() === "" ? null : Number(s));

/** Create or change a project's details and products. Stages and people are set on the project page. */
export default function ProjectForm() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [form, setForm] = useState<Form | null>(null);
  const [options, setOptions] = useState<ProjectOptions | null>(null);
  const [loadError, setLoadError] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const opts = await api<ProjectOptions>("/api/v1/projects/options");
        setOptions(opts);
        if (id) {
          const p = await api<Project>(`/api/v1/projects/${id}`);
          setForm({
            title: p.title, customer_id: p.customer_id ?? "", customer_po_no: p.customer_po_no, po_date: p.po_date ?? "",
            amount: p.amount == null ? "" : String(p.amount), currency: p.currency, project_type: p.project_type, status: p.status,
            start_on: p.start_on ?? "", due_on: p.due_on ?? "", completed_on: p.completed_on ?? "", remarks: p.remarks,
            items: p.items.length ? p.items.map((i) => ({ key: `i${++n}`, description: i.description, qty: i.qty == null ? "" : String(i.qty),
              unit: i.unit, delivered_qty: String(i.delivered_qty) })) : [newItem()],
          });
        } else {
          setForm({ title: "", customer_id: "", customer_po_no: "", po_date: "", amount: "", currency: "INR", project_type: "new",
            status: "not_started", start_on: todayIso(), due_on: "", completed_on: "", remarks: "", items: [newItem()] });
        }
      } catch (e) {
        setLoadError((e as Error).message);
      }
    })();
  }, [id]);

  if (loadError) return <ErrorNote message={loadError} />;
  if (!form || !options) return <Spinner />;

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm({ ...form, [k]: v });
  const setItem = (i: number, patch: Partial<Item>) => set("items", form.items.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const savedPos = options.customer_pos.filter((c) => c.customer_id === form.customer_id);

  async function save() {
    if (!form) return;
    const problems = [
      ...(form.title.trim() ? [] : ["Give the project a name"]),
      ...(form.start_on && form.due_on && form.due_on < form.start_on ? ["The due date is before the start date"] : []),
      ...form.items.flatMap((it, i) => (it.description.trim() && Number(it.delivered_qty || 0) > Number(it.qty || Infinity)
        ? [`Product ${i + 1}: delivered is more than the quantity`] : [])),
    ];
    setErrors(problems);
    if (problems.length) return;
    setBusy(true);
    try {
      const body = {
        title: form.title.trim(), customer_id: form.customer_id || null, customer_po_no: form.customer_po_no.trim(),
        po_date: form.po_date || null, amount: num(form.amount), currency: form.currency, project_type: form.project_type,
        status: form.status, start_on: form.start_on || null, due_on: form.due_on || null,
        completed_on: form.status === "completed" ? form.completed_on || null : null, remarks: form.remarks,
        items: form.items.filter((i) => i.description.trim()).map((i) => ({
          description: i.description.trim(), qty: num(i.qty), unit: i.unit || "Nos", delivered_qty: Number(i.delivered_qty || 0) })),
      };
      const saved = id ? await put<Project>(`/api/v1/projects/${id}`, body) : await post<Project>("/api/v1/projects", body);
      navigate(`/projects/${saved.id}`);
    } catch (e) {
      setErrors([(e as Error).message]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Link to={id ? `/projects/${id}` : "/projects"} className="text-sm font-medium text-navy hover:underline">
        ← {id ? "Back to the project" : "Project Tracking"}</Link>
      <PageHeader title={id ? "Edit project" : "New project"} actions={<>
        <Button variant="secondary" onClick={() => navigate(id ? `/projects/${id}` : "/projects")}>Cancel</Button>
        <Button busy={busy} onClick={save}>{id ? "Save changes" : "Create project"}</Button>
      </>}>
        {!id && <p className="text-muted">It starts with the standard stages ({options.stages.map((s) => s.name).join(", ")}); put people on them on the next page.</p>}
      </PageHeader>

      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <Panel title="Customer and PO">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Customer" className="sm:col-span-2">
              {(fid) => (
                <Select id={fid} value={form.customer_id} onChange={(e) => setForm({ ...form, customer_id: e.target.value })}>
                  <option value="">No customer (internal)</option>
                  {options.customers.map((c) => <option key={c.id} value={c.id}>{c.company_name}</option>)}
                </Select>
              )}
            </Field>
            <Field label="Customer PO no" hint={savedPos.length ? "Pick a saved PO or type the number" : undefined}>
              {(fid) => <Input id={fid} value={form.customer_po_no} list="proj-cpos" disabled={!form.customer_id}
                placeholder={form.customer_id ? "Their PO number" : "Pick the customer first"}
                onChange={(e) => {
                  const hit = savedPos.find((c) => c.po_no.trim().toLowerCase() === e.target.value.trim().toLowerCase());
                  setForm({ ...form, customer_po_no: e.target.value, title: form.title || hit?.project_name || "" });
                }} />}
            </Field>
            <Field label="PO date">{(fid) => <Input id={fid} type="date" value={form.po_date} onChange={(e) => set("po_date", e.target.value)} />}</Field>
            <Field label="PO value">
              {(fid) => <Input id={fid} inputMode="decimal" value={form.amount} placeholder="Optional" onChange={(e) => set("amount", e.target.value)} />}
            </Field>
            <Field label="Currency">
              {(fid) => <Select id={fid} value={form.currency} onChange={(e) => set("currency", e.target.value as "INR" | "USD")}>
                <option value="INR">INR (₹)</option><option value="USD">USD ($)</option></Select>}
            </Field>
          </div>
          <datalist id="proj-cpos">{savedPos.map((c) => <option key={c.id} value={c.po_no}>{c.project_name}</option>)}</datalist>
        </Panel>

        <Panel title="Project">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Project name" className="sm:col-span-2">
              {(fid) => <Input id={fid} value={form.title} autoFocus={!id} onChange={(e) => set("title", e.target.value)} />}
            </Field>
            <Field label="Project type">
              {(fid) => <Select id={fid} value={form.project_type} onChange={(e) => set("project_type", e.target.value as ProjectType)}>
                {(Object.keys(TYPE_LABELS) as ProjectType[]).map((t) => <option key={t} value={t}>{TYPE_LABELS[t]}</option>)}</Select>}
            </Field>
            <Field label="Status">
              {(fid) => <Select id={fid} value={form.status} onChange={(e) => {
                const status = e.target.value as ProjectStatus;
                setForm({ ...form, status, completed_on: status === "completed" ? form.completed_on || todayIso() : "" });
              }}>{(Object.keys(STATUS_LABELS) as ProjectStatus[]).map((s) => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}</Select>}
            </Field>
            <Field label="Start">{(fid) => <Input id={fid} type="date" value={form.start_on} onChange={(e) => set("start_on", e.target.value)} />}</Field>
            <Field label="Due">{(fid) => <Input id={fid} type="date" value={form.due_on} min={form.start_on || undefined} onChange={(e) => set("due_on", e.target.value)} />}</Field>
            {form.status === "completed" && (
              <Field label="Completed on">{(fid) => <Input id={fid} type="date" value={form.completed_on} onChange={(e) => set("completed_on", e.target.value)} />}</Field>
            )}
          </div>
          <Field label="Remarks" className="mt-3">
            {(fid) => <Textarea id={fid} rows={2} value={form.remarks} onChange={(e) => set("remarks", e.target.value)} />}
          </Field>
        </Panel>
      </div>

      <Panel title="Products">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[36rem] text-left text-sm">
            <thead className="text-muted"><tr>
              <th className="w-8 py-1.5 font-medium">#</th><th className="py-1.5 font-medium">Product</th>
              <th className="w-24 py-1.5 font-medium">Qty</th><th className="w-24 py-1.5 font-medium">Unit</th>
              <th className="w-28 py-1.5 font-medium">Delivered</th><th className="w-10" />
            </tr></thead>
            <tbody>
              {form.items.map((it, i) => (
                <tr key={it.key}>
                  <td className="py-1 text-muted">{i + 1}</td>
                  <td className="py-1 pr-2"><Input value={it.description} aria-label={`Product ${i + 1}`} onChange={(e) => setItem(i, { description: e.target.value })} /></td>
                  <td className="py-1 pr-2"><Input inputMode="decimal" value={it.qty} aria-label="Qty" onChange={(e) => setItem(i, { qty: e.target.value })} /></td>
                  <td className="py-1 pr-2"><Input value={it.unit} aria-label="Unit" onChange={(e) => setItem(i, { unit: e.target.value })} /></td>
                  <td className="py-1 pr-2"><Input inputMode="decimal" value={it.delivered_qty} aria-label="Delivered" onChange={(e) => setItem(i, { delivered_qty: e.target.value })} /></td>
                  <td className="py-1">{form.items.length > 1 && (
                    <button type="button" aria-label={`Remove product ${i + 1}`} className="px-2 text-lg text-muted hover:text-danger"
                      onClick={() => set("items", form.items.filter((_, j) => j !== i))}>×</button>)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Button variant="secondary" className="mt-2" onClick={() => set("items", [...form.items, newItem()])}>Add product</Button>
      </Panel>
      {errors.length > 0 && <div className="mt-4 rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">{errors.map((e) => <p key={e}>{e}</p>)}</div>}
    </>
  );
}
