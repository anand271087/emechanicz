import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Button, ErrorNote, Field, Input, Modal, PageHeader, Panel, Select, Spinner, Textarea, useToast } from "../../components/ui";
import { api, del } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { formatDate, formatMoney } from "../../lib/inr";
import { useLoad } from "../../lib/useLoad";
import { PoFilesPanel } from "./PoFiles";
import { ProjectStatusBadge, StageStrip } from "./ProjectList";
import {
  dueText, shortDate, stageCell, stageNumber, STAGE_LABELS, STAGE_STYLES, TYPE_LABELS,
  type PersonOption, type Project, type ProjectOptions, type Stage, type StageStatus, type Step,
} from "./projLogic";

type StagePatch = Partial<{ status: StageStatus; start_on: string | null; end_on: string | null; done_on: string | null;
  steps: Step[]; notes: string; people: { person_id: string; start_on: string | null; end_on: string | null }[] }>;

export default function ProjectView() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { isAdmin } = useAuth();
  const { data, error, setData } = useLoadProject(id!);
  const { data: options } = useLoad(() => api<ProjectOptions>("/api/v1/projects/options"), []);
  const [editing, setEditing] = useState<Stage | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  if (error) return <ErrorNote message={error} />;
  if (!data) return <Spinner />;
  const p = data;

  async function patch(stage: Stage, body: StagePatch, done?: string) {
    setBusy(stage.id);
    try {
      const saved = await api<Project>(`/api/v1/projects/${p.id}/stages/${stage.id}`, { method: "PATCH", body: JSON.stringify(body) });
      setData(saved);
      if (done) toast(done);
      return true;
    } catch (e) {
      toast((e as Error).message, "error");
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    if (!window.confirm(`Delete the project "${p.title}"? Its stages and assignments go too.`)) return;
    try {
      await del(`/api/v1/projects/${p.id}`);
      toast("Project deleted");
      navigate("/projects");
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }

  return (
    <>
      <Link to="/projects" className="text-sm font-medium text-navy hover:underline">← Project Tracking</Link>
      <PageHeader title={p.title} actions={<>
        {isAdmin && <Button variant="secondary" onClick={remove}>Delete</Button>}
        <Button variant="secondary" onClick={() => navigate(`/projects/${p.id}/edit`)}>Edit details</Button>
      </>}>
        <p className="text-muted">{p.customers?.company_name ?? "No customer"}{p.customer_po_no && ` · PO ${p.customer_po_no}`}</p>
      </PageHeader>

      <div className="mb-4 grid gap-4 lg:grid-cols-3">
        <Panel title="Summary" className="lg:col-span-1">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
            <dt className="text-muted">Status</dt><dd><ProjectStatusBadge status={p.status} /></dd>
            <dt className="text-muted">Stage now</dt><dd className="font-semibold">{p.current_stage?.name ?? "–"}</dd>
            <dt className="text-muted">Stages</dt><dd><StageStrip p={p} template={options?.stages ?? []} /></dd>
            <dt className="text-muted">Type</dt><dd>{TYPE_LABELS[p.project_type]}</dd>
            <dt className="text-muted">PO date</dt><dd>{p.po_date ? formatDate(p.po_date) : "–"}</dd>
            {p.amount != null && <><dt className="text-muted">PO value</dt><dd>{formatMoney(p.amount, p.currency)}</dd></>}
            <dt className="text-muted">Start</dt><dd>{p.start_on ? formatDate(p.start_on) : "–"}</dd>
            <dt className="text-muted">Due</dt><dd>{p.due_on ? formatDate(p.due_on) : "–"}
              {dueText(p) && <span className={`ml-2 text-xs ${p.overdue ? "font-semibold text-danger" : "text-muted"}`}>{p.overdue && "⚠ "}{dueText(p)}</span>}</dd>
            {p.completed_on && <><dt className="text-muted">Completed</dt><dd>{formatDate(p.completed_on)}</dd></>}
            <dt className="text-muted">People</dt><dd>{p.people.join(", ") || "–"}</dd>
          </dl>
          {p.remarks && <p className="mt-3 whitespace-pre-line rounded-md bg-paper px-3 py-2 text-sm">{p.remarks}</p>}
          {p.customer_po_id && <Link to={`/customer-pos/${p.customer_po_id}`} className="mt-3 inline-block text-sm font-medium text-navy hover:underline">
            Open the customer PO →</Link>}
        </Panel>
        <Panel title="Products" className="lg:col-span-2">
          {p.items.length === 0 ? <p className="text-sm text-muted">No products listed. Add them under Edit details.</p> : (
            <table className="w-full text-left text-sm">
              <thead className="text-muted"><tr><th className="py-1 font-medium">#</th><th className="py-1 font-medium">Product</th>
                <th className="py-1 text-right font-medium">Qty</th><th className="py-1 text-right font-medium">Delivered</th></tr></thead>
              <tbody className="divide-y divide-line">
                {p.items.map((i, k) => (
                  <tr key={i.id ?? k}><td className="py-1.5 text-muted">{k + 1}</td><td className="py-1.5">{i.description}</td>
                    <td className="py-1.5 text-right">{i.qty ?? "–"} {i.qty != null && i.unit}</td>
                    <td className="py-1.5 text-right">{i.delivered_qty || "–"}</td></tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
      </div>

      <PoFilesPanel p={p} onChange={setData} />

      <Panel title="Stages">
        <ol className="space-y-2">
          {p.stages.map((s, k) => (
            <li key={s.id} className={`rounded-lg border px-3 py-2.5 ${s.status === "in_progress" ? "border-navy" : "border-line"}
              ${busy === s.id ? "opacity-60" : ""}`}>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className={`grid size-6 place-items-center rounded border text-xs font-bold ${stageCell(s.status, p.current_stage?.id === s.id)}`}>
                  {stageNumber(s.name, k, options?.stages ?? [])}</span>
                <span className={`font-semibold ${s.status === "skipped" ? "text-muted line-through" : ""}`}>{s.name}</span>
                <span className={`rounded border px-2 py-0.5 text-xs font-semibold ${STAGE_STYLES[s.status]}`}>{STAGE_LABELS[s.status]}</span>
                <span className="text-sm text-muted">
                  {s.start_on || s.end_on ? `${shortDate(s.start_on) || "?"} – ${shortDate(s.end_on) || "?"}` : ""}
                  {s.done_on && ` · done ${shortDate(s.done_on)}`}
                </span>
                <span className="ml-auto flex flex-wrap gap-2 text-sm">
                  {s.status === "not_started" && <QuickBtn onClick={() => patch(s, { status: "in_progress" }, `${s.name} started`)}>Start</QuickBtn>}
                  {(s.status === "not_started" || s.status === "in_progress") &&
                    <QuickBtn onClick={() => patch(s, { status: "done" }, `${s.name} done`)}>Mark done</QuickBtn>}
                  {(s.status === "done" || s.status === "skipped") &&
                    <QuickBtn onClick={() => patch(s, { status: "in_progress" })}>Reopen</QuickBtn>}
                  {s.status === "not_started" && <QuickBtn onClick={() => patch(s, { status: "skipped" })}>Not needed</QuickBtn>}
                  <QuickBtn onClick={() => setEditing(s)}>People & dates</QuickBtn>
                </span>
              </div>
              {s.people.length > 0 && (
                <p className="mt-1.5 flex flex-wrap gap-1.5 pl-9">
                  {s.people.map((x) => (
                    <span key={x.id} className="rounded-full bg-fixture-soft px-2.5 py-0.5 text-xs font-medium text-navy">
                      {x.name}{(x.start_on || x.end_on) && <span className="text-muted"> · {shortDate(x.from)}–{shortDate(x.to)}</span>}
                    </span>
                  ))}
                </p>
              )}
              {s.steps.length > 0 && (
                <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 pl-9 text-sm">
                  {s.steps.map((st, i) => (
                    <li key={st.name + i}>
                      <label className="inline-flex cursor-pointer items-center gap-1.5">
                        <input type="checkbox" checked={st.done} className="size-4 accent-navy" disabled={busy === s.id}
                          onChange={() => patch(s, { steps: s.steps.map((x, j) => (j === i ? { ...x, done: !x.done } : x)),
                            ...(s.status === "not_started" ? { status: "in_progress" as const } : {}) })} />
                        <span className={st.done ? "text-muted line-through" : ""}>{st.name}</span>
                      </label>
                      {st.note && <span className="ml-1 text-xs text-draft">({st.note})</span>}
                    </li>
                  ))}
                </ul>
              )}
              {s.notes && <p className="mt-1.5 pl-9 text-sm text-muted">{s.notes}</p>}
            </li>
          ))}
        </ol>
      </Panel>

      <Materials pid={id!} />

      {editing && options && <StageDialog stage={editing} people={options.people} onClose={() => setEditing(null)}
        onSave={async (body) => { if (await patch(editing, body, "Stage saved")) setEditing(null); }} />}
    </>
  );
}

interface ProjectMaterials {
  issued: { item_id: string; code: string; name: string; unit: string; qty: number }[];
  requests: { id: string; item: string; qty: number; unit: string; status: string; requester_name: string; needed_by: string | null }[];
}
const REQ_LABELS: Record<string, string> = { to_procure: "To procure", ordered: "Ordered", received: "Received", cancelled: "Cancelled" };

/** Stock issued to this project (net of returns) and the material requested for it. */
function Materials({ pid }: { pid: string }) {
  const { isAdmin, modules } = useAuth();
  const { data } = useLoad(() => api<ProjectMaterials>(`/api/v1/projects/${pid}/materials`), [pid]);
  if (!data || (!data.issued.length && !data.requests.length)) return null;
  const stock = isAdmin || modules.includes("inventory");
  const qty = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, ""));
  return (
    <div className="mt-5 grid gap-5 lg:grid-cols-2">
      <Panel title="Material issued from stock">
        {data.issued.length === 0 ? <p className="text-sm text-muted">Nothing issued from stores yet.</p> : (
          <ul className="divide-y divide-line text-sm">{data.issued.map((r) => (
            <li key={r.item_id} className="flex justify-between gap-2 py-1.5">
              <span>{stock ? <Link className="text-navy hover:underline" to={`/inventory/${r.item_id}`}>{r.name}</Link> : r.name}
                {r.code && <span className="text-muted"> · {r.code}</span>}</span>
              <span className="tabular-nums">{qty(r.qty)} {r.unit}</span>
            </li>))}</ul>
        )}
      </Panel>
      <Panel title="Material requests" actions={<Link to="/material-requests?view=mine" className="text-sm font-medium text-navy hover:underline">Request material →</Link>}>
        {data.requests.length === 0 ? <p className="text-sm text-muted">None yet.</p> : (
          <ul className="divide-y divide-line text-sm">{data.requests.map((r) => (
            <li key={r.id} className="flex justify-between gap-2 py-1.5">
              <span>{r.item} · {qty(Number(r.qty))} {r.unit}<span className="block text-xs text-muted">{r.requester_name}</span></span>
              <span className="text-muted">{REQ_LABELS[r.status] ?? r.status}</span>
            </li>))}</ul>
        )}
      </Panel>
    </div>
  );
}

function QuickBtn({ onClick, children }: { onClick: () => void; children: string }) {
  return <button type="button" onClick={onClick} className="font-medium text-navy hover:underline">{children}</button>;
}

function useLoadProject(id: string) {
  const r = useLoad(() => api<Project>(`/api/v1/projects/${id}`), [id]);
  const [override, setOverride] = useState<Project | null>(null);
  const data = override && override.id === id ? override : r.data;
  return { data, error: r.error, setData: setOverride };
}

interface Row { person_id: string; start_on: string; end_on: string }

function StageDialog({ stage, people, onClose, onSave }:
  { stage: Stage; people: PersonOption[]; onClose: () => void; onSave: (b: StagePatch) => void }) {
  const [status, setStatus] = useState<StageStatus>(stage.status);
  const [start, setStart] = useState(stage.start_on ?? "");
  const [end, setEnd] = useState(stage.end_on ?? "");
  const [doneOn, setDoneOn] = useState(stage.done_on ?? "");
  const [notes, setNotes] = useState(stage.notes);
  const [steps, setSteps] = useState<Step[]>(stage.steps);
  const [rows, setRows] = useState<Row[]>(stage.people.map((x) => ({ person_id: x.person_id, start_on: x.start_on ?? "", end_on: x.end_on ?? "" })));
  const [pick, setPick] = useState("");
  const free = people.filter((p) => !rows.some((r) => r.person_id === p.id));
  const name = (pid: string) => people.find((p) => p.id === pid)?.name ?? stage.people.find((x) => x.person_id === pid)?.name ?? "Removed person";
  const problem = start && end && end < start ? "The end date is before the start date."
    : rows.find((r) => r.start_on && r.end_on && r.end_on < r.start_on) ? "Someone's end date is before their start date." : "";

  return (
    <Modal open onClose={onClose} title={`${stage.name}: people and dates`}>
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Status">
            {(fid) => <Select id={fid} value={status} onChange={(e) => setStatus(e.target.value as StageStatus)}>
              {(Object.keys(STAGE_LABELS) as StageStatus[]).map((s) => <option key={s} value={s}>{STAGE_LABELS[s]}</option>)}</Select>}
          </Field>
          {status === "done" && <Field label="Done on">{(fid) => <Input id={fid} type="date" value={doneOn} onChange={(e) => setDoneOn(e.target.value)} />}</Field>}
          <Field label="Planned start">{(fid) => <Input id={fid} type="date" value={start} onChange={(e) => setStart(e.target.value)} />}</Field>
          <Field label="Planned end">{(fid) => <Input id={fid} type="date" value={end} min={start || undefined} onChange={(e) => setEnd(e.target.value)} />}</Field>
        </div>

        <div>
          <p className="mb-1 text-sm font-semibold">Who works on it</p>
          <p className="mb-2 text-xs text-muted">Leave someone's dates empty to use the stage's dates.</p>
          <ul className="space-y-1.5">
            {rows.map((r, i) => (
              <li key={r.person_id} className="grid grid-cols-[8rem_1fr_1fr_auto] items-center gap-2">
                <span className="truncate text-sm font-medium">{name(r.person_id)}</span>
                <Input type="date" value={r.start_on} aria-label={`${name(r.person_id)} from`}
                  onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, start_on: e.target.value } : x)))} />
                <Input type="date" value={r.end_on} aria-label={`${name(r.person_id)} to`}
                  onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, end_on: e.target.value } : x)))} />
                <button type="button" className="text-sm font-medium text-danger hover:underline" onClick={() => setRows(rows.filter((_, j) => j !== i))}>Remove</button>
              </li>
            ))}
          </ul>
          <div className="mt-2 flex gap-2">
            <Select value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Add a person" className="flex-1">
              <option value="">Add a person…</option>
              {free.map((p) => <option key={p.id} value={p.id}>{p.name}{p.team ? ` (${p.team})` : ""}</option>)}
            </Select>
            <Button variant="secondary" disabled={!pick} onClick={() => { setRows([...rows, { person_id: pick, start_on: "", end_on: "" }]); setPick(""); }}>Add</Button>
          </div>
        </div>

        {steps.length > 0 && (
          <div>
            <p className="mb-1 text-sm font-semibold">Steps</p>
            {steps.map((st, i) => (
              <div key={st.name + i} className="flex items-center gap-2 py-0.5">
                <input type="checkbox" checked={st.done} className="size-4 accent-navy" aria-label={st.name}
                  onChange={() => setSteps(steps.map((x, j) => (j === i ? { ...x, done: !x.done } : x)))} />
                <span className="w-40 shrink-0 text-sm">{st.name}</span>
                <Input value={st.note} placeholder="Note" aria-label={`${st.name} note`} className="flex-1"
                  onChange={(e) => setSteps(steps.map((x, j) => (j === i ? { ...x, note: e.target.value } : x)))} />
              </div>
            ))}
          </div>
        )}
        <Field label="Notes">{(fid) => <Textarea id={fid} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />}</Field>
        {problem && <p className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">{problem}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button disabled={!!problem} onClick={() => onSave({
            status, start_on: start || null, end_on: end || null, done_on: status === "done" ? doneOn || null : null, notes, steps,
            people: rows.map((r) => ({ person_id: r.person_id, start_on: r.start_on || null, end_on: r.end_on || null })) })}>Save</Button>
        </div>
      </div>
    </Modal>
  );
}
