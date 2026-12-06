import { useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Button, ErrorNote, Field, Input, Modal, PageHeader, Panel, Select, Spinner, Textarea, useToast } from "../../components/ui";
import { api, del, post, uploadFiles } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useLoad } from "../../lib/useLoad";
import { dmy } from "../people/peopleLogic";
import { JobDialog, MaterialChip, MFG } from "./Jobs";
import {
  FLOW, isMachine, JOB_LABELS, JOB_STYLES, MACHINES, MAIN_FILE, MAX_FILE_MB, nextStatus, openJobFile, otherFiles, qtyText, deptText, tooBig,
  WORK_LABELS, WORK_STYLES, workOpen, type Job, type JobStatus, type MfgMe,
} from "./mfgLogic";
import { MainFilesBox, WorkStatusPicker } from "./WorkBits";

const ACTION: Partial<Record<JobStatus, string>> = { accepted: "Accept", completed: "Mark completed", given_to_store: "Give to store" };

export default function JobPage() {
  const { machine, id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { isAdmin, session, modules } = useAuth();
  const [version, setVersion] = useState(0);
  const [moving, setMoving] = useState<JobStatus | null>(null);
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState("");
  const [noteBusy, setNoteBusy] = useState(false);
  const { data: me } = useLoad(() => api<MfgMe>(`${MFG}/me`), []);
  const { data: job, error } = useLoad(() => api<Job>(`${MFG}/jobs/${id}`), [id, version]);
  if (error) return <ErrorNote message={error} />;
  if (!job || !me || !isMachine(machine)) return <Spinner />;
  const changed = () => setVersion((v) => v + 1);
  const mine = job.requested_by === session?.user.id;
  const mayEdit = me.can_manage || (mine && job.status === "requested");
  const next = nextStatus(job.status);
  const back = `/manufacturing/${machine}`;

  async function remove() {
    if (!window.confirm(`Delete ${job!.job_no}?`)) return;
    try {
      await del(`${MFG}/jobs/${job!.id}`);
      toast("Job deleted");
      navigate(back);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }
  async function upload(files: File[]) {
    const big = tooBig(files);
    if (big) { toast(big, "error"); return; }
    try {
      await uploadFiles(`${MFG}/jobs/${job!.id}/files`, files);
      toast(files.length === 1 ? "File added" : `${files.length} files added`);
      changed();
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }
  async function removeFile(fid: string, name: string) {
    if (!window.confirm(`Remove ${name}?`)) return;
    try {
      await api(`${MFG}/jobs/${job!.id}/files/${fid}`, { method: "DELETE" });
      changed();
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }
  async function addNote() {
    setNoteBusy(true);
    try {
      await post(`${MFG}/jobs/${job!.id}/notes`, { text: note });
      setNote("");
      changed();
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setNoteBusy(false);
    }
  }
  async function removeNote(nid: string) {
    if (!window.confirm("Delete this update?")) return;
    try {
      await api(`${MFG}/jobs/${job!.id}/notes/${nid}`, { method: "DELETE" });
      changed();
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }

  const stepDate: Partial<Record<JobStatus, string | null>> = {
    requested: job.created_at.slice(0, 10), accepted: job.accepted_on, completed: job.completed_on, given_to_store: job.stored_on,
  };
  const reached = FLOW.indexOf(job.status);
  const facts: [string, ReactNode][] = [
    ["Requested by", deptText(job) ? `${job.requester_name} · ${deptText(job)}` : job.requester_name],
    ["Customer", job.customer || "—"],
    ["Project", job.project_id && (isAdmin || modules.includes("projects")) ? <Link key="p" className="text-navy hover:underline" to={`/projects/${job.project_id}`}>{job.project_title}</Link> : job.project_title || "—"],
    ["Quantity", `${qtyText(Number(job.qty))} ${job.unit}`],
    ["Drawing no", job.drawing_no || "—"],
    ["Needed by", job.needed_by ? `${dmy(job.needed_by)}${job.late ? " (past the date)" : ""}` : "—"],
    ["Machinist", job.assigned_name || "Not assigned yet"],
  ];

  return (
    <>
      <Link to={back} className="text-sm font-medium text-navy hover:underline">← {MACHINES[machine]} jobs</Link>
      <PageHeader title={`${job.job_no} · ${job.part_name}`} actions={<>
        {mayEdit && <Button variant="secondary" onClick={() => setEditing(true)}>Edit</Button>}
        {mayEdit && (job.status === "requested" || job.status === "cancelled" || isAdmin) &&
          <Button variant="secondary" onClick={remove}>Delete</Button>}
        {me.can_manage && next && <Button onClick={() => setMoving(next)}>{ACTION[next]}</Button>}
      </>}>
        <p className="flex flex-wrap items-center gap-2 text-muted">
          <span className={`rounded px-2 py-0.5 text-xs font-semibold ${JOB_STYLES[job.status]}`}>{JOB_LABELS[job.status]}</span>
          {job.urgent && <span className="rounded bg-danger-soft px-1.5 py-0.5 text-xs font-semibold text-danger">Urgent</span>}
          <MaterialChip job={job} />
          <span>asked by <b className="text-ink">{job.requester_name}</b></span>
          {job.status_note && <span>{job.status_note}</span>}
        </p>
      </PageHeader>

      <ol className="mb-5 grid grid-cols-4 gap-2" aria-label="Progress">
        {FLOW.map((s) => {
          const done = !!stepDate[s];
          return (
            <li key={s} className={`rounded-lg border px-3 py-2 ${done ? "border-navy/30 bg-fixture-soft" : "border-line bg-white"}`}>
              <p className={`text-sm font-semibold ${done ? "text-navy" : "text-muted"}`}>{done ? "✓ " : ""}{JOB_LABELS[s]}</p>
              <p className="text-xs text-muted">{stepDate[s] ? dmy(stepDate[s]!) : "—"}
                {s === "given_to_store" && job.store_received_by ? ` · ${job.store_received_by}` : ""}</p>
            </li>
          );
        })}
      </ol>

      {me.can_manage && (
        <div className="mb-5 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted">Also:</span>
          {job.status !== "on_hold" && job.status !== "cancelled" && job.status !== "given_to_store" &&
            <Button variant="secondary" onClick={() => setMoving("on_hold")}>Put on hold</Button>}
          {job.status !== "cancelled" && job.status !== "given_to_store" &&
            <Button variant="secondary" onClick={() => setMoving("cancelled")}>Cancel job</Button>}
          {(job.status === "on_hold" || job.status === "cancelled") &&
            <Button variant="secondary" onClick={() => setMoving(job.accepted_on ? "accepted" : "requested")}>Reopen</Button>}
          {job.status !== "requested" && job.status !== "on_hold" && job.status !== "cancelled" &&
            <Button variant="secondary" onClick={() => setMoving(FLOW[Math.max(0, reached - 1)])}>Step back</Button>}
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[3fr_2fr]">
        <div className="space-y-5">
          <Panel title={`Material and ${MAIN_FILE[job.machine].inText}`}>
            <MaterialChip job={job} big />
            <MainFilesBox job={job} mayUpload onChanged={changed} onRemove={removeFile}
              mayRemove={(by) => me.can_manage || by === session?.user.id} />
          </Panel>
          <Panel title="Machinist's status">
            <div className="flex flex-wrap items-center justify-between gap-3">
              {job.can_set_work && workOpen(job.status) ? (
                <WorkStatusPicker jobId={job.id} value={job.work_status} onSaved={changed} />
              ) : (
                <span className={`rounded-md border px-3 py-1.5 text-sm font-semibold ${WORK_STYLES[job.work_status]}`}>{WORK_LABELS[job.work_status]}</span>
              )}
              <span className="text-sm text-muted">{job.assigned_name ? <>Machinist: <b className="text-ink">{job.assigned_name}</b></> : "No machinist assigned yet"}</span>
            </div>
            {job.can_set_work && !workOpen(job.status) && (
              <p className="mt-2 text-xs text-muted">This job is {JOB_LABELS[job.status].toLowerCase()}; the manufacturing team has to reopen it before the status can change.</p>
            )}
            {job.can_set_work && workOpen(job.status) && (
              <p className="mt-2 text-xs text-muted">In progress accepts the job; Completed marks it completed for the store.</p>
            )}
          </Panel>
          <Panel title="Job details">
            <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-3">
              {facts.map(([k, v]) => <div key={k}><dt className="text-muted">{k}</dt><dd className="font-medium text-ink">{v}</dd></div>)}
            </dl>
            {job.notes && <p className="mt-4 rounded-md bg-paper px-3 py-2 text-sm"><span className="text-muted">Note to the machine shop:</span> {job.notes}</p>}
          </Panel>
          <Panel title="Other design files" actions={
            <label className="inline-flex cursor-pointer items-center gap-1 text-sm font-medium text-navy hover:underline">
              <input type="file" multiple className="sr-only" aria-label="Upload other design files"
                onChange={(e) => { const fs = [...(e.target.files ?? [])]; e.target.value = ""; if (fs.length) upload(fs); }} />
              + Upload
            </label>}>
            {otherFiles(job).length === 0 ? <p className="text-sm text-muted">No other files. Add CAD files, photos or references (up to {MAX_FILE_MB} MB each).</p> : (
              <ul className="divide-y divide-line text-sm">
                {otherFiles(job).map((f) => (
                  <li key={f.id} className="flex items-center justify-between gap-3 py-1.5">
                    <button type="button" className="truncate text-left text-navy hover:underline"
                      onClick={() => openJobFile(job.id, f).catch((e) => toast((e as Error).message, "error"))}>📄 {f.name}</button>
                    <span className="flex shrink-0 items-center gap-3 text-xs text-muted">
                      {(f.size / 1024 / 1024).toFixed(f.size > 1024 * 1024 ? 1 : 2)} MB
                      {(me.can_manage || f.uploaded_by === session?.user.id) &&
                        <button type="button" className="text-danger hover:underline" onClick={() => removeFile(f.id, f.name)}>Remove</button>}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
        <Panel title="Progress notes">
          <div className="mb-3 space-y-2">
            <Textarea aria-label="New update" rows={2} value={note} placeholder="e.g. Setup done, first piece checked OK"
              onChange={(e) => setNote(e.target.value)} />
            <div className="flex justify-end"><Button busy={noteBusy} disabled={!note.trim()} onClick={addNote}>Add update</Button></div>
          </div>
          {job.notes_log.length === 0 ? <p className="text-sm text-muted">No updates yet.</p> : (
            <ul className="space-y-3 text-sm">
              {job.notes_log.map((n) => (
                <li key={n.id} className="border-l-2 border-line pl-3">
                  <p className="text-xs text-muted">{dmy(n.on_date)} · {n.by_name}
                    {(isAdmin || n.created_by === session?.user.id) &&
                      <button type="button" className="ml-2 text-danger hover:underline" onClick={() => removeNote(n.id)}>Delete</button>}</p>
                  <p className="whitespace-pre-line text-ink">{n.text}</p>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      {moving && <StatusDialog me={me} job={job} status={moving} onClose={() => setMoving(null)} onSaved={() => { setMoving(null); changed(); }} />}
      {editing && <JobDialog me={me} machine={machine} job={job} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); changed(); }} />}
    </>
  );
}

function StatusDialog({ me, job, status, onClose, onSaved }:
  { me: MfgMe; job: Job; status: JobStatus; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [on, setOn] = useState(me.today);
  const [note, setNote] = useState("");
  const [person, setPerson] = useState(job.assigned_person_id ?? "");
  const [receivedBy, setReceivedBy] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const needsNote = status === "on_hold" || status === "cancelled";
  const dated = status === "accepted" || status === "completed" || status === "given_to_store";

  async function save() {
    setBusy(true);
    setError("");
    try {
      await post(`${MFG}/jobs/${job.id}/status`, { status, note, on_date: dated ? on : null, store_received_by: receivedBy,
        ...(status === "accepted" ? { assigned_person_id: person || null } : {}) });
      toast(`${job.job_no}: ${JOB_LABELS[status].toLowerCase()}`);
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={`${job.job_no} · ${JOB_LABELS[status]}`}>
      <div className="space-y-3">
        <p className="text-sm text-muted">{job.part_name}, {qtyText(Number(job.qty))} {job.unit} · asked by {job.requester_name}{deptText(job) ? ` (${deptText(job)})` : ""}.</p>
        {status === "accepted" && (
          <Field label="Machinist">
            {(fid) => <Select id={fid} value={person} onChange={(e) => setPerson(e.target.value)}>
              <option value="">Not assigned yet</option>
              {me.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>}
          </Field>
        )}
        {status === "given_to_store" && (
          <Field label="Received in store by (optional)">
            {(fid) => <Input id={fid} value={receivedBy} placeholder="Name of the store person" onChange={(e) => setReceivedBy(e.target.value)} />}
          </Field>
        )}
        {dated && <Field label="Date">{(fid) => <Input id={fid} type="date" value={on} max={me.today} onChange={(e) => setOn(e.target.value)} />}</Field>}
        <Field label={needsNote ? "Why?" : "Note (optional)"}>
          {(fid) => <Input id={fid} value={note} placeholder={status === "on_hold" ? "e.g. Waiting for material" : status === "cancelled" ? "e.g. Design changed" : ""}
            onChange={(e) => setNote(e.target.value)} />}
        </Field>
        {error && <ErrorNote message={error} />}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button busy={busy} disabled={(needsNote && !note.trim()) || (dated && !on)} onClick={save}>Save</Button>
        </div>
      </div>
    </Modal>
  );
}
