import { useEffect, useRef, useState } from "react";
import { Button, EmptyState, ErrorNote, Input, Spinner, useToast } from "../../components/ui";
import { api, apiFetch, del, downloadFile } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { formatDate } from "../../lib/inr";
import { useLoad } from "../../lib/useLoad";
import { fileKind, formatSize, KIND_STYLES } from "../customer-pos/cpoLogic";
import { DOWNLOAD_ICON, FileDrop, UPLOAD_ICON } from "../customer-pos/FileDrop";
import {
  ACTION_LABELS, ACTION_STYLES, API, isWordOrPdf, MAX_DOC_MB, openDoc, STANDARD_ACCEPT, when, type ActivityRow, type StudioDoc,
} from "./docLogic";
import { Modal } from "../../components/ui";

/** Files in one place (Standard Documents, or one Program Files folder): upload, search, open, download, delete. */
export function DocList({ area, folderId, emptyHint, onChange }:
  { area: "standard" | "program"; folderId?: string; emptyHint: string; onChange?: () => void }) {
  const toast = useToast();
  const { session, isAdmin } = useAuth();
  const me = session?.user.id;
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [history, setHistory] = useState<StudioDoc | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const standard = area === "standard";

  useEffect(() => {
    const t = setTimeout(() => setQuery(search), 250);
    return () => clearTimeout(t);
  }, [search]);

  const { data, error: loadError, loading, reload } = useLoad(() => api<StudioDoc[]>(
    `${API}/documents?area=${area}&folder_id=${folderId ?? ""}&search=${encodeURIComponent(query)}`), [area, folderId, query]);

  async function upload(files: File[]) {
    setError("");
    const wrong = standard ? files.filter((f) => !isWordOrPdf(f.name)).map((f) => f.name) : [];
    const big = files.filter((f) => f.size > MAX_DOC_MB * 1024 * 1024).map((f) => f.name);
    if (wrong.length) return setError(`Standard documents must be Word or PDF: ${wrong.join(", ")}`);
    if (big.length) return setError(`Larger than ${MAX_DOC_MB} MB: ${big.join(", ")}`);
    const form = new FormData();
    form.append("area", area);
    form.append("folder_id", folderId ?? "");
    files.forEach((f) => form.append("files", f));
    setBusy("upload");
    try {
      await apiFetch(`${API}/documents`, { method: "POST", body: form });
      toast(`Uploaded ${files.length} file${files.length === 1 ? "" : "s"}`);
      await reload();
      onChange?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  return (
    <div>
      <FileDrop compact onFiles={upload}>
        <p className="font-semibold text-navy">{busy === "upload" ? "Uploading…" : "Drop files here, or click to choose"}</p>
        <p className="text-xs text-muted">
          {standard ? "Word (.doc, .docx) or PDF" : "Any type: PDF, Word, Excel, programs, drawings, photos"} · several at once · up to {MAX_DOC_MB} MB each
        </p>
      </FileDrop>
      {error && <div className="mt-2"><ErrorNote message={error} /></div>}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Input type="search" placeholder="Search file names" value={search} onChange={(e) => setSearch(e.target.value)}
          className="sm:max-w-sm" aria-label="Search files" />
        <Button variant="secondary" onClick={() => picker.current?.click()}>
          <span className="inline-flex items-center gap-1.5">{UPLOAD_ICON}Upload</span>
        </Button>
        <input ref={picker} type="file" multiple hidden accept={standard ? STANDARD_ACCEPT : undefined}
          onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ""; if (f.length) upload(f); }} />
      </div>

      {loadError && <ErrorNote message={loadError} />}
      {loading && !data ? <Spinner /> : data && data.length === 0 ? (
        <div className="mt-4">
          <EmptyState title={query ? "No matching files" : "No files yet"} body={query ? "Try another search." : emptyHint} />
        </div>
      ) : data && (
        <ul className="mt-4 divide-y divide-line overflow-hidden rounded-lg border border-line bg-white">
          {data.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <span className={`w-12 rounded-md px-1 py-1.5 text-center text-[11px] font-bold ${KIND_STYLES[fileKind(d.name)] ?? "bg-paper text-muted"}`}>
                {fileKind(d.name)}
              </span>
              <div className="min-w-0 flex-1">
                <button type="button" className="block max-w-full truncate text-left font-medium text-navy hover:underline"
                  onClick={() => openDoc(d).then(() => onChange?.()).catch((e) => toast(e.message))}>{d.name}</button>
                <p className="text-xs text-muted">
                  {formatSize(d.size)} · {formatDate(d.created_at.slice(0, 10))}{d.uploaded_by_email && ` · ${d.uploaded_by_email}`}
                </p>
              </div>
              <Button variant="secondary" busy={busy === `dl-${d.id}`} onClick={async () => {
                setBusy(`dl-${d.id}`);
                try { await downloadFile(`${API}/documents/${d.id}`); onChange?.(); } catch (e) { toast((e as Error).message); } finally { setBusy(""); }
              }}>
                <span className="inline-flex items-center gap-1.5">{DOWNLOAD_ICON}Download</span>
              </Button>
              {isAdmin && (
                <button type="button" className="text-sm font-medium text-navy hover:underline" onClick={() => setHistory(d)}
                  title="Who uploaded, opened, downloaded this file">History</button>
              )}
              {(isAdmin || d.uploaded_by === me) && (
                <button type="button" aria-label={`Delete ${d.name}`} title="Delete"
                  className="grid size-9 place-items-center rounded-md border border-line text-danger hover:bg-danger-soft"
                  onClick={async () => {
                    if (!confirm(`Delete ${d.name}?`)) return;
                    try { await del(`${API}/documents/${d.id}`); toast("Deleted"); await reload(); onChange?.(); } catch (e) { toast((e as Error).message); }
                  }}>✕</button>
              )}
            </li>
          ))}
        </ul>
      )}
      {history && (
        <Modal open onClose={() => setHistory(null)} title={`History: ${history.name}`}>
          <ActivityList query={`document_id=${history.id}`} />
        </Modal>
      )}
    </div>
  );
}

/** Admins: the activity log for a file, a folder or an area, newest first. */
export function ActivityList({ query, version = 0, showFolder = false }: { query: string; version?: number; showFolder?: boolean }) {
  const { data, error } = useLoad(() => api<ActivityRow[]>(`${API}/activity?${query}`), [query, version]);
  if (error) return <ErrorNote message={error} />;
  if (!data) return <Spinner />;
  if (!data.length) return <p className="text-sm text-muted">Nothing recorded yet.</p>;
  return (
    <ul className="max-h-[28rem] divide-y divide-line overflow-y-auto text-sm">
      {data.map((r) => (
        <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
          <span className={`w-24 rounded-full px-2 py-0.5 text-center text-xs font-semibold ${ACTION_STYLES[r.action]}`}>{ACTION_LABELS[r.action]}</span>
          <span className="font-medium">{r.user_name}</span>
          <span className="min-w-0 flex-1 truncate text-muted">
            {r.document_name}{showFolder && r.folder_name ? ` · ${r.folder_name}` : ""}
          </span>
          <span className="whitespace-nowrap text-xs tabular-nums text-muted">{when(r.at)}</span>
        </li>
      ))}
    </ul>
  );
}
