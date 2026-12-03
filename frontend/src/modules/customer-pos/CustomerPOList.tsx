import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Button, EmptyState, ErrorNote, Input, PageHeader, Select, Spinner, useToast } from "../../components/ui";
import { api, downloadFile } from "../../lib/api";
import { formatDate, formatMoney } from "../../lib/inr";
import { useLoad } from "../../lib/useLoad";
import { CustomerPODialog } from "./CustomerPODialog";
import { CPO_STATUS_LABELS, CPO_STATUS_STYLES, type CpoStatus, type CustomerPo } from "./cpoLogic";
import { DOWNLOAD_ICON, FileDrop, UPLOAD_ICON } from "./FileDrop";

export function CpoStatusBadge({ status }: { status: CpoStatus }) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${CPO_STATUS_STYLES[status]}`}>
      <span className="size-1.5 rounded-full bg-current" />{CPO_STATUS_LABELS[status]}
    </span>
  );
}

/** Download every file of a customer PO, one after another. */
async function downloadAll(c: CustomerPo) {
  for (const f of c.files) await downloadFile(`/api/v1/customer-pos/${c.id}/files/${f.id}`);
}

export default function CustomerPOList() {
  const navigate = useNavigate();
  const toast = useToast();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [uploading, setUploading] = useState<File[] | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setQuery(search), 250);
    return () => clearTimeout(t);
  }, [search]);

  const { data, error, loading, reload } = useLoad(
    () => api<CustomerPo[]>(`/api/v1/customer-pos?search=${encodeURIComponent(query)}&status=${status}`), [query, status]);

  return (
    <>
      <PageHeader title="Customer POs" actions={
        <Button onClick={() => setUploading([])}><span className="inline-flex items-center gap-2">{UPLOAD_ICON}Upload customer PO</span></Button>} />

      <div className="mb-4">
        <FileDrop onFiles={setUploading} />
      </div>

      <div className="mb-4 flex flex-wrap gap-2">
        <Input type="search" placeholder="Search customer, PO no, project or file name" value={search}
          onChange={(e) => setSearch(e.target.value)} className="sm:max-w-sm" aria-label="Search customer POs" />
        <Select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status" className="sm:w-48">
          <option value="">All statuses</option>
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
                <th className="px-4 py-2.5 font-semibold">Date</th>
                <th className="px-4 py-2.5 font-semibold">Project</th>
                <th className="px-4 py-2.5 text-right font-semibold">Value</th>
                <th className="px-4 py-2.5 text-right font-semibold">Bought</th>
                <th className="px-4 py-2.5 font-semibold">Status</th>
                <th className="px-4 py-2.5 font-semibold">Files</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.map((c) => (
                <tr key={c.id} className="cursor-pointer hover:bg-paper" onClick={() => navigate(`/customer-pos/${c.id}`)}>
                  <td className="px-4 py-3 font-medium">{c.customers?.company_name}</td>
                  <td className="px-4 py-3 font-semibold text-navy">
                    <Link to={`/customer-pos/${c.id}`} onClick={(e) => e.stopPropagation()}>{c.po_no}</Link>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-muted">{c.po_date ? formatDate(c.po_date) : "—"}</td>
                  <td className="px-4 py-3 text-sm">{c.project_name || <span className="text-muted">—</span>}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right">{c.amount == null ? "—" : formatMoney(c.amount, c.currency)}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right text-sm">
                    {c.purchase_count ? formatMoney(c.purchase_subtotal) : <span className="text-muted">—</span>}
                  </td>
                  <td className="px-4 py-3"><CpoStatusBadge status={c.status} /></td>
                  <td className="px-4 py-3">
                    {c.files.length > 0 ? (
                      <button type="button" title={c.files.map((f) => f.name).join("\n")}
                        onClick={(e) => { e.stopPropagation(); downloadAll(c).catch((err) => toast(err.message)); }}
                        className="inline-flex items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-sm font-medium text-navy hover:border-navy hover:bg-fixture-soft">
                        {DOWNLOAD_ICON}{c.files.length}
                      </button>
                    ) : <span className="text-sm text-muted">None</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="divide-y divide-line md:hidden">
            {data.map((c) => (
              <li key={c.id}>
                <Link to={`/customer-pos/${c.id}`} className="block px-4 py-3 active:bg-paper">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-navy">{c.po_no}</span>
                    <CpoStatusBadge status={c.status} />
                  </div>
                  <p className="mt-1 font-medium">{c.customers?.company_name}</p>
                  <div className="mt-0.5 flex justify-between text-sm text-muted">
                    <span>{[c.po_date && formatDate(c.po_date), c.project_name].filter(Boolean).join(" · ")}</span>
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
