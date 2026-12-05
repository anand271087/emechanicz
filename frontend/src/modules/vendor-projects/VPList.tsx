import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Button, EmptyState, ErrorNote, Input, PageHeader, Select, Spinner } from "../../components/ui";
import { api } from "../../lib/api";
import { formatDate } from "../../lib/inr";
import { useLoad } from "../../lib/useLoad";
import { timeline, VP_STATUS_LABELS, VP_STATUS_STYLES, type VendorProject, type VpStatus } from "./vpLogic";

export function VpStatusBadge({ status }: { status: VpStatus }) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${VP_STATUS_STYLES[status]}`}>
      <span className="size-1.5 rounded-full bg-current" />{VP_STATUS_LABELS[status]}
    </span>
  );
}

export function Progress({ p }: { p: Pick<VendorProject, "total_qty" | "delivered_qty" | "progress"> }) {
  if (!p.total_qty) return <span className="text-sm text-muted">No parts</span>;
  return (
    <span className="block min-w-28">
      <span className="block text-xs text-muted">{p.delivered_qty} of {p.total_qty} delivered</span>
      <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-line" role="progressbar" aria-valuenow={p.progress}
        aria-valuemin={0} aria-valuemax={100} aria-label="Delivered">
        <span className={`block h-full rounded-full ${p.progress >= 100 ? "bg-sent" : "bg-navy"}`} style={{ width: `${p.progress}%` }} />
      </span>
    </span>
  );
}

export function Due({ p }: { p: VendorProject }) {
  return (
    <span className="whitespace-nowrap">
      <span className={p.overdue ? "font-semibold text-danger" : p.days_left != null && p.days_left <= 3 ? "font-semibold text-draft" : ""}>
        {p.due_on ? formatDate(p.due_on) : "—"}
      </span>
      <span className={`block text-xs ${p.overdue ? "text-danger" : "text-muted"}`}>{timeline(p)}</span>
    </span>
  );
}

const FILTERS: [string, string][] = [["open", "Open (not completed)"], ["overdue", "Overdue"], ["", "All"],
  ...(Object.entries(VP_STATUS_LABELS) as [string, string][])];

export default function VPList() {
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("open");

  useEffect(() => {
    const t = setTimeout(() => setQuery(search), 250);
    return () => clearTimeout(t);
  }, [search]);

  const { data, error, loading } = useLoad(
    () => api<VendorProject[]>(`/api/v1/vendor-projects?search=${encodeURIComponent(query)}&status=${status}`), [query, status]);
  const overdue = data?.filter((p) => p.overdue).length ?? 0;

  return (
    <>
      <PageHeader title="Vendor projects" actions={<Button onClick={() => navigate("/subvendor-projects/new")}>New vendor project</Button>}>
        <p className="text-muted">Work given to vendors: designs, quantities and due dates.</p>
      </PageHeader>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Input type="search" placeholder="Search work, vendor, customer or part" value={search} onChange={(e) => setSearch(e.target.value)}
          className="sm:max-w-sm" aria-label="Search vendor projects" />
        <Select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Show" className="sm:w-56">
          {FILTERS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </Select>
        {overdue > 0 && status !== "overdue" && (
          <button type="button" onClick={() => setStatus("overdue")}
            className="rounded-full bg-danger-soft px-3 py-1 text-sm font-semibold text-danger hover:underline">{overdue} overdue</button>
        )}
      </div>

      {error && <ErrorNote message={error} />}
      {loading && !data ? <Spinner /> : data && data.length === 0 ? (
        query || status !== "open" ? <EmptyState title="No matching vendor projects" body="Try another search or filter." /> : (
          <EmptyState title="No open vendor projects" body="When you give work to a vendor, add it here with the design, quantities and due date."
            action={<Button onClick={() => navigate("/subvendor-projects/new")}>New vendor project</Button>} />
        )
      ) : data && (
        <div className="overflow-hidden rounded-lg border border-line bg-white">
          <table className="hidden w-full text-left md:table">
            <thead className="border-b border-line bg-fixture-soft text-sm text-navy">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Work</th>
                <th className="px-4 py-2.5 font-semibold">Vendor</th>
                <th className="px-4 py-2.5 font-semibold">For</th>
                <th className="px-4 py-2.5 font-semibold">Quantity</th>
                <th className="px-4 py-2.5 font-semibold">Due</th>
                <th className="px-4 py-2.5 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.map((p) => (
                <tr key={p.id} className="cursor-pointer align-top hover:bg-paper" onClick={() => navigate(`/subvendor-projects/${p.id}`)}>
                  <td className="px-4 py-3">
                    <Link to={`/subvendor-projects/${p.id}`} className="font-semibold text-navy" onClick={(e) => e.stopPropagation()}>{p.title}</Link>
                    <span className="block text-xs text-muted">Given {formatDate(p.given_on)}{p.file_count ? ` · ${p.file_count} design file${p.file_count === 1 ? "" : "s"}` : ""}</span>
                    {p.latest_note && <span className="mt-0.5 block max-w-sm truncate text-xs text-muted">Latest: {p.latest_note.text}</span>}
                  </td>
                  <td className="px-4 py-3 font-medium">{p.vendors?.name}</td>
                  <td className="px-4 py-3 text-sm">
                    <span className="font-medium">{p.customers?.company_name ?? <span className="text-muted">—</span>}</span>
                    <span className="block text-muted">{[p.project_name, p.customer_po_no && `PO ${p.customer_po_no}`].filter(Boolean).join(" · ")}</span>
                  </td>
                  <td className="px-4 py-3"><Progress p={p} /></td>
                  <td className="px-4 py-3 text-sm"><Due p={p} /></td>
                  <td className="px-4 py-3"><VpStatusBadge status={p.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="divide-y divide-line md:hidden">
            {data.map((p) => (
              <li key={p.id}>
                <Link to={`/subvendor-projects/${p.id}`} className="block space-y-1.5 px-4 py-3 active:bg-paper">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-navy">{p.title}</span>
                    <VpStatusBadge status={p.status} />
                  </div>
                  <p className="font-medium">{p.vendors?.name}</p>
                  {p.customers && <p className="text-sm text-muted">For {p.customers.company_name}{p.project_name ? ` · ${p.project_name}` : ""}</p>}
                  <div className="flex items-end justify-between gap-3 text-sm"><Progress p={p} /><Due p={p} /></div>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}
