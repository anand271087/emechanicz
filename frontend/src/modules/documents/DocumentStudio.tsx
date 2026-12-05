import { Fragment, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Button, EmptyState, ErrorNote, Field, Input, Modal, PageHeader, Panel, Select, Spinner, useToast } from "../../components/ui";
import { api, del, downloadFile, post, put } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { formatDate } from "../../lib/inr";
import type { Customer } from "../../lib/types";
import { useLoad } from "../../lib/useLoad";
import { formatSize } from "../customer-pos/cpoLogic";
import { DOWNLOAD_ICON } from "../customer-pos/FileDrop";
import { ActivityList, DocList } from "./DocList";
import { ACTION_LABELS, API, type Area, type DocAction, type Folder, type PeriodSummary, type StudioDoc } from "./docLogic";

const FOLDER_ICON = (cls: string) => (
  <svg viewBox="0 0 24 24" fill="currentColor" className={cls} aria-hidden="true">
    <path d="M3 6.5A2.5 2.5 0 0 1 5.5 4h4.2l2 2.2h6.8A2.5 2.5 0 0 1 21 8.7v8.8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z" />
  </svg>
);
const AREA = {
  standard: { title: "Standard Documents", path: "/documents/standard", color: "text-[#2f6fb3]", newFolder: "New category folder" },
  program: { title: "Program Files", path: "/documents/program", color: "text-[#e09a1f]", newFolder: "New customer folder" },
} as const;

/** Document Studio home: the two reference areas. */
export default function DocumentStudio() {
  const { isAdmin } = useAuth();
  const { data: loose } = useLoad(() => api<StudioDoc[]>(`${API}/documents?area=standard`), []);
  const { data: stdFolders } = useLoad(() => api<Folder[]>(`${API}/folders?area=standard`), []);
  const { data: folders } = useLoad(() => api<Folder[]>(`${API}/folders`), []);
  const count = (fs?: Folder[] | null) => (fs ?? []).reduce((t, f) => t + f.file_count, 0);
  const stdCount = (loose?.length ?? 0) + count(stdFolders);
  const programFiles = count(folders);
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const tiles = [
    { to: AREA.standard.path, title: AREA.standard.title, color: AREA.standard.color,
      body: "Company standard documents for reference, in a folder per category: Word or PDF.",
      count: loose && stdFolders ? `${plural(stdFolders.length, "folder")} · ${plural(stdCount, "document")}` : "…" },
    { to: AREA.program.path, title: AREA.program.title, color: AREA.program.color,
      body: "A folder for each customer with their program documents, any file type.",
      count: folders ? `${plural(folders.length, "folder")} · ${plural(programFiles, "file")}` : "…" },
  ];
  return (
    <>
      <PageHeader title="Document Studio" actions={isAdmin && <Link to="/documents/activity"><Button variant="secondary">Activity</Button></Link>} />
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

/** The folder grid of one area; Standard Documents also lists files not in any folder below it. */
function Folders({ area }: { area: Area }) {
  const toast = useToast();
  const navigate = useNavigate();
  const { isAdmin } = useAuth();
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState(false);
  const { data, error, loading, reload } = useLoad(() => api<Folder[]>(`${API}/folders?area=${area}`), [area]);
  const a = AREA[area];
  const shown = (data ?? []).filter((f) => f.name.toLowerCase().includes(search.toLowerCase()));
  return (
    <>
      <Crumbs items={[["Document Studio", "/documents"]]} />
      <PageHeader title={a.title} actions={<>
        {isAdmin && <Link to={`/documents/activity?area=${area}`}><Button variant="secondary">Activity</Button></Link>}
        <Button onClick={() => setAdding(true)}>{a.newFolder}</Button>
      </>} />
      <Input type="search" placeholder="Search folders" value={search} onChange={(e) => setSearch(e.target.value)}
        className="mb-4 sm:max-w-sm" aria-label="Search folders" />
      {error && <ErrorNote message={error} />}
      {loading && !data ? <Spinner /> : shown.length === 0 ? (
        area === "program" || search ? (
          <EmptyState title={search ? "No matching folders" : "No folders yet"}
            body={search ? "Try another name." : "Make a folder for a customer, then upload their program documents into it."}
            action={search ? undefined : <Button onClick={() => setAdding(true)}>{a.newFolder}</Button>} />
        ) : <p className="mb-4 text-sm text-muted">No category folders yet. Make one (e.g. Quality, HR policies, Templates) to group documents.</p>
      ) : (
        <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {shown.map((f) => (
            <Link key={f.id} to={`${a.path}/${f.id}`}
              className="flex items-center gap-3 rounded-xl border border-line bg-white p-4 transition hover:border-navy/40 hover:shadow-md">
              <span className={a.color}>{FOLDER_ICON("size-10")}</span>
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
      {area === "standard" && (<>
        <h2 className="mb-2 text-lg font-bold text-navy">Not in a folder</h2>
        <DocList area="standard" emptyHint="Upload documents here, or open a category folder and upload them there." />
      </>)}
      {adding && <FolderDialog area={area} folder={null} onClose={() => setAdding(false)}
        onSaved={(f) => { setAdding(false); toast(`Made folder ${f.name}`); reload(); navigate(`${a.path}/${f.id}`); }} />}
    </>
  );
}

export const StandardDocuments = () => <Folders area="standard" />;
export const ProgramFolders = () => <Folders area="program" />;

/** One folder: its files, Download all (zip), rename, delete and (admins) its activity. */
function FolderPage({ area }: { area: Area }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { isAdmin } = useAuth();
  const [editing, setEditing] = useState(false);
  const [zipping, setZipping] = useState(false);
  const [showLog, setShowLog] = useState(false);
  const [version, setVersion] = useState(0);
  const { data: folders, error, reload } = useLoad(() => api<Folder[]>(`${API}/folders?area=${area}`), [area, version]);
  const a = AREA[area];
  const folder = folders?.find((f) => f.id === id);
  if (error) return <ErrorNote message={error} />;
  if (!folders) return <Spinner />;
  if (!folder) return <ErrorNote message="Folder not found" />;
  return (
    <>
      <Crumbs items={[["Document Studio", "/documents"], [a.title, a.path]]} />
      <PageHeader title={folder.name} actions={<>
        <Button variant="secondary" busy={zipping} disabled={!folder.file_count} onClick={async () => {
          setZipping(true);
          try { await downloadFile(`${API}/folders/${folder.id}/zip`); setVersion((v) => v + 1); } catch (e) { toast((e as Error).message, "error"); }
          finally { setZipping(false); }
        }}><span className="inline-flex items-center gap-1.5">{DOWNLOAD_ICON}Download all (zip)</span></Button>
        {isAdmin && <Button variant="secondary" onClick={() => setShowLog(!showLog)}>{showLog ? "Hide activity" : "Activity"}</Button>}
        <Button variant="secondary" onClick={() => setEditing(true)}>Rename</Button>
        <Button variant="secondary" onClick={async () => {
          if (!confirm(`Delete the folder ${folder.name}? It must be empty.`)) return;
          try { await del(`${API}/folders/${folder.id}`); toast("Folder deleted"); navigate(a.path); }
          catch (e) { toast((e as Error).message, "error"); }
        }}>Delete folder</Button>
      </>} />
      {folder.customers && folder.customers.company_name !== folder.name && (
        <p className="-mt-2 mb-3 text-sm text-muted">Customer: {folder.customers.company_name}</p>
      )}
      {folder.notes && <p className="-mt-1 mb-3 whitespace-pre-line text-sm text-muted">{folder.notes}</p>}
      {showLog && isAdmin && (
        <Panel title="Who did what in this folder" className="mb-4"><ActivityList query={`folder_id=${folder.id}`} version={version} /></Panel>
      )}
      <DocList area={area} folderId={folder.id} onChange={() => setVersion((v) => v + 1)}
        emptyHint={area === "program" ? "Upload this customer's program documents: specs, test plans, programs, drawings, photos."
          : "Upload this category's documents (Word or PDF)."} />
      {editing && <FolderDialog area={area} folder={folder} onClose={() => setEditing(false)}
        onSaved={() => { setEditing(false); toast("Saved"); reload(); }} />}
    </>
  );
}

export const ProgramFolder = () => <FolderPage area="program" />;
export const StandardFolder = () => <FolderPage area="standard" />;

function FolderDialog({ area, folder, onClose, onSaved }:
  { area: Area; folder: Folder | null; onClose: () => void; onSaved: (f: Folder) => void }) {
  const program = area === "program";
  const { data: customers } = useLoad(() => (program ? api<Customer[]>("/api/v1/customers") : Promise.resolve([] as Customer[])), [program]);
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
        : await post<Folder>(`${API}/folders`, { area, name, customer_id: customerId || null, notes }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open onClose={onClose} title={folder ? "Rename folder" : AREA[area].newFolder}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {!folder && program && (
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
        <Field label={program ? "Folder name" : "Category"} hint={program ? undefined : "e.g. Quality, HR policies, Templates, Certificates"}>
          {(fid) => <Input id={fid} value={name} autoFocus={!program && !folder} onChange={(e) => setName(e.target.value)} />}
        </Field>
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

const ACTIONS: DocAction[] = ["upload", "view", "download", "delete"];

/** Admins: uploads, opens, downloads and deletes per month, quarter or financial year, with who did them. */
export function DocActivity() {
  const [params, setParams] = useSearchParams();
  const area = params.get("area") ?? "";
  const [period, setPeriod] = useState<"month" | "quarter" | "year">("month");
  const [open, setOpen] = useState<string | null>(null);
  const { data, error } = useLoad(() => api<PeriodSummary[]>(`${API}/activity/summary?period=${period}&area=${area}`), [period, area]);
  return (
    <>
      <Crumbs items={[["Document Studio", "/documents"]]} />
      <PageHeader title="Document activity">
        <p className="text-muted">Who uploaded, opened, downloaded and deleted files. Only admins see this.</p>
      </PageHeader>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div role="radiogroup" aria-label="Period" className="flex rounded-full border border-line bg-white p-1">
          {(["month", "quarter", "year"] as const).map((p) => (
            <button key={p} type="button" role="radio" aria-checked={period === p} onClick={() => setPeriod(p)}
              className={`rounded-full px-4 py-1.5 text-sm font-semibold ${period === p ? "bg-navy text-white" : "text-navy hover:bg-paper"}`}>
              {p === "month" ? "Monthly" : p === "quarter" ? "Quarterly" : "Yearly"}
            </button>
          ))}
        </div>
        <div className="w-52">
          <Select aria-label="Area" value={area} onChange={(e) => setParams(e.target.value ? { area: e.target.value } : {})}>
            <option value="">All documents</option>
            <option value="program">Program Files</option>
            <option value="standard">Standard Documents</option>
          </Select>
        </div>
      </div>
      {error && <ErrorNote message={error} />}
      {!data ? <Spinner /> : data.length === 0 ? <EmptyState title="No activity yet" body="Uploads, downloads and deletes show here." /> : (
        <div className="overflow-x-auto rounded-lg border border-line bg-white">
          <table className="w-full min-w-[40rem] text-left text-sm">
            <thead className="bg-fixture-soft text-navy">
              <tr>
                <th className="px-4 py-2.5 font-semibold">{period === "month" ? "Month" : period === "quarter" ? "Quarter" : "Financial year"}</th>
                {ACTIONS.map((a) => <th key={a} className="px-4 py-2.5 text-right font-semibold">{ACTION_LABELS[a]}</th>)}
                <th className="w-24" />
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.map((g) => (<Fragment key={g.key}>
                <tr className="cursor-pointer hover:bg-paper" onClick={() => setOpen(open === g.key ? null : g.key)}>
                  <td className="px-4 py-2.5 font-semibold">{g.label}</td>
                  {ACTIONS.map((a) => <td key={a} className={`px-4 py-2.5 text-right tabular-nums ${a === "delete" && g[a] ? "font-semibold text-danger" : ""}`}>{g[a]}</td>)}
                  <td className="px-4 py-2.5 text-right text-sm font-medium text-navy">{open === g.key ? "Hide" : "By person"}</td>
                </tr>
                {open === g.key && g.people.map((p) => (
                  <tr key={`${g.key}-${p.name}`} className="bg-paper/60">
                    <td className="py-2 pl-8 pr-4">{p.name}</td>
                    {ACTIONS.map((a) => <td key={a} className="px-4 py-2 text-right tabular-nums text-muted">{p[a] || "—"}</td>)}
                    <td />
                  </tr>
                ))}
              </Fragment>))}
            </tbody>
          </table>
        </div>
      )}
      <Panel title="Latest activity" className="mt-5">
        <ActivityList query={area ? `area=${area}` : ""} showFolder />
      </Panel>
    </>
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
