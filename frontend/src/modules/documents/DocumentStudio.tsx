import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Button, EmptyState, ErrorNote, Field, Input, Modal, PageHeader, Select, Spinner, useToast } from "../../components/ui";
import { api, del, post, put } from "../../lib/api";
import { formatDate } from "../../lib/inr";
import type { Customer } from "../../lib/types";
import { useLoad } from "../../lib/useLoad";
import { formatSize } from "../customer-pos/cpoLogic";
import { DocList } from "./DocList";
import { API, type Folder, type StudioDoc } from "./docLogic";

const FOLDER_ICON = (cls: string) => (
  <svg viewBox="0 0 24 24" fill="currentColor" className={cls} aria-hidden="true">
    <path d="M3 6.5A2.5 2.5 0 0 1 5.5 4h4.2l2 2.2h6.8A2.5 2.5 0 0 1 21 8.7v8.8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z" />
  </svg>
);

/** Document Studio home: the two reference folders. */
export default function DocumentStudio() {
  const { data: standard } = useLoad(() => api<StudioDoc[]>(`${API}/documents?area=standard`), []);
  const { data: folders } = useLoad(() => api<Folder[]>(`${API}/folders`), []);
  const programFiles = (folders ?? []).reduce((t, f) => t + f.file_count, 0);
  const tiles = [
    { to: "/documents/standard", title: "Standard Documents", color: "text-[#2f6fb3]",
      body: "Company standard documents for reference: Word or PDF.",
      count: standard ? `${standard.length} document${standard.length === 1 ? "" : "s"}` : "…" },
    { to: "/documents/program", title: "Program Files", color: "text-[#e09a1f]",
      body: "A folder for each customer with their program documents, any file type.",
      count: folders ? `${folders.length} folder${folders.length === 1 ? "" : "s"} · ${programFiles} file${programFiles === 1 ? "" : "s"}` : "…" },
  ];
  return (
    <>
      <PageHeader title="Document Studio" />
      <p className="-mt-2 mb-5 text-muted">Reference documents for the team. Upload, open and download.</p>
      <div className="grid gap-4 sm:grid-cols-2 lg:max-w-4xl">
        {tiles.map((t) => (
          <Link key={t.to} to={t.to} className="group rounded-2xl border border-line bg-white p-6 transition hover:border-navy/40 hover:shadow-md">
            <span className={`grid size-16 place-items-center rounded-full bg-paper ${t.color}`}>{FOLDER_ICON("size-8")}</span>
            <h2 className="mt-4 text-2xl font-bold tracking-tight text-ink group-hover:text-navy">{t.title}</h2>
            <p className="mt-1 text-sm text-muted">{t.body}</p>
            <p className="mt-4 text-[15px] font-medium text-navy">{t.count} ›</p>
          </Link>
        ))}
      </div>
    </>
  );
}

export function StandardDocuments() {
  return (
    <>
      <Crumbs items={[["Document Studio", "/documents"]]} />
      <PageHeader title="Standard Documents" />
      <DocList area="standard" emptyHint="Upload the company's standard documents (Word or PDF) so the team can find them here." />
    </>
  );
}

/** Program Files: one folder per customer. */
export function ProgramFolders() {
  const toast = useToast();
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState(false);
  const { data, error, loading, reload } = useLoad(() => api<Folder[]>(`${API}/folders`), []);
  const shown = (data ?? []).filter((f) => f.name.toLowerCase().includes(search.toLowerCase()));
  return (
    <>
      <Crumbs items={[["Document Studio", "/documents"]]} />
      <PageHeader title="Program Files" actions={<Button onClick={() => setAdding(true)}>New customer folder</Button>} />
      <Input type="search" placeholder="Search folders" value={search} onChange={(e) => setSearch(e.target.value)}
        className="mb-4 sm:max-w-sm" aria-label="Search folders" />
      {error && <ErrorNote message={error} />}
      {loading && !data ? <Spinner /> : shown.length === 0 ? (
        <EmptyState title={search ? "No matching folders" : "No folders yet"}
          body={search ? "Try another name." : "Make a folder for a customer, then upload their program documents into it."}
          action={search ? undefined : <Button onClick={() => setAdding(true)}>New customer folder</Button>} />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {shown.map((f) => (
            <Link key={f.id} to={`/documents/program/${f.id}`}
              className="flex items-center gap-3 rounded-xl border border-line bg-white p-4 transition hover:border-navy/40 hover:shadow-md">
              <span className="text-[#e09a1f]">{FOLDER_ICON("size-10")}</span>
              <span className="min-w-0">
                <span className="block truncate font-semibold text-ink">{f.name}</span>
                <span className="block text-xs text-muted">
                  {f.file_count} file{f.file_count === 1 ? "" : "s"}{f.total_size ? ` · ${formatSize(f.total_size)}` : ""}
                  {f.last_upload && ` · ${formatDate(f.last_upload.slice(0, 10))}`}
                </span>
              </span>
            </Link>
          ))}
        </div>
      )}
      {adding && <FolderDialog folder={null} onClose={() => setAdding(false)}
        onSaved={(f) => { setAdding(false); toast(`Made folder ${f.name}`); reload(); navigate(`/documents/program/${f.id}`); }} />}
    </>
  );
}

export function ProgramFolder() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const { data: folders, error, reload } = useLoad(() => api<Folder[]>(`${API}/folders`), []);
  const folder = folders?.find((f) => f.id === id);
  if (error) return <ErrorNote message={error} />;
  if (!folders) return <Spinner />;
  if (!folder) return <ErrorNote message="Folder not found" />;
  return (
    <>
      <Crumbs items={[["Document Studio", "/documents"], ["Program Files", "/documents/program"]]} />
      <PageHeader title={folder.name} actions={<>
        <Button variant="secondary" onClick={() => setEditing(true)}>Rename</Button>
        <Button variant="secondary" onClick={async () => {
          if (!confirm(`Delete the folder ${folder.name}? It must be empty.`)) return;
          try { await del(`${API}/folders/${folder.id}`); toast("Folder deleted"); navigate("/documents/program"); }
          catch (e) { toast((e as Error).message); }
        }}>Delete folder</Button>
      </>} />
      {folder.customers && folder.customers.company_name !== folder.name && (
        <p className="-mt-2 mb-3 text-sm text-muted">Customer: {folder.customers.company_name}</p>
      )}
      {folder.notes && <p className="-mt-1 mb-3 whitespace-pre-line text-sm text-muted">{folder.notes}</p>}
      <DocList area="program" folderId={folder.id} emptyHint="Upload this customer's program documents: specs, test plans, programs, drawings, photos." />
      {editing && <FolderDialog folder={folder} onClose={() => setEditing(false)}
        onSaved={() => { setEditing(false); toast("Saved"); reload(); }} />}
    </>
  );
}

function FolderDialog({ folder, onClose, onSaved }: { folder: Folder | null; onClose: () => void; onSaved: (f: Folder) => void }) {
  const { data: customers } = useLoad(() => api<Customer[]>("/api/v1/customers"), []);
  const [customerId, setCustomerId] = useState(folder?.customer_id ?? "");
  const [name, setName] = useState(folder?.name ?? "");
  const [notes, setNotes] = useState(folder?.notes ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit() {
    setBusy(true);
    setError("");
    try {
      onSaved(folder ? await put<Folder>(`${API}/folders/${folder.id}`, { name, notes })
        : await post<Folder>(`${API}/folders`, { name, customer_id: customerId || null, notes }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open onClose={onClose} title={folder ? "Rename folder" : "New customer folder"}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {!folder && (
          <Field label="Customer" hint="The folder is named after the customer; change the name below if you like.">
            {(fid) => (
              <Select id={fid} value={customerId} autoFocus onChange={(e) => {
                setCustomerId(e.target.value);
                setName(customers?.find((c) => c.id === e.target.value)?.company_name ?? name);
              }}>
                <option value="">Pick a customer…</option>
                {(customers ?? []).map((c) => <option key={c.id} value={c.id}>{c.company_name}</option>)}
              </Select>
            )}
          </Field>
        )}
        <Field label="Folder name">{(fid) => <Input id={fid} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        <Field label="Notes (optional)">{(fid) => <Input id={fid} value={notes} onChange={(e) => setNotes(e.target.value)} />}</Field>
        {error && <ErrorNote message={error} />}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" busy={busy} disabled={!name.trim() && !customerId}>{folder ? "Save" : "Make folder"}</Button>
        </div>
      </form>
    </Modal>
  );
}

function Crumbs({ items }: { items: [string, string][] }) {
  return (
    <p className="mb-1 text-sm">
      {items.map(([label, to]) => (
        <span key={to}><Link to={to} className="font-medium text-navy hover:underline">{label}</Link><span className="px-1.5 text-muted">›</span></span>
      ))}
    </p>
  );
}
