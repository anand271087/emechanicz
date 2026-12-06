import { useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Button, EmptyState, ErrorNote, Field, Input, Modal, PageHeader, Select, Spinner, Textarea, useToast } from "../../components/ui";
import { api, post, put, uploadFiles } from "../../lib/api";
import { useLoad } from "../../lib/useLoad";
import { dmy } from "../people/peopleLogic";
import {
  counts, deptOf, deptText, findMaterial, isMachine, JOB_LABELS, MAIN_FILE, mainFiles, WORK_LABELS, WORK_STYLES, JOB_STYLES, MACHINES, matches, MAX_FILE_MB, qtyText, SHAPES, sizeText, stockText, tooBig,
  type Job, type Machine, type MfgMe, type Shape, type Team,
} from "./mfgLogic";

export const MFG = "/api/v1/manufacturing";
type Scope = "all" | "mine";

/** CNC or lathe jobs: everyone sees and raises their own; the manufacturing team sees every job. */
export default function Jobs() {
  const { machine } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const [raising, setRaising] = useState(false);
  const { data: me, error } = useLoad(() => api<MfgMe>(`${MFG}/me`), []);
  if (!isMachine(machine)) return <ErrorNote message="No such machine." />;
  if (error) return <ErrorNote message={error} />;
  if (!me) return <Spinner />;
  const scope: Scope = me.can_manage && params.get("view") !== "mine" ? "all" : "mine";
  const name = MACHINES[machine];

  return (
    <>
      <PageHeader title={`${name} jobs`} actions={<Button onClick={() => setRaising(true)}>New {name} job</Button>}>
        <p className="text-muted">Parts to be made on the {machine === "cnc" ? "CNC" : "lathe"} for any team: customer, project,
          material, size, quantity and the program or drawing. The machine shop accepts, completes and hands them to the store.</p>
      </PageHeader>
      {me.can_manage && (
        <div role="tablist" className="mb-4 flex flex-wrap gap-1 border-b border-line">
          {([["all", "All jobs"], ["mine", "Jobs I asked for"]] as [Scope, string][]).map(([k, label]) => (
            <button key={k} role="tab" aria-selected={scope === k} type="button" onClick={() => setParams(k === "all" ? {} : { view: "mine" })}
              className={`-mb-px border-b-2 px-4 py-2 text-sm font-semibold ${scope === k ? "border-navy text-navy" : "border-transparent text-muted hover:text-navy"}`}>
              {label}
            </button>
          ))}
        </div>
      )}
      <JobList key={`${machine}-${scope}`} me={me} machine={machine} scope={scope} />
      {raising && <JobDialog me={me} machine={machine} onClose={() => setRaising(false)}
        onSaved={(j) => navigate(`/manufacturing/${machine}/${j.id}`)} />}
    </>
  );
}

const FILTERS: [string, string][] = [
  ["open", "Still open"], ["requested", "Requested"], ["accepted", "Accepted"], ["on_hold", "On hold"],
  ["completed", "Completed"], ["given_to_store", "Given to store"], ["cancelled", "Cancelled"], ["", "All"],
];

function JobList({ me, machine, scope }: { me: MfgMe; machine: Machine; scope: Scope }) {
  const [status, setStatus] = useState(scope === "all" ? "open" : "");
  const [projectId, setProjectId] = useState("");
  const [search, setSearch] = useState("");
  const { data, error } = useLoad(
    () => api<Job[]>(`${MFG}/jobs?machine=${machine}&scope=${scope}&status=${status}&project_id=${projectId}`),
    [machine, scope, status, projectId]);
  if (error) return <ErrorNote message={error} />;
  if (!data) return <Spinner />;
  const rows = data.filter((j) => matches(j, search));
  const c = counts(data);

  return (
    <>
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <div className="w-40"><Select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
          {FILTERS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}</Select></div>
        <div className="w-56"><Select aria-label="Project" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
          <option value="">All projects</option>
          {me.projects.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</Select></div>
        <div className="w-60"><Input type="search" placeholder="Search part, drawing, material…" aria-label="Search" value={search}
          onChange={(e) => setSearch(e.target.value)} /></div>
        <p className="ml-auto text-sm text-muted">
          <b className="text-ink">{c.requested}</b> requested · <b className="text-ink">{c.accepted}</b> accepted
          {c.late > 0 && <> · <b className="text-danger">{c.late}</b> past the date needed</>}
          {c.urgent > 0 && <> · <b className="text-ink">{c.urgent}</b> urgent</>}
        </p>
      </div>
      {rows.length === 0 ? (
        <EmptyState title="No jobs here" body={`Use New ${MACHINES[machine]} job to ask the machine shop for a part.`} />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-line bg-white">
          <table className="w-full min-w-[60rem] text-left text-sm">
            <thead className="border-b border-line bg-paper text-muted"><tr>
              <th className="px-3 py-2 font-medium">Job</th>
              <th className="px-3 py-2 font-medium">Part</th>
              <th className="px-3 py-2 font-medium">Material · Grade · Size</th>
              <th className="px-3 py-2 text-right font-medium">Qty</th>
              <th className="px-3 py-2 font-medium">Customer · Project</th>
              <th className="px-3 py-2 font-medium">Requested by</th>
              <th className="px-3 py-2 font-medium">Needed by</th>
              <th className="px-3 py-2 font-medium">Status</th>
            </tr></thead>
            <tbody>
              {rows.map((j) => (
                <tr key={j.id} className="border-b border-line last:border-0 align-top hover:bg-paper/60">
                  <td className="whitespace-nowrap px-3 py-2">
                    <Link className="font-semibold text-navy hover:underline" to={`/manufacturing/${machine}/${j.id}`}>{j.job_no}</Link>
                    {mainFiles(j).length > 0 && <div className="text-xs font-medium text-navy">📄 {MAIN_FILE[j.machine].label}</div>}
                    {j.files.length > mainFiles(j).length &&
                      <div className="text-xs text-muted">+ {j.files.length - mainFiles(j).length} other file{j.files.length - mainFiles(j).length > 1 ? "s" : ""}</div>}
                  </td>
                  <td className="px-3 py-2"><div className="font-medium text-ink">{j.part_name}</div>
                    {j.drawing_no && <div className="text-xs text-muted">Drg {j.drawing_no}</div>}</td>
                  <td className="px-3 py-2"><MaterialChip job={j} /></td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{qtyText(Number(j.qty))} {j.unit}</td>
                  <td className="px-3 py-2">{j.customer || <span className="text-muted">No customer</span>}
                    <div className="text-xs text-muted">{j.project_title || "No project"}</div></td>
                  <td className="px-3 py-2">{j.requester_name}{deptText(j) && <div className="text-xs text-muted">{deptText(j)}</div>}</td>
                  <td className="whitespace-nowrap px-3 py-2">
                    {j.needed_by ? dmy(j.needed_by) : <span className="text-muted">—</span>}
                    {j.urgent && <span className="ml-1.5 rounded bg-danger-soft px-1.5 py-0.5 text-xs font-semibold text-danger">Urgent</span>}
                    {j.late && <div className="text-xs font-medium text-danger">Past the date</div>}
                  </td>
                  <td className="px-3 py-2">
                    <span className={`rounded px-2 py-0.5 text-xs font-semibold ${JOB_STYLES[j.status]}`}>{JOB_LABELS[j.status]}</span>
                    {j.assigned_name && <div className="mt-1 text-xs text-muted">{j.assigned_name}</div>}
                    {j.status === "accepted" && (
                      <span className={`mt-1 inline-block rounded border px-1.5 text-[11px] font-semibold ${WORK_STYLES[j.work_status ?? "not_started"]}`}>
                        {WORK_LABELS[j.work_status ?? "not_started"]}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

interface Form {
  team: Team; customer_id: string; project_id: string; project_name: string; part_name: string; drawing_no: string;
  material: string; grade: string; size: string; qty: string; unit: string; needed_by: string; urgent: boolean; notes: string; assigned_person_id: string;
  requester_name: string; shape: Shape; length_mm: string; width_mm: string; thickness_mm: string; dia_mm: string;
}

const numText = (v: number | null) => (v == null ? "" : String(v));
const numOrNull = (v: string) => (v.trim() === "" ? null : Number(v));

/** The board / bar and its size in mm, highlighted wherever a job is shown. */
export function MaterialChip({ job, big = false }: { job: Pick<Job, "material" | "size"> & { grade?: string }; big?: boolean }) {
  if (!job.material && !job.size && !job.grade) return <span className="text-muted">—</span>;
  return (
    <span className={`inline-flex flex-wrap items-center gap-x-1.5 rounded-md border border-fixture bg-fixture-soft px-2 py-0.5 ${big ? "text-base" : "text-sm"}`}>
      {job.material && <b className="text-navy">{job.material}</b>}
      {job.grade && <span className="rounded bg-white/80 px-1 text-xs font-semibold text-muted">{job.grade}</span>}
      {job.size && <span className="font-semibold tabular-nums text-ink">{job.size}</span>}
    </span>
  );
}

/** Raise a new job (with program / design files) or edit one. */
export function JobDialog({ me, machine, job, onClose, onSaved }:
  { me: MfgMe; machine: Machine; job?: Job; onClose: () => void; onSaved: (j: Job) => void }) {
  const toast = useToast();
  const [f, setF] = useState<Form>(job ? {
    team: job.team, customer_id: job.customer_id ?? "", project_id: job.project_id ?? "", project_name: job.project_name,
    part_name: job.part_name, drawing_no: job.drawing_no, material: job.material, grade: job.grade ?? "", size: job.size, qty: qtyText(Number(job.qty)),
    unit: job.unit, needed_by: job.needed_by ?? "", urgent: job.urgent, notes: job.notes, assigned_person_id: job.assigned_person_id ?? "",
    requester_name: job.requester_name, shape: job.shape ?? "", length_mm: numText(job.length_mm), width_mm: numText(job.width_mm),
    thickness_mm: numText(job.thickness_mm), dia_mm: numText(job.dia_mm),
  } : { team: me.team, customer_id: "", project_id: "", project_name: "", part_name: "", drawing_no: "", material: "", grade: "", size: "",
    qty: "1", unit: "Nos", needed_by: "", urgent: false, notes: "", assigned_person_id: "",
    requester_name: me.my_name, shape: machine === "lathe" ? "rod" : "plate", length_mm: "", width_mm: "", thickness_mm: "", dia_mm: "" });
  const [files, setFiles] = useState<File[]>([]);
  const [mainUp, setMainUp] = useState<File[]>([]);
  const main = MAIN_FILE[machine];
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<Form>) => setF({ ...f, ...patch });
  const q = Number(f.qty);
  const stock = findMaterial(me.materials, f.material, f.grade);
  const dept = deptOf(me.departments ?? {}, f.requester_name);

  function pickProject(id: string) {
    const p = me.projects.find((x) => x.id === id);
    set({ project_id: id, ...(p?.customer_id ? { customer_id: p.customer_id } : {}) });
  }

  async function save() {
    if (!f.part_name.trim()) { setError("Say what part is to be made."); return; }
    if (!(q > 0)) { setError("The quantity must be more than 0."); return; }
    const dims = (["length_mm", "width_mm", "thickness_mm", "dia_mm"] as const).map((k) => numOrNull(f[k]));
    if (dims.some((v) => v != null && !(v > 0))) { setError("Sizes in mm must be numbers above 0."); return; }
    const big = tooBig([...mainUp, ...files]);
    if (big) { setError(big); return; }
    setBusy(true);
    setError("");
    try {
      const body = { ...f, machine, qty: q, customer_id: f.customer_id || null, project_id: f.project_id || null,
        needed_by: f.needed_by || null, assigned_person_id: f.assigned_person_id || null, length_mm: numOrNull(f.length_mm),
        width_mm: numOrNull(f.width_mm), thickness_mm: numOrNull(f.thickness_mm), dia_mm: numOrNull(f.dia_mm) };
      let saved = job ? await put<Job>(`${MFG}/jobs/${job.id}`, body) : await post<Job>(`${MFG}/jobs`, body);
      try {
        if (mainUp.length) saved = await uploadFiles<Job>(`${MFG}/jobs/${saved.id}/files?kind=${main.kind}`, mainUp);
        if (files.length) saved = await uploadFiles<Job>(`${MFG}/jobs/${saved.id}/files`, files);
      } catch (e) {
        toast(`Job saved, but the files didn't upload: ${(e as Error).message}`, "error");
      }
      toast(job ? "Job saved" : `${saved.job_no} sent to the machine shop`);
      onSaved(saved);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={job ? `Edit ${job.job_no}` : `New ${MACHINES[machine]} job`}>
      <div className="space-y-3">
        <div className="grid items-start gap-3 sm:grid-cols-[3fr_2fr]">
          {me.can_manage ? (
            <Field label="Requested by (name)" hint={job ? undefined : "You, unless you're raising it for someone else"}>
              {(fid) => <Input id={fid} value={f.requester_name} list="mfg-requesters" placeholder="Name of the person asking"
                onChange={(e) => set({ requester_name: e.target.value })} />}
            </Field>
          ) : (
            <div>
              <p className="mb-1 text-sm font-medium text-muted">Requested by</p>
              <p className="rounded-md border border-line bg-paper px-3 py-2 text-sm font-semibold text-ink">{f.requester_name}</p>
              <p className="mt-1 text-xs text-muted">From your sign-in</p>
            </div>
          )}
          <div>
            <p className="mb-1 text-sm font-medium text-muted">Department</p>
            <p className="rounded-md border border-line bg-paper px-3 py-2 text-sm" aria-live="polite">{dept === undefined
              ? <span className="text-muted">{f.requester_name.trim() ? "Not in People" : "Pick a name"}</span>
              : dept ? <b className="text-ink">{dept}</b> : <span className="text-muted">No department in People</span>}</p>
          </div>
        </div>
        <datalist id="mfg-requesters">{me.requesters.map((n) => <option key={n} value={n} />)}</datalist>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Customer">
            {(fid) => <Select id={fid} value={f.customer_id} onChange={(e) => set({ customer_id: e.target.value })}>
              <option value="">No customer (internal)</option>
              {me.customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>}
          </Field>
          <Field label="Project">
            {(fid) => <Select id={fid} value={f.project_id} onChange={(e) => pickProject(e.target.value)}>
              <option value="">Not a tracked project</option>
              {me.projects.map((p) => <option key={p.id} value={p.id}>{p.title}{p.customer ? ` · ${p.customer}` : ""}</option>)}
            </Select>}
          </Field>
        </div>
        {!f.project_id && (
          <Field label="Project details (optional)">
            {(fid) => <Input id={fid} value={f.project_name} placeholder="Project name, machine or job no" onChange={(e) => set({ project_name: e.target.value })} />}
          </Field>
        )}
        <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
          <Field label="Part to be made">{(fid) => <Input id={fid} value={f.part_name} autoFocus={!job} placeholder="e.g. Locating pin"
            onChange={(e) => set({ part_name: e.target.value })} />}</Field>
          <Field label="Drawing no (optional)">{(fid) => <Input id={fid} value={f.drawing_no} onChange={(e) => set({ drawing_no: e.target.value })} />}</Field>
        </div>
        <fieldset className="rounded-lg border-2 border-fixture bg-fixture-soft/60 px-3 pb-3 pt-1">
          <legend className="px-1 text-sm font-semibold text-navy">Material for the {MACHINES[machine]}: board name, grade and size in mm</legend>
          <div className="grid gap-3 sm:grid-cols-[3fr_2fr]">
            <Field label="Board / material name">
              {(fid) => <Input id={fid} value={f.material} list="mfg-materials" placeholder="Pick from the list or type, e.g. Bakelite board"
                onChange={(e) => {
                  const hit = findMaterial(me.materials, e.target.value);
                  const any = me.materials.find((m) => m.name.toLowerCase() === e.target.value.trim().toLowerCase());
                  set({ material: e.target.value, ...(any?.shape ? { shape: any.shape } : {}), ...(hit && !f.grade.trim() ? { grade: hit.grade } : {}) });
                }} />}
            </Field>
            <Field label="Grade / part no">
              {(fid) => <Input id={fid} value={f.grade} list="mfg-grades" placeholder="e.g. 6061-T6, SS304"
                onChange={(e) => {
                  const hit = findMaterial(me.materials, f.material, e.target.value);
                  set({ grade: e.target.value, ...(hit?.shape ? { shape: hit.shape } : {}) });
                }} />}
            </Field>
          </div>
          <datalist id="mfg-materials">{[...new Set(me.materials.map((m) => m.name))].map((n) => {
            const grades = me.materials.filter((m) => m.name === n).map((m) => m.grade).filter(Boolean);
            return <option key={n} value={n}>{grades.join(", ")}</option>;
          })}</datalist>
          <datalist id="mfg-grades">{me.materials.filter((m) => m.grade && (!f.material.trim() || m.name.toLowerCase() === f.material.trim().toLowerCase()))
            .map((m) => <option key={`${m.name}|${m.grade}`} value={m.grade}>{m.size ? `${m.name} · ${m.size}` : m.name}</option>)}</datalist>
          {stock && (stock.size || stockText(stock)) && (
            <p className="mt-1 text-xs text-muted">
              {stock.size && <>Stock size: <b className="text-ink">{stock.size}</b></>}
              {stock.size && stockText(stock) && " · "}
              {stockText(stock) && <>Available: <b className="text-ink">{stockText(stock)}</b>{stock.counted_on && ` as of ${dmy(stock.counted_on)}`}</>}
            </p>
          )}
          <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Shape">
            {(["plate", "rod"] as const).map((sh) => (
              <button key={sh} type="button" aria-pressed={f.shape === sh} onClick={() => set({ shape: sh })}
                className={`rounded-md border px-3 py-1 text-sm font-semibold ${f.shape === sh ? "border-navy bg-navy text-white" : "border-line bg-white"}`}>
                {SHAPES[sh]}</button>
            ))}
            {job && !job.shape && job.size && f.shape === "" && <span className="self-center text-xs text-muted">Older job: size typed as text</span>}
          </div>
          {f.shape === "" ? (
            <Field label="Size" className="mt-2">{(fid) => <Input id={fid} value={f.size} onChange={(e) => set({ size: e.target.value })} />}</Field>
          ) : (
            <div className="mt-2 grid grid-cols-3 gap-2">
              {(f.shape === "plate" ? [["length_mm", "Length (mm)"], ["width_mm", "Width (mm)"], ["thickness_mm", "Thickness (mm)"]]
                : [["dia_mm", "Diameter Ø (mm)"], ["length_mm", "Length (mm)"]] as const).map(([k, label]) => (
                <Field key={k} label={label}>{(fid) => <Input id={fid} inputMode="decimal" value={f[k as keyof Form] as string}
                  onChange={(e) => set({ [k]: e.target.value } as Partial<Form>)} />}</Field>
              ))}
            </div>
          )}
          {f.shape !== "" && (f.material || sizeText(f.shape, { length_mm: numOrNull(f.length_mm), width_mm: numOrNull(f.width_mm),
            thickness_mm: numOrNull(f.thickness_mm), dia_mm: numOrNull(f.dia_mm) })) && (
            <p className="mt-2 text-sm">Shows as <MaterialChip job={{ material: f.material.trim(), grade: f.grade.trim(), size: sizeText(f.shape, { length_mm: numOrNull(f.length_mm),
              width_mm: numOrNull(f.width_mm), thickness_mm: numOrNull(f.thickness_mm), dia_mm: numOrNull(f.dia_mm) }) }} /></p>
          )}
          <div className="mt-3 rounded-md border border-fixture bg-white px-3 py-2">
            <label className="inline-flex cursor-pointer items-center gap-1 text-sm font-semibold text-navy hover:underline">
              <input type="file" multiple className="sr-only" aria-label={`Upload ${main.inText}`}
                onChange={(e) => { setMainUp([...mainUp, ...(e.target.files ?? [])]); e.target.value = ""; }} />
              + Upload {main.inText}
            </label>
            <span className="ml-2 text-xs text-muted">{machine === "cnc" ? "The program the CNC runs" : "The drawing the lathe works from"};
              any type, up to {MAX_FILE_MB} MB each.</span>
            {(job ? mainFiles(job).length > 0 : false) && (
              <p className="mt-1 text-xs text-muted">Already attached: {mainFiles(job!).map((x) => x.name).join(", ")}</p>
            )}
            {mainUp.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-2">
                {mainUp.map((x, k) => (
                  <span key={`${x.name}${k}`} className="rounded bg-fixture-soft px-2 py-0.5 text-xs font-medium">📄 {x.name}
                    <button type="button" aria-label={`Remove ${x.name}`} className="ml-1 text-muted hover:text-danger"
                      onClick={() => setMainUp(mainUp.filter((_, j) => j !== k))}>×</button></span>
                ))}
              </div>
            )}
          </div>
        </fieldset>
        <div className="grid items-end gap-3 grid-cols-2 sm:grid-cols-4">
          <Field label="Quantity">{(fid) => <Input id={fid} inputMode="decimal" value={f.qty} onChange={(e) => set({ qty: e.target.value })} />}</Field>
          <Field label="Unit">{(fid) => <Input id={fid} value={f.unit} onChange={(e) => set({ unit: e.target.value })} />}</Field>
          <Field label="Needed by">{(fid) => <Input id={fid} type="date" value={f.needed_by} min={job ? undefined : me.today}
            onChange={(e) => set({ needed_by: e.target.value })} />}</Field>
          <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" checked={f.urgent} onChange={(e) => set({ urgent: e.target.checked })} /> Urgent</label>
        </div>
        {me.can_manage && (
          <Field label="Machinist (optional)">
            {(fid) => <Select id={fid} value={f.assigned_person_id} onChange={(e) => set({ assigned_person_id: e.target.value })}>
              <option value="">Not assigned yet</option>
              {me.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>}
          </Field>
        )}
        <Field label="Note to the machine shop (optional)">
          {(fid) => <Textarea id={fid} rows={2} value={f.notes} placeholder="e.g. Tolerance ±0.02 on Ø20; deburr all edges"
            onChange={(e) => set({ notes: e.target.value })} />}
        </Field>
        {!job && (
          <div>
            <label className="inline-flex cursor-pointer items-center gap-1 text-sm font-medium text-navy hover:underline">
              <input type="file" multiple className="sr-only" aria-label="Upload other design files"
                onChange={(e) => { setFiles([...files, ...(e.target.files ?? [])]); e.target.value = ""; }} />
              + Upload other design files
            </label>
            <span className="ml-2 text-xs text-muted">CAD, photos, references; any type, up to {MAX_FILE_MB} MB each.</span>
            {files.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-2">
                {files.map((x, k) => (
                  <span key={`${x.name}${k}`} className="rounded bg-paper px-2 py-0.5 text-xs">📄 {x.name}
                    <button type="button" aria-label={`Remove ${x.name}`} className="ml-1 text-muted hover:text-danger"
                      onClick={() => setFiles(files.filter((_, j) => j !== k))}>×</button></span>
                ))}
              </div>
            )}
          </div>
        )}
        {error && <ErrorNote message={error} />}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button busy={busy} onClick={save}>{job ? "Save" : "Send to machine shop"}</Button>
        </div>
      </div>
    </Modal>
  );
}
