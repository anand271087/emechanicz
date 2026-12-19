import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Button, EmptyState, ErrorNote, Input, PageHeader, Select, Spinner, useToast } from "../../components/ui";
import { api, uploadFiles } from "../../lib/api";
import { formatDate, formatMoney } from "../../lib/inr";
import { useLoad } from "../../lib/useLoad";
import { CustomerPODialog } from "./CustomerPODialog";
import { formatQty, CPO_STATUS_LABELS, CPO_STATUS_STYLES, openFile, sortCpos, tooBig, type CpoSort, type CpoStatus, type CustomerPo } from "./cpoLogic";
import { UPLOAD_ICON } from "./FileDrop";

export function CpoStatusBadge({ status }: { status: CpoStatus }) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${CPO_STATUS_STYLES[status]}`}>
      <span className="size-1.5 rounded-full bg-current" />{CPO_STATUS_LABELS[status]}
    </span>
  );
}

/** The row's status as a dropdown: picking one saves it straight away. */
function StatusSelect({ cpo, onChanged }: { cpo: CustomerPo; onChanged: () => void }) {
  const toast = useToast();
  const [status, setStatus] = useState<CpoStatus>(cpo.status);
  const [busy, setBusy] = useState(false);

  async function change(next: CpoStatus) {
    const before = status;
    setStatus(next);
    setBusy(true);
    try {
      await api(`/api/v1/customer-pos/${cpo.id}/status`, { method: "PATCH", body: JSON.stringify({ status: next }) });
      toast(`PO ${cpo.po_no}: ${CPO_STATUS_LABELS[next]}`);
      onChanged();
    } catch (e) {
      setStatus(before);
      toast(e instanceof Error ? e.message : "Could not change the status");
    } finally {
      setBusy(false);
    }
  }

  return (
    <select value={status} disabled={busy} onChange={(e) => change(e.target.value as CpoStatus)}
      aria-label={`Status of PO ${cpo.po_no}`} title="Change the status"
      className={`cursor-pointer appearance-none rounded-full border-0 py-1 pl-3 pr-7 text-xs font-semibold outline-offset-2 disabled:opacity-60 ${CPO_STATUS_STYLES[status]}`}
      style={{ backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12'%3E%3Cpath d='M3 4.5l3 3 3-3' fill='none' stroke='%23475569' stroke-width='1.5'/%3E%3C/svg%3E\")", backgroundRepeat: "no-repeat", backgroundPosition: "right 0.5rem center", backgroundSize: "0.75rem" }}>
      {(Object.keys(CPO_STATUS_LABELS) as CpoStatus[]).map((s) => <option key={s} value={s}>{CPO_STATUS_LABELS[s]}</option>)}
    </select>
  );
}

const SHOW_FILES = 2;

/** Upload more files to a customer PO (the icon), and open the ones it has (click a name). */
function FilesCell({ cpo, onChanged }: { cpo: CustomerPo; onChanged: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  async function upload(files: File[]) {
    const big = tooBig(files);
    if (big) { toast(big); return; }
    setBusy(true);
    try {
      await uploadFiles(`/api/v1/customer-pos/${cpo.id}/files`, files);
      toast(`Uploaded ${files.length} file${files.length === 1 ? "" : "s"} to PO ${cpo.po_no}`);
      onChanged();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const more = cpo.files.length - SHOW_FILES;
  return (
    <div className="flex items-center gap-2">
      <label title="Upload files to this PO (any type, up to 25 MB each)"
        className={`grid size-8 shrink-0 cursor-pointer place-items-center rounded-full border border-line text-navy hover:border-navy hover:bg-fixture-soft
          ${busy ? "pointer-events-none animate-pulse opacity-60" : ""}`}>
        <input type="file" multiple className="sr-only" aria-label={`Upload files to PO ${cpo.po_no}`}
          onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ""; if (f.length) upload(f); }} />
        {UPLOAD_ICON}
      </label>
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        {cpo.files.slice(0, SHOW_FILES).map((f) => (
          <button key={f.id} type="button" title={`Open ${f.name}`} onClick={() => openFile(cpo.id, f).catch((err) => toast(err.message))}
            className="max-w-36 truncate rounded-md bg-fixture-soft px-2 py-1 text-xs font-medium text-navy hover:underline">📄 {f.name}</button>
        ))}
        {more > 0 && <Link to={`/customer-pos/${cpo.id}`} className="text-xs font-medium text-navy hover:underline"
          title={cpo.files.slice(SHOW_FILES).map((f) => f.name).join("\n")}>+{more} more</Link>}
        {cpo.files.length === 0 && !busy && <span className="text-xs text-muted">No files</span>}
      </div>
    </div>
  );
}

export default function CustomerPOList() {
  const navigate = useNavigate();
  const toast = useToast();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [sort, setSort] = useState<CpoSort>("date_desc");
  const [uploading, setUploading] = useState<File[] | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setQuery(search), 250);
    return () => clearTimeout(t);
  }, [search]);

  const { data, error, loading, reload } = useLoad(
    () => api<CustomerPo[]>(`/api/v1/customer-pos?search=${encodeURIComponent(query)}&status=${status}`), [query, status]);
  const rows = data && sortCpos(data, sort);
  const dateSorted = sort !== "added";

  return (
    <>
      <PageHeader title="Customer POs" actions={
        <Button onClick={() => setUploading([])}><span className="inline-flex items-center gap-2">{UPLOAD_ICON}Upload customer PO</span></Button>} />

      <div className="mb-4 flex flex-wrap gap-2">
        <Input type="search" placeholder="Search customer, PO no, project or file name" value={search}
          onChange={(e) => setSearch(e.target.value)} className="sm:max-w-sm" aria-label="Search customer POs" />
        <Select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status" className="sm:w-48">
          <option value="">Status</option>
          {(Object.keys(CPO_STATUS_LABELS) as CpoStatus[]).map((s) => <option key={s} value={s}>{CPO_STATUS_LABELS[s]}</option>)}
        </Select>
      </div>

      {error && <ErrorNote message={error} />}
      {loading && !data ? <Spinner /> : data && data.length === 0 ? (
        query || status ? <EmptyState title="No matching customer POs" body="Try another search or status." /> : (
          <EmptyState title="No customer POs yet" body="Upload the PO file a customer sent you: PDF, Excel, Word or a photo."
            action={<Button onClick={() => setUploading([])}>Upload customer PO</Button>} />
        )
      ) : data && (
        <div className="overflow-hidden rounded-lg border border-line bg-white">
          <table className="hidden w-full text-left md:table">
            <thead className="border-b border-line bg-fixture-soft text-sm text-navy">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Customer</th>
                <th className="px-4 py-2.5 font-semibold">PO no</th>
                <th className="px-4 py-2.5 font-semibold" aria-sort={dateSorted ? (sort === "date_desc" ? "descending" : "ascending") : "none"}>
                  <button type="button" onClick={() => setSort(sort === "date_desc" ? "date_asc" : "date_desc")}
                    title="Sort by PO date" className="inline-flex items-center gap-1 font-semibold hover:underline">
                    Date<span aria-hidden className={dateSorted ? "" : "text-muted"}>{sort === "date_asc" ? "▲" : sort === "date_desc" ? "▼" : "↕"}</span>
                  </button>
                </th>
                <th className="px-4 py-2.5 font-semibold">Project</th>
                <th className="px-4 py-2.5 text-right font-semibold">Qty</th>
                <th className="px-4 py-2.5 text-right font-semibold">Value</th>
                <th className="px-4 py-2.5 font-semibold">Status</th>
                <th className="px-4 py-2.5 font-semibold">Files</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows!.map((c) => (
                <tr key={c.id} className="cursor-pointer hover:bg-paper" onClick={() => navigate(`/customer-pos/${c.id}`)}>
                  <td className="px-4 py-3 font-medium">{c.customers?.company_name}</td>
                  <td className="px-4 py-3 font-semibold text-navy">
                    <Link to={`/customer-pos/${c.id}`} onClick={(e) => e.stopPropagation()}>{c.po_no}</Link>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-muted">{c.po_date ? formatDate(c.po_date) : "—"}</td>
                  <td className="px-4 py-3 text-sm">{c.project_name || <span className="text-muted">—</span>}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right">{c.quantity == null ? <span className="text-muted">—</span> : formatQty(c.quantity)}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right">{c.amount == null ? "—" : formatMoney(c.amount, c.currency)}</td>
                  <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}><StatusSelect cpo={c} onChanged={reload} /></td>
                  <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}><FilesCell cpo={c} onChanged={reload} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="divide-y divide-line md:hidden">
            {rows!.map((c) => (
              <li key={c.id}>
                <Link to={`/customer-pos/${c.id}`} className="block px-4 py-3 active:bg-paper">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-navy">{c.po_no}</span>
                    <CpoStatusBadge status={c.status} />
                  </div>
                  <p className="mt-1 font-medium">{c.customers?.company_name}</p>
                  <div className="mt-0.5 flex justify-between text-sm text-muted">
                    <span>{[c.po_date && formatDate(c.po_date), c.project_name, c.quantity != null && `Qty ${formatQty(c.quantity)}`].filter(Boolean).join(" · ")}</span>
                    <span>{c.files.length} file{c.files.length === 1 ? "" : "s"}</span>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      {uploading && (
        <CustomerPODialog cpo={null} initialFiles={uploading} onClose={() => setUploading(null)}
          onSaved={(c) => { setUploading(null); toast(`Saved customer PO ${c.po_no}`); reload(); }} />
      )}
    </>
  );
}
