import { useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { Button, EmptyState, ErrorNote, Field, Input, Modal, PageHeader, Select, Spinner, Textarea, useToast } from "../../components/ui";
import { api, del, post, put, uploadFiles } from "../../lib/api";
import { useLoad } from "../../lib/useLoad";
import { guessItem, qtyText as stockQty, type StockOption } from "../inventory/invLogic";
import { PhotoThumb } from "../inventory/ItemPhotos";
import { optionPhoto } from "../inventory/photos";
import StockPicker from "../inventory/StockPicker";
import { dmy } from "../people/peopleLogic";
import {
  counts, groupRequests, lineProblems, linkLabel, matches, MAX_DATASHEET_MB, MR_LABELS, MR_STYLES, openDatasheet, qtyText,
  safeLink, tooBig, type Line, type MaterialRequest, type MrMe, type MrStatus,
} from "./mrLogic";

type Tab = "mine" | "all";
const BASE = "/api/v1/material-requests";
let n = 0;
const newLine = (): Line => ({ key: `l${++n}`, item: "", part_no: "", size: "", grade: "", link: "", qty: "1", unit: "Nos", files: [] });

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
        <p className="text-muted">Ask for anything that needs buying: say what's needed, for which customer and project,
          and list the items with part no, size and grade. It goes straight onto the Items to be procured list; no approval needed.</p>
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
      {editing && <EditDialog me={me} row={editing} onClose={() => { setEditing(null); changed(); }} onSaved={() => { setEditing(null); changed(); }} />}
    </>
  );
}

const FILTERS: [string, string][] = [
  ["open", "Still open"], ["to_procure", "To procure"], ["ordered", "Ordered"], ["received", "Received"], ["cancelled", "Cancelled"], ["", "All"],
];

/** Part no / make, size and grade of a line, as one muted line. */
function details(r: Pick<MaterialRequest, "part_no" | "size" | "grade" | "specification">): string {
  return [r.part_no && `Part no / Make: ${r.part_no}`, r.size && `Size: ${r.size}`, r.grade && `Grade: ${r.grade}`, r.specification]
    .filter(Boolean).join(" · ");
}

function Datasheets({ row }: { row: MaterialRequest }) {
  const toast = useToast();
  if (!row.link && row.files.length === 0) return null;
  return (
    <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs">
      {row.link && <a className="text-navy hover:underline" href={safeLink(row.link)} target="_blank" rel="noopener noreferrer">↗ {linkLabel(row.link)}</a>}
      {row.files.map((f) => (
        <button key={f.id} type="button" className="text-navy hover:underline"
          onClick={() => openDatasheet(row.id, f).catch((e) => toast((e as Error).message, "error"))}>📄 {f.name}</button>
      ))}
    </div>
  );
}

/** Which stock item the line is, and (while it is still open) how much the store has of it. */
function StockNote({ stock, open }: { stock: NonNullable<MaterialRequest["stock"]>; open: boolean }) {
  const label = `${stock.code ? `${stock.code} · ` : ""}${stock.name}`;
  if (stock.issued) return <div className="mt-0.5 text-xs text-muted">Issued from stock: {label}</div>;
  return (
    <div className="mt-0.5 text-xs text-muted">
      Stock item {label}{open && <> · <b className={stock.on_hand > 0 ? "text-sent" : "text-danger"}>{stockQty(stock.on_hand)} {stock.unit} in stock</b></>}
    </div>
  );
}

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
  const groups = groupRequests(rows);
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
        <div className="w-60"><Input type="search" placeholder="Search item, part no, customer…" aria-label="Search" value={search}
          onChange={(e) => setSearch(e.target.value)} /></div>
        {buyer && (
          <p className="ml-auto text-sm text-muted">
            <b className="text-ink">{c.to_procure}</b> to procure · <b className="text-ink">{c.ordered}</b> ordered
            {c.late > 0 && <> · <b className="text-danger">{c.late}</b> past the date needed</>}
            {c.urgent > 0 && <> · <b className="text-ink">{c.urgent}</b> urgent</>}
          </p>
        )}
      </div>
      {groups.length === 0 ? (
        <EmptyState title={buyer ? "Nothing to procure here" : "No requests yet"}
          body={buyer ? "Requests anyone makes show up here straight away." : "Use Request material to ask for parts, tools or consumables."} />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-line bg-white">
          <table className="w-full min-w-[56rem] text-left text-sm">
            <thead className="border-b border-line bg-paper text-muted"><tr>
              <th className="w-16 whitespace-nowrap px-3 py-2 font-medium">Sl no</th>
              <th className="px-3 py-2 font-medium">Description</th>
              <th className="px-3 py-2 text-right font-medium">Quantity</th>
              <th className="px-3 py-2 font-medium">Status</th>
              <th className="px-3 py-2" />
            </tr></thead>
            {groups.map((g) => {
              const h = g[0];
              return (
                <tbody key={h.batch_id} className="border-b-2 border-line last:border-0">
                  <tr className="bg-fixture-soft/40 align-top">
                    <td colSpan={5} className="px-3 py-2">
                      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                        <span className="font-semibold text-ink">{h.summary || g.map((r) => r.item).join(", ")}</span>
                        {h.urgent && <span className="rounded bg-danger-soft px-1.5 py-0.5 text-xs font-semibold text-danger">Urgent</span>}
                        <span className="text-muted">
                          {h.customer || "No customer"} · {h.project_title || "No project"}
                        </span>
                        <span className="ml-auto text-muted">
                          {buyer && <>{h.requester_name}, {dmy(h.created_at.slice(0, 10))} · </>}
                          Needed by {h.needed_by ? dmy(h.needed_by) : "—"}
                          {h.late && <b className="ml-1 font-medium text-danger">past the date</b>}
                        </span>
                      </div>
                      {h.notes && <p className="mt-0.5 text-sm text-ink"><span className="text-muted">Note to purchase:</span> {h.notes}</p>}
                    </td>
                  </tr>
                  {g.map((r) => {
                    const mayEdit = me.can_procure || r.status === "to_procure";
                    return (
                      <tr key={r.id} className="border-t border-line align-top">
                        <td className="px-3 py-2 tabular-nums text-muted">{r.line_no}</td>
                        <td className="px-3 py-2">
                          <div className="flex items-start gap-3">
                            {r.stock && r.stock.images.length > 0 &&
                              <PhotoThumb itemId={r.stock.id} name={r.stock.name} images={r.stock.images} path={optionPhoto} size="size-12" />}
                            <div className="min-w-0">
                              <div className="font-medium text-ink">{r.item}</div>
                              {details(r) && <div className="text-muted">{details(r)}</div>}
                              <Datasheets row={r} />
                              {r.stock && <StockNote stock={r.stock} open={r.status === "to_procure" || r.status === "ordered"} />}
                            </div>
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{qtyText(Number(r.qty))} {r.unit}</td>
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
              );
            })}
          </table>
        </div>
      )}
      {moving && <StatusDialog me={me} row={moving} onClose={() => setMoving(null)} onSaved={() => { setMoving(null); onChanged(); }} />}
      {issuing && <IssueDialog me={me} row={issuing} onClose={() => setIssuing(null)} onSaved={() => { setIssuing(null); onChanged(); }} />}
    </>
  );
}

interface Head {
  summary: string; customer_id: string; project_id: string; project_name: string; needed_by: string; urgent: boolean; notes: string;
}

/** What is needed in one line, customer, project (tracked or typed), date, urgency and the note to purchase. */
function HeadFields({ me, h, set, children }: { me: MrMe; h: Head; set: (patch: Partial<Head>) => void; children?: ReactNode }) {
  function pickProject(id: string) {
    const p = me.projects.find((x) => x.id === id);
    set({ project_id: id, ...(p?.customer_id ? { customer_id: p.customer_id } : {}) });
  }
  return (
    <>
      <Field label="What is needed (in one line)">
        {(fid) => <Input id={fid} value={h.summary} maxLength={300} placeholder="e.g. Fasteners and sensors for the EOL tester fixture"
          onChange={(e) => set({ summary: e.target.value })} />}
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Customer">
          {(fid) => <Select id={fid} value={h.customer_id} onChange={(e) => set({ customer_id: e.target.value })}>
            <option value="">No customer (general / stock)</option>
            {me.customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>}
        </Field>
        <Field label="Project">
          {(fid) => <Select id={fid} value={h.project_id} onChange={(e) => pickProject(e.target.value)}>
            <option value="">Not a tracked project</option>
            {me.projects.map((p) => <option key={p.id} value={p.id}>{p.title}{p.customer ? ` · ${p.customer}` : ""}</option>)}
          </Select>}
        </Field>
      </div>
      {!h.project_id && (
        <Field label="Project details (optional)">
          {(fid) => <Input id={fid} value={h.project_name} maxLength={300} placeholder="Project name, machine or job no"
            onChange={(e) => set({ project_name: e.target.value })} />}
        </Field>
      )}
      {children}
      <div className="grid items-end gap-3 sm:grid-cols-2">
        <Field label="Needed by (optional)">{(fid) => <Input id={fid} type="date" value={h.needed_by} min={me.today} onChange={(e) => set({ needed_by: e.target.value })} />}</Field>
        <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" checked={h.urgent} onChange={(e) => set({ urgent: e.target.checked })} /> Urgent</label>
      </div>
      <Field label="Note to the purchase team (optional)">
        {(fid) => <Textarea id={fid} rows={2} value={h.notes} placeholder="e.g. Preferred vendor, approved makes, deliver to assembly"
          onChange={(e) => set({ notes: e.target.value })} />}
      </Field>
    </>
  );
}

function Small({ label, children, className = "" }: { label: string; children: ReactNode; className?: string }) {
  return <label className={`block ${className}`}><span className="mb-0.5 block text-xs font-medium text-muted">{label}</span>{children}</label>;
}

/** One line's fields: description, quantity, unit, part no / make, size, grade and link, each labelled. */
function LineFields({ l, set, autoFocus }: { l: Line; set: (patch: Partial<Line>) => void; autoFocus?: boolean }) {
  return (
    <>
      <div className="grid grid-cols-[1fr_5rem_5rem] gap-2 max-sm:grid-cols-[1fr_4.5rem_4.5rem]">
        <Small label="Description"><Input value={l.item} placeholder="e.g. Hex socket head bolt" autoFocus={autoFocus}
          onChange={(e) => set({ item: e.target.value })} /></Small>
        <Small label="Quantity"><Input inputMode="decimal" value={l.qty} onChange={(e) => set({ qty: e.target.value })} /></Small>
        <Small label="Unit"><Input value={l.unit} onChange={(e) => set({ unit: e.target.value })} /></Small>
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        <Small label="Part no / Make"><Input value={l.part_no} placeholder="e.g. 912-M6 / Unbrako" onChange={(e) => set({ part_no: e.target.value })} /></Small>
        <Small label="Size"><Input value={l.size} placeholder="e.g. M6 × 20" onChange={(e) => set({ size: e.target.value })} /></Small>
        <Small label="Grade"><Input value={l.grade} placeholder="e.g. SS304, 12.9" onChange={(e) => set({ grade: e.target.value })} /></Small>
      </div>
      <Small label="Link, if we have one"><Input type="url" value={l.link} placeholder="Product page or datasheet web address"
        onChange={(e) => set({ link: e.target.value })} /></Small>
    </>
  );
}

function FilePick({ n, onPick }: { n: number; onPick: (files: File[]) => void }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-1 text-sm font-medium text-navy hover:underline">
      <input type="file" multiple className="sr-only" aria-label={`Upload datasheet ${n}`}
        onChange={(e) => { onPick([...(e.target.files ?? [])]); e.target.value = ""; }} />
      + Upload datasheet
    </label>
  );
}

const emptyHead = (): Head => ({ summary: "", customer_id: "", project_id: "", project_name: "", needed_by: "", urgent: false, notes: "" });
const headForApi = (h: Head) => ({ ...h, customer_id: h.customer_id || null, project_id: h.project_id || null, needed_by: h.needed_by || null });

function RequestDialog({ me, onClose, onSaved }: { me: MrMe; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [h, setH] = useState<Head>(emptyHead());
  const [lines, setLines] = useState<Line[]>([newLine()]);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const setLine = (i: number, patch: Partial<Line>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  async function send() {
    const problems = lineProblems(lines);
    const big = tooBig(lines.flatMap((l) => l.files ?? []));
    setErrors([...problems, ...(big ? [big] : [])]);
    if (problems.length || big) return;
    setBusy(true);
    try {
      const filled = lines.filter((l) => l.item.trim());
      const saved = await post<MaterialRequest[]>(BASE, { ...headForApi(h),
        lines: filled.map((l) => ({ item: l.item, part_no: l.part_no, size: l.size, grade: l.grade, link: l.link,
          qty: Number(l.qty), unit: l.unit })) });
      const failed: string[] = [];
      for (const [i, l] of filled.entries()) {
        if (l.files?.length && saved[i]) {
          await uploadFiles(`${BASE}/${saved[i].id}/files`, l.files).catch((e) => failed.push((e as Error).message));
        }
      }
      if (failed.length) toast(`Request sent, but a datasheet didn't upload: ${failed[0]}`, "error");
      else toast(filled.length === 1 ? "Request sent" : `${filled.length} items requested`);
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
        <HeadFields me={me} h={h} set={(patch) => setH({ ...h, ...patch })}>
          <div className="space-y-2">
            <p className="text-sm font-medium text-ink">Items</p>
            {lines.map((l, i) => (
              <div key={l.key} className="grid grid-cols-[1.75rem_1fr] gap-2 rounded-md border border-line p-2">
                <div className="flex flex-col items-center gap-1 pt-2">
                  <span className="pt-4 text-sm font-semibold tabular-nums text-muted" aria-label={`Sl no ${i + 1}`}>{i + 1}</span>
                  {lines.length > 1 && (
                    <button type="button" aria-label={`Remove item ${i + 1}`} className="text-lg leading-none text-muted hover:text-danger"
                      onClick={() => setLines(lines.filter((_, j) => j !== i))}>×</button>)}
                </div>
                <div className="space-y-2">
                  <LineFields l={l} autoFocus={i === 0} set={(patch) => setLine(i, patch)} />
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                    <FilePick n={i + 1} onPick={(fs) => setLine(i, { files: [...(l.files ?? []), ...fs] })} />
                    {(l.files ?? []).map((f, k) => (
                      <span key={`${f.name}${k}`} className="rounded bg-paper px-2 py-0.5 text-xs">
                        📄 {f.name}
                        <button type="button" aria-label={`Remove ${f.name}`} className="ml-1 text-muted hover:text-danger"
                          onClick={() => setLine(i, { files: (l.files ?? []).filter((_, j) => j !== k) })}>×</button>
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            ))}
            <Button variant="secondary" onClick={() => setLines([...lines, newLine()])}>Add another item</Button>
            <p className="text-xs text-muted">Datasheets: any file type, up to {MAX_DATASHEET_MB} MB each.</p>
          </div>
        </HeadFields>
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
  const [h, setH] = useState<Head>({ summary: row.summary, customer_id: row.customer_id ?? me.projects.find((p) => p.id === row.project_id)?.customer_id ?? "", project_id: row.project_id ?? "",
    project_name: row.project_name, needed_by: row.needed_by ?? "", urgent: row.urgent, notes: row.notes });
  const [l, setL] = useState<Line>({ key: row.id, item: row.item, part_no: row.part_no, size: row.size, grade: row.grade, link: row.link,
    qty: qtyText(Number(row.qty)), unit: row.unit, specification: row.specification });
  const [files, setFiles] = useState(row.files);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function save() {
    const problems = lineProblems([l]);
    if (problems.length) { setError(problems[0].replace("Line 1: ", "")); return; }
    setBusy(true);
    try {
      await put(`${BASE}/${row.id}`, { ...headForApi(h), item: l.item, part_no: l.part_no, size: l.size, grade: l.grade, link: l.link,
        specification: l.specification ?? "", qty: Number(l.qty), unit: l.unit });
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
  async function upload(picked: File[]) {
    const big = tooBig(picked);
    if (big) { setError(big); return; }
    try {
      setFiles((await uploadFiles<MaterialRequest>(`${BASE}/${row.id}/files`, picked)).files);
      toast(picked.length === 1 ? "Datasheet added" : `${picked.length} datasheets added`);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function removeFile(id: string, name: string) {
    if (!window.confirm(`Remove ${name}?`)) return;
    try {
      setFiles((await api<MaterialRequest>(`${BASE}/${row.id}/files/${id}`, { method: "DELETE" })).files);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <Modal open onClose={onClose} title={`Edit item ${row.line_no}: ${row.item}`}>
      <div className="space-y-3">
        <HeadFields me={me} h={h} set={(patch) => setH({ ...h, ...patch })}>
          <div className="space-y-2 rounded-md border border-line p-2">
            <LineFields l={l} set={(patch) => setL({ ...l, ...patch })} />
            {l.specification && <Field label="Specification (older request)">
              {(fid) => <Input id={fid} value={l.specification} onChange={(e) => setL({ ...l, specification: e.target.value })} />}</Field>}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              <FilePick n={row.line_no} onPick={upload} />
              {files.map((f) => (
                <span key={f.id} className="rounded bg-paper px-2 py-0.5 text-xs">
                  <button type="button" className="text-navy hover:underline"
                    onClick={() => openDatasheet(row.id, f).catch((e) => setError((e as Error).message))}>📄 {f.name}</button>
                  <button type="button" aria-label={`Remove ${f.name}`} className="ml-1 text-muted hover:text-danger"
                    onClick={() => removeFile(f.id, f.name)}>×</button>
                </span>
              ))}
            </div>
          </div>
          <p className="text-xs text-muted">What is needed, customer, project, date and the note apply to every item of this request.</p>
        </HeadFields>
        {error && <ErrorNote message={error} />}
        <div className="flex justify-between gap-2">
          <Button variant="secondary" onClick={remove}>Delete item</Button>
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
  const linked = row.stock && options?.some((o) => o.id === row.stock!.id) ? row.stock.id : null;
  const picked = itemId ?? linked ?? (options ? guessItem(options, row.item, [row.part_no, row.size, row.grade, row.specification].join(" "))?.id ?? "" : "");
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
            {(fid) => <StockPicker id={fid} label="Stock item" options={options} value={picked} emptyLabel="Pick the item…" onChange={setItemId} />}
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
