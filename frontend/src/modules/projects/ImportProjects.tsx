import { useMemo, useRef, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { Button, ErrorNote, PageHeader, Panel, Select, Spinner, useToast } from "../../components/ui";
import { api, downloadFile, post } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { formatDate, formatINR } from "../../lib/inr";
import { useLoad } from "../../lib/useLoad";
import { STATUS_LABELS, TYPE_LABELS, type ProjectOptions, type ProjectStatus, type ProjectType, type StageStatus } from "./projLogic";

interface Row {
  row: number; title: string; customer: string; customer_id: string | null; new_customer: boolean;
  po_no: string; po_date: string | null; amount: number | null; customer_po_id: string | null; new_customer_po: boolean;
  status: ProjectStatus; project_type: ProjectType; remarks: string; problems: string[]; duplicate: boolean; skip: string;
  items: { description: string; qty: number | null }[];
  stages: { name: string; status: StageStatus }[];
}

/** Upload the project list sheet: see each row, map new customer names to saved customers, then save. */
export default function ImportProjects() {
  const { isAdmin } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const fileInput = useRef<HTMLInputElement>(null);
  const { data: options } = useLoad(() => api<ProjectOptions>("/api/v1/projects/options"), []);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [fileName, setFileName] = useState("");
  const [keep, setKeep] = useState<Set<number>>(new Set());
  const [mapping, setMapping] = useState<Record<string, string>>({}); // new customer name → saved customer id ("" = add new)
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const newNames = useMemo(() => [...new Set((rows ?? []).filter((r) => r.new_customer).map((r) => r.customer))], [rows]);

  if (!isAdmin) return <Navigate to="/projects" replace />;

  async function read(file: File) {
    setReading(true);
    setError("");
    try {
      const form = new FormData();
      form.append("file", file);
      const r = await api<{ rows: Row[] }>("/api/v1/projects/import/read", { method: "POST", body: form });
      setRows(r.rows);
      setFileName(file.name);
      setKeep(new Set(r.rows.filter((x) => !x.duplicate).map((x) => x.row)));
      setMapping({});
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setReading(false);
    }
  }

  async function save() {
    if (!rows) return;
    setSaving(true);
    try {
      const chosen = rows.filter((r) => keep.has(r.row)).map((r) => {
        const mapped = r.new_customer ? mapping[r.customer] : undefined;
        return mapped ? { ...r, customer_id: mapped } : r;
      });
      const res = await post<{ added: string[]; skipped: string[]; customers_added: number; customer_pos_added: number }>(
        "/api/v1/projects/import/save", { rows: chosen });
      toast(`${res.added.length} projects added${res.skipped.length ? `, ${res.skipped.length} already there` : ""}; `
        + `${res.customers_added} new customers, ${res.customer_pos_added} new customer POs`);
      navigate("/projects");
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setSaving(false);
    }
  }

  const toggle = (n: number) => setKeep((k) => { const x = new Set(k); if (x.has(n)) x.delete(n); else x.add(n); return x; });

  return (
    <>
      <Link to="/projects" className="text-sm font-medium text-navy hover:underline">← Project Tracking</Link>
      <PageHeader title="Upload project list" actions={<>
        <Button variant="secondary" busy={reading} onClick={() => fileInput.current?.click()}>{rows ? "Choose another file" : "Choose Excel file"}</Button>
        {rows && <Button busy={saving} disabled={!keep.size} onClick={save}>Save {keep.size} {keep.size === 1 ? "project" : "projects"}</Button>}
      </>}>
        <p className="text-muted">The sheet's first rows hold the stage names over their columns (start date, end date, steps), like your
          project tracking sheet. Each row becomes a project; its customer PO is linked, or added to Customer POs.{" "}
          <button type="button" className="font-medium text-navy hover:underline"
            onClick={() => downloadFile("/api/v1/projects/template.xlsx").catch((e) => toast(e.message, "error"))}>Download the template</button></p>
      </PageHeader>
      <input ref={fileInput} type="file" accept=".xlsx,.xlsm" hidden
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) read(f); }} />
      {error && <ErrorNote message={error} />}
      {reading && <Spinner />}

      {rows && (
        <>
          {newNames.length > 0 && options && (
            <Panel title={`Customers not saved yet (${newNames.length})`} className="mb-4">
              <p className="mb-3 text-sm text-muted">If one of these is a customer you already have under another spelling, pick it; otherwise it's added.</p>
              <div className="grid gap-2 md:grid-cols-2">
                {newNames.map((n) => (
                  <label key={n} className="flex flex-col gap-1 text-sm">
                    <span className="font-medium">{n}</span>
                    <Select value={mapping[n] ?? ""} onChange={(e) => setMapping({ ...mapping, [n]: e.target.value })}>
                      <option value="">Add as a new customer</option>
                      {options.customers.map((c) => <option key={c.id} value={c.id}>Same as: {c.company_name}</option>)}
                    </Select>
                  </label>
                ))}
              </div>
            </Panel>
          )}
          <Panel title={`${fileName}: ${rows.length} projects`} actions={
            <span className="flex gap-3 text-sm">
              <button type="button" className="font-medium text-navy hover:underline" onClick={() => setKeep(new Set(rows.filter((r) => !r.duplicate).map((r) => r.row)))}>Select all new</button>
              <button type="button" className="font-medium text-navy hover:underline" onClick={() => setKeep(new Set())}>Clear</button>
            </span>}>
            <div className="-mx-4 -my-4 overflow-x-auto">
              <table className="w-full min-w-[64rem] text-left text-sm">
                <thead className="border-b border-line bg-fixture-soft text-navy">
                  <tr>
                    <th className="px-3 py-2"><span className="sr-only">Include</span></th>
                    <th className="px-3 py-2 font-semibold">Row</th>
                    <th className="px-3 py-2 font-semibold">Customer</th>
                    <th className="px-3 py-2 font-semibold">Project</th>
                    <th className="px-3 py-2 font-semibold">PO</th>
                    <th className="px-3 py-2 font-semibold">Status</th>
                    <th className="px-3 py-2 font-semibold">Stages</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {rows.map((r) => {
                    const done = r.stages.filter((s) => s.status === "done").length;
                    const skipped = r.stages.filter((s) => s.status === "skipped").length;
                    const working = r.stages.filter((s) => s.status === "in_progress").map((s) => s.name);
                    return (
                      <tr key={r.row} className={`align-top ${r.duplicate ? "bg-paper text-muted" : ""}`}>
                        <td className="px-3 py-2"><input type="checkbox" className="size-4 accent-navy" checked={keep.has(r.row)}
                          disabled={r.duplicate} onChange={() => toggle(r.row)} aria-label={`Include row ${r.row}`} /></td>
                        <td className="px-3 py-2 text-muted">{r.row}</td>
                        <td className="px-3 py-2">{r.customer}
                          <span className={`block text-xs ${r.new_customer ? "font-semibold text-draft" : "text-sent"}`}>
                            {r.new_customer ? (mapping[r.customer] ? "Mapped to a saved customer" : "New customer") : "Saved customer"}</span></td>
                        <td className="px-3 py-2"><span className="font-medium">{r.title}</span>
                          <span className="block text-xs text-muted">{r.items.length} {r.items.length === 1 ? "product" : "products"} · {TYPE_LABELS[r.project_type]}</span>
                          {r.skip && <span className="block text-xs font-semibold">{r.skip}</span>}
                          {r.problems.map((x) => <span key={x} className="block text-xs text-danger">⚠ {x}</span>)}
                          {r.remarks && <span className="block text-xs text-muted">“{r.remarks}”</span>}</td>
                        <td className="px-3 py-2 whitespace-nowrap">{r.po_no || "–"}
                          <span className="block text-xs text-muted">{r.po_date ? formatDate(r.po_date) : ""}{r.amount ? ` · ₹${formatINR(r.amount)}` : ""}</span>
                          {r.po_no && <span className="block text-xs">{r.customer_po_id ? "Linked to saved PO" : "Adds a customer PO"}</span>}</td>
                        <td className="px-3 py-2">{STATUS_LABELS[r.status]}</td>
                        <td className="px-3 py-2 text-xs">{done} done{skipped ? `, ${skipped} not needed` : ""}
                          {working.length > 0 && <span className="block">Working: {working.join(", ")}</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Panel>
        </>
      )}
    </>
  );
}
