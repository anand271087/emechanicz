import { useState } from "react";
import { useToast } from "../../components/ui";
import { downloadFile, put, uploadFiles } from "../../lib/api";
import { MFG } from "./Jobs";
import {
  MAIN_FILE, mainFiles, MAX_FILE_MB, openJobFile, tooBig, WORK_LABELS, WORK_STYLES, type Job, type WorkStatus,
} from "./mfgLogic";

const fileMB = (size: number) => `${(size / 1024 / 1024).toFixed(size > 1024 * 1024 ? 1 : 2)} MB`;

/** The CNC program (download) or lathe drawing (view and download), shown in the job's material box. */
export function MainFilesBox({ job, mayUpload, mayRemove, onChanged, onRemove }: {
  job: Job; mayUpload: boolean; mayRemove: (uploadedBy: string | null) => boolean; onChanged: () => void;
  onRemove: (fid: string, name: string) => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const main = MAIN_FILE[job.machine];
  const files = mainFiles(job);
  const fail = (e: unknown) => toast((e as Error).message, "error");

  async function upload(list: File[]) {
    const big = tooBig(list);
    if (big) { toast(big, "error"); return; }
    setBusy(true);
    try {
      await uploadFiles(`${MFG}/jobs/${job.id}/files?kind=${main.kind}`, list);
      toast(`${main.label} added`);
      onChanged();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3 rounded-md border border-fixture bg-white px-3 py-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-semibold text-navy">{main.label}</p>
        {mayUpload && (
          <label className={`cursor-pointer text-sm font-medium text-navy hover:underline ${busy ? "pointer-events-none opacity-50" : ""}`}>
            <input type="file" multiple className="sr-only" aria-label={`Upload ${main.inText}`}
              onChange={(e) => { const fs = [...(e.target.files ?? [])]; e.target.value = ""; if (fs.length) upload(fs); }} />
            {busy ? "Uploading…" : `+ Upload ${main.inText}`}
          </label>
        )}
      </div>
      {files.length === 0 ? (
        <p className="text-sm text-muted">No {main.inText} yet{mayUpload ? ` (any type, up to ${MAX_FILE_MB} MB)` : ""}.</p>
      ) : (
        <ul className="divide-y divide-line text-sm">
          {files.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-1.5">
              <span className="min-w-0 truncate font-medium text-ink">📄 {f.name} <span className="text-xs font-normal text-muted">{fileMB(f.size)}</span></span>
              <span className="flex shrink-0 items-center gap-2">
                {job.machine === "lathe" && (
                  <button type="button" className="rounded-md border border-line px-2.5 py-1 text-xs font-semibold text-navy hover:border-navy"
                    onClick={() => openJobFile(job.id, f).catch(fail)}>View</button>
                )}
                <button type="button" className="rounded-md bg-navy px-2.5 py-1 text-xs font-semibold text-white hover:bg-navy/90"
                  onClick={() => downloadFile(`${MFG}/jobs/${job.id}/files/${f.id}`).catch(fail)}>Download</button>
                {mayRemove(f.uploaded_by) &&
                  <button type="button" className="text-xs text-danger hover:underline" onClick={() => onRemove(f.id, f.name)}>Remove</button>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Yet to start / In progress / Completed, set by the job's machinist (or the manufacturing team). */
export function WorkStatusPicker({ jobId, value, disabled, onSaved, compact = false }: {
  jobId: string; value: WorkStatus; disabled?: boolean; onSaved: (job: Job) => void; compact?: boolean;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState<WorkStatus | null>(null);

  async function pick(w: WorkStatus) {
    if (w === value) return;
    if (w === "completed" && !window.confirm("Mark this job completed? The manufacturing team will hand it to the store.")) return;
    setBusy(w);
    try {
      const saved = await put<Job>(`${MFG}/jobs/${jobId}/work-status`, { work_status: w });
      toast(`Marked ${WORK_LABELS[w].toLowerCase()}`);
      onSaved(saved);
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="My status for this job">
      {(Object.keys(WORK_LABELS) as WorkStatus[]).map((w) => (
        <button key={w} type="button" aria-pressed={value === w} disabled={disabled || busy !== null} onClick={() => pick(w)}
          className={`rounded-md border font-semibold transition disabled:opacity-50 ${compact ? "px-2 py-0.5 text-xs" : "px-3 py-1.5 text-sm"}
            ${value === w ? WORK_STYLES[w] : "border-line bg-white text-muted hover:border-navy hover:text-navy"}`}>
          {value === w ? "● " : ""}{busy === w ? "Saving…" : WORK_LABELS[w]}
        </button>
      ))}
    </div>
  );
}
