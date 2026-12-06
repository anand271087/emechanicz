import { useState } from "react";
import { Button, Panel, useToast } from "../../components/ui";
import { apiFetch, del, downloadFile, uploadFiles } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { formatDate } from "../../lib/inr";
import { FileDrop } from "../customer-pos/FileDrop";
import { fileKind, formatSize, KIND_STYLES, tooBig } from "../customer-pos/cpoLogic";
import type { PoFile, Project } from "./projLogic";

const fileUrl = (pid: string, fid: string) => `/api/v1/projects/${pid}/po-files/${fid}`;

async function openPoFile(pid: string, f: PoFile) {
  const tab = window.open("", "_blank");
  const res = await apiFetch(`${fileUrl(pid, f.id)}?inline=true`);
  const url = URL.createObjectURL(await res.blob());
  if (tab) tab.location.href = url;
  else window.location.href = url;
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** The customer's PO copy on the project page: open, download, upload more, delete (uploader or admin). */
export function PoFilesPanel({ p, onChange }: { p: Project; onChange: (p: Project) => void }) {
  const files = p.po_files ?? [];
  const toast = useToast();
  const { isAdmin, session } = useAuth();
  const [busy, setBusy] = useState<string | null>(null);
  const canUpload = !!p.customer_po_id || (!!p.customer_id && !!p.customer_po_no.trim());

  async function run(key: string, fn: () => Promise<void>, done?: string) {
    setBusy(key);
    try {
      await fn();
      if (done) toast(done);
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(null);
    }
  }
  const add = (files: File[]) => {
    const big = tooBig(files);
    if (big) { toast(big, "error"); return; }
    run("upload", async () => onChange(await uploadFiles<Project>(`/api/v1/projects/${p.id}/po-files`, files)),
      `Uploaded ${files.length} file${files.length === 1 ? "" : "s"}`);
  };

  return (
    <Panel title={`Customer PO${p.customer_po_no ? ` ${p.customer_po_no}` : ""}`} className="mb-4">
      {files.length > 0 && (
        <ul className="mb-3 divide-y divide-line">
          {files.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center gap-3 py-2.5">
              <span className={`w-12 rounded-md px-1 py-1.5 text-center text-[11px] font-bold ${KIND_STYLES[fileKind(f.name)] ?? "bg-paper text-muted"}`}>
                {fileKind(f.name)}
              </span>
              <div className="min-w-0 flex-1">
                <button type="button" className="block max-w-full truncate text-left font-medium text-navy hover:underline"
                  onClick={() => openPoFile(p.id, f).catch((e) => toast(e.message, "error"))}>{f.name}</button>
                <p className="text-xs text-muted">{formatSize(f.size)} · added {formatDate(f.created_at.slice(0, 10))}</p>
              </div>
              <Button variant="secondary" onClick={() => openPoFile(p.id, f).catch((e) => toast(e.message, "error"))}>Open</Button>
              <Button variant="secondary" busy={busy === `dl-${f.id}`}
                onClick={() => run(`dl-${f.id}`, () => downloadFile(fileUrl(p.id, f.id)))}>Download</Button>
              {(isAdmin || f.uploaded_by === session?.user.id) && (
                <button type="button" aria-label={`Delete ${f.name}`} title="Delete file"
                  className="grid size-9 place-items-center rounded-md border border-line text-danger hover:bg-danger-soft"
                  onClick={() => {
                    if (!window.confirm(`Delete ${f.name}? It goes from the customer PO too.`)) return;
                    run(`rm-${f.id}`, async () => {
                      await del(fileUrl(p.id, f.id));
                      onChange({ ...p, po_files: files.filter((x) => x.id !== f.id) });
                    }, "File deleted");
                  }}>✕</button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canUpload ? (
        <FileDrop compact onFiles={add}>
          <p className="font-semibold text-navy">{busy === "upload" ? "Uploading…" : files.length ? "Add more: drop here or click" : "Upload the customer PO: drop it here or click"}</p>
          <p className="text-xs text-muted">PDF, Excel, Word, image, email… up to 25 MB each</p>
        </FileDrop>
      ) : (
        <p className="text-sm text-muted">Add the customer and their PO number under Edit details, then upload the PO here.</p>
      )}
    </Panel>
  );
}
