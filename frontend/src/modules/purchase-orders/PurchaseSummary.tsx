import { Link, useNavigate } from "react-router-dom";
import { Button, EmptyState, ErrorNote, PageHeader, Spinner } from "../../components/ui";
import { api } from "../../lib/api";
import { formatMoney } from "../../lib/inr";
import { useLoad } from "../../lib/useLoad";

interface Totals { po_count: number; subtotal: number; grand_total: number; paid: number; balance: number }
interface Group extends Totals { customer_po_id: string | null; customer_po_no: string; project: string }
interface CustomerRow extends Totals { customer_id: string | null; customer: string; groups: Group[] }

/** Link to the PO list narrowed to one customer, project or customer PO. */
function listLink(params: Record<string, string>, label: string) {
  const q = new URLSearchParams({ ...params, label });
  return `/purchase-orders?${q.toString()}`;
}

/** What we bought from vendors for each customer, split by customer PO and project (cancelled POs left out). */
export default function PurchaseSummary() {
  const navigate = useNavigate();
  const { data, error, loading } = useLoad(() => api<CustomerRow[]>("/api/v1/purchase-orders/summary"), []);
  const all = (data ?? []).reduce((t, c) => ({ subtotal: t.subtotal + c.subtotal, grand: t.grand + c.grand_total }),
    { subtotal: 0, grand: 0 });

  return (
    <>
      <PageHeader title="Purchases by customer" actions={
        <Button variant="secondary" onClick={() => navigate("/purchase-orders")}>All vendor purchase orders</Button>} />
      <p className="mb-4 text-sm text-muted">
        Totals of our purchase orders to vendors, grouped by the customer, customer PO and project chosen on each PO.
        Cancelled POs are left out. "Before GST" is the cost of the purchase.
      </p>

      {error && <ErrorNote message={error} />}
      {loading && !data ? <Spinner /> : data && data.length === 0 ? (
        <EmptyState title="No purchases yet" body="Raise a PO and choose the customer it is for; it will be totalled here." />
      ) : data && (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <Stat label="Customers" value={String(data.filter((c) => c.customer_id).length)} />
            <Stat label="Bought, before GST" value={formatMoney(all.subtotal)} />
            <Stat label="Bought, with GST" value={formatMoney(all.grand)} />
          </div>
          {data.map((c) => (
            <section key={c.customer_id ?? "none"} className="overflow-hidden rounded-lg border border-line bg-white">
              <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line bg-fixture-soft px-4 py-3">
                <Link to={listLink(c.customer_id ? { customer_id: c.customer_id } : {}, c.customer)}
                  className="text-lg font-semibold text-navy hover:underline">{c.customer}</Link>
                <span className="text-sm text-muted">
                  {c.po_count} PO{c.po_count === 1 ? "" : "s"} · <b className="text-ink">{formatMoney(c.subtotal)}</b> before GST
                </span>
              </header>
              <table className="w-full text-left text-sm">
                <thead className="text-muted">
                  <tr>
                    <th className="px-4 py-2 font-medium">Customer PO</th>
                    <th className="px-4 py-2 font-medium">Project</th>
                    <th className="px-4 py-2 text-right font-medium">POs</th>
                    <th className="px-4 py-2 text-right font-medium">Before GST</th>
                    <th className="hidden px-4 py-2 text-right font-medium sm:table-cell">With GST</th>
                    <th className="hidden px-4 py-2 text-right font-medium md:table-cell">Paid</th>
                    <th className="hidden px-4 py-2 text-right font-medium md:table-cell">Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {c.groups.map((g) => {
                    const params: Record<string, string> = {};
                    if (c.customer_id) params.customer_id = c.customer_id;
                    if (g.customer_po_id) params.customer_po_id = g.customer_po_id;
                    if (g.project) params.project = g.project;
                    const label = [c.customer, g.customer_po_no && `PO ${g.customer_po_no}`, g.project].filter(Boolean).join(" · ");
                    return (
                      <tr key={`${g.customer_po_id}-${g.project}`} className="cursor-pointer hover:bg-paper"
                        onClick={() => navigate(listLink(params, label))}>
                        <td className="px-4 py-2.5 font-medium text-navy">{g.customer_po_no || <span className="text-muted">—</span>}</td>
                        <td className="px-4 py-2.5">{g.project || <span className="text-muted">—</span>}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums">{g.po_count}</td>
                        <td className="px-4 py-2.5 text-right font-semibold tabular-nums">{formatMoney(g.subtotal)}</td>
                        <td className="hidden px-4 py-2.5 text-right tabular-nums sm:table-cell">{formatMoney(g.grand_total)}</td>
                        <td className="hidden px-4 py-2.5 text-right tabular-nums md:table-cell">{formatMoney(g.paid)}</td>
                        <td className={`hidden px-4 py-2.5 text-right tabular-nums md:table-cell ${g.balance > 0 ? "text-draft" : "text-muted"}`}>
                          {formatMoney(g.balance)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>
          ))}
        </div>
      )}
    </>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-line bg-white px-4 py-3">
      <p className="text-sm text-muted">{label}</p>
      <p className="mt-0.5 text-xl font-bold text-navy tabular-nums">{value}</p>
    </div>
  );
}
