import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Button, EmptyState, ErrorNote, Field, Input, Modal, PageHeader, Select, Spinner, Textarea, useToast } from "../../components/ui";
import { api, del, post, put } from "../../lib/api";
import { useLoad } from "../../lib/useLoad";
import { guessItem, optionLabel, qtyText as stockQty, type StockOption } from "../inventory/invLogic";
import { dmy } from "../people/peopleLogic";
import {
  counts, lineProblems, matches, MR_LABELS, MR_STYLES, qtyText, type Line, type MaterialRequest, type MrMe, type MrStatus,
} from "./mrLogic";

type Tab = "mine" | "all";
const BASE = "/api/v1/material-requests";
let n = 0;
const newLine = (): Line => ({ key: `l${++n}`, item: "", specification: "", qty: "1", unit: "Nos" });

export default function MaterialRequests() {
  const { data: me, error } = useLoad(() => api<MrMe>(`${BASE}/me`), []);
  const [params, setParams] = useSearchParams();
  const [asking, setAsking] = useState(false);
  const [editing, setEditing] = useState<MaterialRequest | null>(null);
  const [version, setVersion] = useState(0);
  if (error) return <ErrorNote message={error} />;
  if (!me) return <Spinner />;
  const tab: Tab = me.can_procure && params.get("view") !== "mine" ? "all" : "mine";
  const changed = () => setVersion((v) => v + 1);

  return (
    <>
      <PageHeader title="Material Requests" actions={<Button onClick={() => setAsking(true)}>Request material</Button>}>
        <p className="text-muted">Ask for anything that needs buying. It goes straight onto the Items to be procured list
          with your name and the project; no approval needed.</p>
      </PageHeader>
      {me.can_procure && (
        <div role="tablist" className="mb-4 flex flex-wrap gap-1 border-b border-line">
          {([["all", "Items to be procured"], ["mine", "My requests"]] as [Tab, string][]).map(([k, label]) => (
            <button key={k} role="tab" aria-selected={tab === k} type="button" onClick={() => setParams(k === "all" ? {} : { view: "mine" })}
              className={`-mb-px border-b-2 px-4 py-2 text-sm font-semibold ${tab === k ? "border-navy text-navy" : "border-transparent text-muted hover:text-navy"}`}>
              {label}
            </button>
          ))}
        </div>
      )}
      <RequestList me={me} scope={tab} version={version} onEdit={setEditing} onChanged={changed} />
      {asking && <RequestDialog me={me} onClose={() => setAsking(false)} onSaved={() => { setAsking(false); changed(); }} />}
      {editing && <EditDialog me={me} row={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); changed(); }} />}
    </>
  );
}

const FILTERS: [string, string][] = [
  ["open", "Still open"], ["to_procure", "To procure"], ["ordered", "Ordered"], ["received", "Received"], ["cancelled", "Cancelled"], ["", "All"],
];

function RequestList({ me, scope, version, onEdit, onChanged }:
  { me: MrMe; scope: Tab; version: number; onEdit: (r: MaterialRequest) => void; onChanged: () => void }) {
  const [status, setStatus] = useState(scope === "all" ? "open" : "");
  const [projectId, setProjectId] = useState("");
  const [search, setSearch] = useState("");
  const [moving, setMoving] = useState<MaterialRequest | null>(null);
  const [issuing, setIssuing] = useState<MaterialRequest | null>(null);
  const { data, error } = useLoad(
    () => api<MaterialRequest[]>(`${BASE}?scope=${scope}&status=${status}&project_id=${projectId}`), [scope, status, projectId, version]);
  if (error) return <ErrorNote message={error} />;
  if (!data) return <Spinner />;
  const rows = data.filter((r) => matches(r, search));
  const c = counts(data);
  const buyer = scope === "all";

  return (
    <>
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <div className="w-40"><Select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
          {FILTERS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}</Select></div>
        <div className="w-56"><Select aria-label="Project" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
          <option value="">All projects</option>
          {me.projects.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</Select></div>
        <div className="w-60"><Input type="search" placeholder="Search item, person, PO…" aria-label="Search" value={search}
          onChange={(e) => setSearch(e.target.value)} /></div>
        {buyer && (
          <p className="ml-auto text-sm text-muted">
            <b className="text-ink">{c.to_procure}</b> to procure · <b className="text-ink">{c.ordered}</b> ordered
            {c.late > 0 && <> · <b className="text-danger">{c.late}</b> past the date needed</>}
            {c.urgent > 0 && <> · <b className="text-ink">{c.urgent}</b> urgent</>}
          </p>
        )}
      </div>
      {rows.length === 0 ? (
        <EmptyState title={buyer ? "Nothing to procure here" : "No requests yet"}
          body={buyer ? "Requests anyone makes show up here straight away." : "Use Request material to ask for parts, tools or consumables."} />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-line bg-white">
          <table className="w-full min-w-[60rem] text-left text-sm">
            <thead className="border-b border-line bg-paper text-muted"><tr>
              <th className="px-3 py-2 font-medium">Item</th>
              <th className="px-3 py-2 text-right font-medium">Qty</th>
              {buyer && <th className="px-3 py-2 font-medium">Requested by</th>}
              <th className="px-3 py-2 font-medium">Project</th>
              <th className="px-3 py-2 font-medium">Needed by</th>
              <th className="px-3 py-2 font-medium">Status</th>
              <th className="px-3 py-2" />
            </tr></thead>
            <tbody>
              {rows.map((r) => {
                const mayEdit = me.can_procure || r.status === "to_procure";
                return (
                  <tr key={r.id} className="border-b border-line last:border-0 align-top">
                    <td className="px-3 py-2">
                      <div className="font-medium text-ink">{r.item}</div>
                      {r.specification && <div className="text-muted">{r.specification}</div>}
                      {r.notes && <div className="text-xs text-muted">Note: {r.notes}</div>}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{qtyText(Number(r.qty))} {r.unit}</td>
                    {buyer && <td className="px-3 py-2">{r.requester_name}<div className="text-xs text-muted">{dmy(r.created_at.slice(0, 10))}</div></td>}
                    <td className="px-3 py-2">
                      {r.project_id ? r.project_title : <span className="text-muted">No project</span>}
                      {r.customer && <div className="text-xs text-muted">{r.customer}</div>}
                    </td>
                    <td className="px-3 py-2">
                      {r.needed_by ? dmy(r.needed_by) : <span className="text-muted">—</span>}
                      {r.urgent && <span className="ml-1.5 rounded bg-danger-soft px-1.5 py-0.5 text-xs font-semibold text-danger">Urgent</span>}
                      {r.late && <div className="text-xs font-medium text-danger">Past the date</div>}
                    </td>
                    <td className="px-3 py-2">
                      <span className={`rounded px-2 py-0.5 text-xs font-semibold ${MR_STYLES[r.status]}`}>{MR_LABELS[r.status]}</span>
                      {r.po_no && <div className="mt-1 text-xs text-muted">{r.po_no}{r.vendor ? ` · ${r.vendor}` : ""}</div>}
                      {r.status_note && <div className="mt-1 text-xs text-muted">{r.status_note}</div>}
                      {r.handled_by_name && r.status_on && <div className="text-xs text-muted">{r.handled_by_name}, {dmy(r.status_on)}</div>}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-right">
                      {me.can_issue && buyer && (r.status === "to_procure" || r.status === "ordered") && (
                        <><Button variant="secondary" onClick={() => setIssuing(r)}>From stock</Button>{" "}</>)}
                      {me.can_procure && <Button variant="secondary" onClick={() => setMoving(r)}>Update</Button>}{" "}
                      {mayEdit && <Button variant="secondary" onClick={() => onEdit(r)}>Edit</Button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {moving && <StatusDialog me={me} row={moving} onClose={() => setMoving(null)} onSaved={() => { setMoving(null); onChanged(); }} />}
      {issuing && <IssueDialog me={me} row={issuing} onClose={() => setIssuing(null)} onSaved={() => { setIssuing(null); onChanged(); }} />}
    </>
  );
}

function ProjectPick({ me, value, onChange }: { me: MrMe; value: string; onChange: (v: string) => void }) {
  return (
    <Field label="For project">
      {(fid) => <Select id={fid} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Not for a project (general / stock)</option>
        {me.projects.map((p) => <option key={p.id} value={p.id}>{p.title}{p.customer ? ` · ${p.customer}` : ""}</option>)}
      </Select>}
    </Field>
  );
}

function RequestDialog({ me, onClose, onSaved }: { me: MrMe; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [projectId, setProjectId] = useState("");
  const [neededBy, setNeededBy] = useState("");
  const [urgent, setUrgent] = useState(false);
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<Line[]>([newLine()]);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const setLine = (i: number, patch: Partial<Line>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  async function send() {
    const problems = lineProblems(lines);
    setErrors(problems);
    if (problems.length) return;
    setBusy(true);
    try {
      const filled = lines.filter((l) => l.item.trim());
      await post(BASE, { project_id: projectId || null, needed_by: neededBy || null, urgent, notes,
        lines: filled.map((l) => ({ item: l.item, specification: l.specification, qty: Number(l.qty), unit: l.unit })) });
      toast(filled.length === 1 ? "Request sent" : `${filled.length} items requested`);
      onSaved();
    } catch (e) {
      setErrors([(e as Error).message]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title="Request material">
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <ProjectPick me={me} value={projectId} onChange={setProjectId} />
          <Field label="Needed by (optional)">{(fid) => <Input id={fid} type="date" value={neededBy} min={me.today} onChange={(e) => setNeededBy(e.target.value)} />}</Field>
        </div>
        <div className="space-y-2">
          {lines.map((l, i) => (
            <div key={l.key} className="grid grid-cols-[1fr_5rem_5rem_2rem] gap-2 rounded-md border border-line p-2 max-sm:grid-cols-[1fr_4.5rem_4.5rem_2rem]">
              <Input value={l.item} aria-label={`Item ${i + 1}`} placeholder="What's needed, e.g. M6×20 SS bolts" autoFocus={i === 0}
                onChange={(e) => setLine(i, { item: e.target.value })} />
              <Input inputMode="decimal" value={l.qty} aria-label={`Quantity ${i + 1}`} onChange={(e) => setLine(i, { qty: e.target.value })} />
              <Input value={l.unit} aria-label={`Unit ${i + 1}`} onChange={(e) => setLine(i, { unit: e.target.value })} />
              {lines.length > 1 ? (
                <button type="button" aria-label={`Remove item ${i + 1}`} className="text-lg text-muted hover:text-danger"
                  onClick={() => setLines(lines.filter((_, j) => j !== i))}>×</button>) : <span />}
              <div className="col-span-3">
                <Input value={l.specification} aria-label={`Specification ${i + 1}`} placeholder="Size, grade, make or part no (optional)"
                  onChange={(e) => setLine(i, { specification: e.target.value })} />
              </div>
            </div>
          ))}
          <Button variant="secondary" onClick={() => setLines([...lines, newLine()])}>Add another item</Button>
        </div>
        <Field label="Note for the buyer (optional)">{(fid) => <Textarea id={fid} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />}</Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={urgent} onChange={(e) => setUrgent(e.target.checked)} /> Urgent</label>
        {errors.length > 0 && <div className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">{errors.map((e) => <p key={e}>{e}</p>)}</div>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button busy={busy} onClick={send}>Send request</Button>
        </div>
      </div>
    </Modal>
  );
}

function EditDialog({ me, row, onClose, onSaved }: { me: MrMe; row: MaterialRequest; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ item: row.item, specification: row.specification, qty: qtyText(Number(row.qty)), unit: row.unit,
    project_id: row.project_id ?? "", needed_by: row.needed_by ?? "", urgent: row.urgent, notes: row.notes });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function save() {
    const problems = lineProblems([{ key: "x", ...f }]);
    if (problems.length) { setError(problems[0].replace("Line 1: ", "")); return; }
    setBusy(true);
    try {
      await put(`${BASE}/${row.id}`, { ...f, qty: Number(f.qty), project_id: f.project_id || null, needed_by: f.needed_by || null });
      toast("Request saved");
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (!window.confirm(`Delete the request for "${row.item}"?`)) return;
    try {
      await del(`${BASE}/${row.id}`);
      toast("Request deleted");
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <Modal open onClose={onClose} title="Edit request">
      <div className="space-y-3">
        <Field label="Item">{(fid) => <Input id={fid} value={f.item} onChange={(e) => setF({ ...f, item: e.target.value })} />}</Field>
        <Field label="Specification">{(fid) => <Input id={fid} value={f.specification} onChange={(e) => setF({ ...f, specification: e.target.value })} />}</Field>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Quantity">{(fid) => <Input id={fid} inputMode="decimal" value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} />}</Field>
          <Field label="Unit">{(fid) => <Input id={fid} value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} />}</Field>
          <Field label="Needed by">{(fid) => <Input id={fid} type="date" value={f.needed_by} onChange={(e) => setF({ ...f, needed_by: e.target.value })} />}</Field>
        </div>
        <ProjectPick me={me} value={f.project_id} onChange={(v) => setF({ ...f, project_id: v })} />
        <Field label="Note for the buyer">{(fid) => <Textarea id={fid} rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />}</Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.urgent} onChange={(e) => setF({ ...f, urgent: e.target.checked })} /> Urgent</label>
        {error && <ErrorNote message={error} />}
        <div className="flex justify-between gap-2">
          <Button variant="secondary" onClick={remove}>Delete</Button>
          <span className="flex gap-2">
            <Button variant="secondary" onClick={onClose}>Cancel</Button>
            <Button busy={busy} onClick={save}>Save</Button>
          </span>
        </div>
      </div>
    </Modal>
  );
}

function StatusDialog({ me, row, onClose, onSaved }: { me: MrMe; row: MaterialRequest; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [status, setStatus] = useState<MrStatus>(row.status === "to_procure" ? "ordered" : row.status === "ordered" ? "received" : row.status);
  const [poId, setPoId] = useState(row.po_id ?? "");
  const [note, setNote] = useState(row.status_note);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    setError("");
    try {
      await post(`${BASE}/${row.id}/status`, { status, note, po_id: poId || null });
      toast(`Marked ${MR_LABELS[status].toLowerCase()}`);
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={`${row.item} · ${qtyText(Number(row.qty))} ${row.unit}`}>
      <div className="space-y-3">
        <p className="text-sm text-muted">Asked by {row.requester_name}{row.project_title ? ` for ${row.project_title}` : ""}.</p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="group" aria-label="Status">
          {(Object.keys(MR_LABELS) as MrStatus[]).map((s) => (
            <button key={s} type="button" aria-pressed={status === s} onClick={() => setStatus(s)}
              className={`rounded-md border px-3 py-2 text-sm font-semibold ${status === s ? "border-navy bg-navy text-white" : "border-line"}`}>
              {MR_LABELS[s]}</button>
          ))}
        </div>
        {(status === "ordered" || status === "received") && (
          <Field label="Vendor PO (optional)">
            {(fid) => <Select id={fid} value={poId} onChange={(e) => setPoId(e.target.value)}>
              <option value="">Not linked to a PO</option>
              {me.pos.map((p) => <option key={p.id} value={p.id}>{p.po_no}{p.vendor ? ` · ${p.vendor}` : ""}</option>)}
            </Select>}
          </Field>
        )}
        <Field label={status === "cancelled" ? "Why is it cancelled?" : "Note (optional)"}>
          {(fid) => <Input id={fid} value={note} placeholder={status === "cancelled" ? "e.g. Already in stock" : "e.g. Expected on Friday"}
            onChange={(e) => setNote(e.target.value)} />}
        </Field>
        {error && <ErrorNote message={error} />}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button busy={busy} disabled={status === "cancelled" && !note.trim()} onClick={save}>Save</Button>
        </div>
      </div>
    </Modal>
  );
}

/** Fill a request from stores: issue the stock to the request's project and person, and close the request. */
function IssueDialog({ me, row, onClose, onSaved }: { me: MrMe; row: MaterialRequest; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const { data: options, error: loadError } = useLoad(() => api<StockOption[]>("/api/v1/stock-options"), []);
  const [itemId, setItemId] = useState<string | null>(null);
  const [qty, setQty] = useState(qtyText(Number(row.qty)));
  const [on, setOn] = useState(me.today);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  if (loadError) return null;
  const picked = itemId ?? (options ? guessItem(options, row.item, row.specification)?.id ?? "" : "");
  const item = options?.find((o) => o.id === picked);
  const q = Number(qty);

  async function save() {
    setBusy(true);
    setError("");
    try {
      await post(`/api/v1/inventory/requests/${row.id}/issue`, { item_id: picked, qty: q, on_date: on });
      toast(`Issued ${qtyText(q)} ${item?.unit ?? ""} from stock`);
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={`From stock: ${row.item}`}>
      {!options ? <Spinner /> : (
        <div className="space-y-3">
          <p className="text-sm text-muted">Asked by {row.requester_name}{row.project_title ? ` for ${row.project_title}` : ""}: {qtyText(Number(row.qty))} {row.unit}.
            Issuing closes the request as received.</p>
          <Field label="Stock item">
            {(fid) => <Select id={fid} value={picked} onChange={(e) => setItemId(e.target.value)}>
              <option value="">Pick the item…</option>
              {options.map((o) => <option key={o.id} value={o.id}>{optionLabel(o)}</option>)}
            </Select>}
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={`Quantity${item ? ` (${item.unit})` : ""}`}>{(fid) => <Input id={fid} inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} />}</Field>
            <Field label="Date">{(fid) => <Input id={fid} type="date" value={on} max={me.today} onChange={(e) => setOn(e.target.value)} />}</Field>
          </div>
          {item && q > item.on_hand && <p className="text-sm text-danger">Only {stockQty(item.on_hand)} {item.unit} in stock.</p>}
          {error && <ErrorNote message={error} />}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>Cancel</Button>
            <Button busy={busy} disabled={!item || !(q > 0) || q > item.on_hand} onClick={save}>Issue from stock</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
