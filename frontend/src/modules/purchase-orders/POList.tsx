import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Button, EmptyState, ErrorNote, Input, PageHeader, Select, Spinner } from "../../components/ui";
import { api } from "../../lib/api";
import { formatDate, formatMoney } from "../../lib/inr";
import { useLoad } from "../../lib/useLoad";
import { STATUS_LABELS, STATUS_STYLES, type PoDisplayStatus, type PurchaseOrder } from "./poLogic";

export function PoStatusBadge({ status }: { status: PoDisplayStatus }) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_STYLES[status]}`}>
      <span className="size-1.5 rounded-full bg-current" />{STATUS_LABELS[status]}
    </span>
  );
}

const PAYMENT_LABELS = { unpaid: "Unpaid", partial: "Part paid", paid: "Paid" } as const;

export default function POList() {
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  // Opened from "Purchases by customer": only that customer's / project's / customer PO's purchases.
  const [params, setParams] = useSearchParams();
  const scope = { customer_id: params.get("customer_id") ?? "", customer_po_id: params.get("customer_po_id") ?? "",
    project: params.get("project") ?? "" };
  const scopeLabel = params.get("label") ?? "";
  const scopeQuery = Object.entries(scope).filter(([, v]) => v).map(([k, v]) => `&${k}=${encodeURIComponent(v)}`).join("");

  useEffect(() => {
    const t = setTimeout(() => setQuery(search), 250);
    return () => clearTimeout(t);
  }, [search]);

  const { data, error, loading } = useLoad(
    () => api<PurchaseOrder[]>(`/api/v1/purchase-orders?search=${encodeURIComponent(query)}&status=${status}${scopeQuery}`),
    [query, status, scopeQuery]);

  return (
    <>
      <PageHeader title="Vendor purchase orders" actions={<>
        <Button variant="secondary" onClick={() => navigate("/purchase-orders/by-customer")}>By customer</Button>
        <Button variant="secondary" onClick={() => navigate("/vendors")}>Vendor list</Button>
        <Button onClick={() => navigate("/purchase-orders/new")}>New PO</Button>
      </>} />

      <div className="mb-4 flex flex-wrap gap-2">
        <Input type="search" placeholder="Search PO no, vendor or item" value={search} onChange={(e) => setSearch(e.target.value)}
          className="sm:max-w-sm" aria-label="Search vendor purchase orders" />
        <Select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status" className="sm:w-48">
          <option value="">All statuses</option>
          {(Object.keys(STATUS_LABELS) as PoDisplayStatus[]).map((s) => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}
        </Select>
      </div>

      {scopeQuery && (
        <p className="mb-3 flex flex-wrap items-center gap-2 text-sm">
          <span className="rounded-full bg-fixture-soft px-3 py-1 font-medium text-navy">Showing: {scopeLabel || "filtered"}</span>
          <button type="button" className="font-medium text-navy hover:underline" onClick={() => setParams({})}>Show all</button>
        </p>
      )}
      {error && <ErrorNote message={error} />}
      {loading && !data ? <Spinner /> : data && data.length === 0 ? (
        query || status ? <EmptyState title="No matching purchase orders" body="Try another search or status." /> : (
          <EmptyState title="No vendor purchase orders yet" body="Add your vendors, then raise a PO. An admin approves it before it goes out."
            action={<Button onClick={() => navigate("/purchase-orders/new")}>New PO</Button>} />
        )
      ) : data && (
        <div className="overflow-hidden rounded-lg border border-line bg-white">
          <table className="hidden w-full text-left md:table">
            <thead className="border-b border-line bg-fixture-soft text-sm text-navy">
              <tr>
                <th className="px-4 py-2.5 font-semibold">PO no</th>
                <th className="px-4 py-2.5 font-semibold">Vendor</th>
                <th className="px-4 py-2.5 font-semibold">Date</th>
                <th className="px-4 py-2.5 font-semibold">For</th>
                <th className="px-4 py-2.5 text-right font-semibold">Total</th>
                <th className="px-4 py-2.5 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.map((p) => (
                <tr key={p.id} className="cursor-pointer hover:bg-paper" onClick={() => navigate(`/purchase-orders/${p.id}`)}>
                  <td className="px-4 py-3 font-semibold text-navy whitespace-nowrap">
                    <Link to={`/purchase-orders/${p.id}`} onClick={(e) => e.stopPropagation()}>{p.po_no}</Link>
                  </td>
                  <td className="px-4 py-3 font-medium">{p.vendors?.name}</td>
                  <td className="px-4 py-3 text-muted whitespace-nowrap">{formatDate(p.po_date)}</td>
                  <td className="px-4 py-3 text-sm">
                    <span className="font-medium">{p.customers?.company_name ?? <span className="text-muted">—</span>}</span>
                    <span className="block text-muted">{[p.project_name, p.customer_pos?.po_no && `PO ${p.customer_pos.po_no}`].filter(Boolean).join(" · ")}</span>
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    <span className="font-semibold">{formatMoney(p.grand_total)}</span>
                    {p.status !== "draft" && p.status !== "cancelled" && (
                      <span className="block text-xs text-muted">{PAYMENT_LABELS[p.payment_status]}</span>
                    )}
                  </td>
                  <td className="px-4 py-3"><PoStatusBadge status={p.display_status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="divide-y divide-line md:hidden">
            {data.map((p) => (
              <li key={p.id}>
                <Link to={`/purchase-orders/${p.id}`} className="block px-4 py-3 active:bg-paper">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-navy">{p.po_no}</span>
                    <PoStatusBadge status={p.display_status} />
                  </div>
                  <p className="mt-1 font-medium">{p.vendors?.name}</p>
                  {p.customers && <p className="text-sm text-muted">For {p.customers.company_name}{p.project_name ? ` · ${p.project_name}` : ""}</p>}
                  <div className="mt-0.5 flex justify-between text-sm text-muted">
                    <span>{formatDate(p.po_date)}</span>
                    <span className="font-semibold text-ink">{formatMoney(p.grand_total)}</span>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

/** Purchase orders raised for a quotation, with their total: the cost of the job so far. */
export function LinkedPOs({ quoteId }: { quoteId: string }) {
  const { data } = useLoad(() => api<PurchaseOrder[]>(`/api/v1/purchase-orders?quote_id=${quoteId}`), [quoteId]);
  if (!data || data.length === 0) return null;
  const live = data.filter((p) => p.status !== "cancelled");
  const total = live.reduce((t, p) => t + Math.round(p.grand_total * 100), 0) / 100;
  return (
    <div className="text-sm">
      <p className="font-semibold text-navy">Purchase orders</p>
      <ul className="mt-1 space-y-0.5">
        {data.map((p) => (
          <li key={p.id} className="flex justify-between gap-2">
            <Link to={`/purchase-orders/${p.id}`} className={`text-navy hover:underline ${p.status === "cancelled" ? "line-through" : ""}`}>{p.po_no}</Link>
            <span className="tabular-nums">{formatMoney(p.grand_total)}</span>
          </li>
        ))}
      </ul>
      {live.length > 1 && <p className="mt-1 flex justify-between border-t border-line pt-1 font-semibold"><span>Total bought</span><span>{formatMoney(total)}</span></p>}
    </div>
  );
}
