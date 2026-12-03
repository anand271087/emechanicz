import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Button, EmptyState, ErrorNote, Input, PageHeader, Select, Spinner } from "../../components/ui";
import { api } from "../../lib/api";
import { formatDate } from "../../lib/inr";
import { useLoad } from "../../lib/useLoad";
import {
  RETURN_LABELS, RETURN_STYLES, TYPE_LABELS, type DeliveryChallan, type Direction, type ReturnStatus,
} from "./dcLogic";

export function ReturnBadge({ status }: { status: ReturnStatus }) {
  if (!status) return null;
  return <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${RETURN_STYLES[status]}`}>{RETURN_LABELS[status]}</span>;
}

export function TypeBadge({ type }: { type: DeliveryChallan["dc_type"] }) {
  return (
    <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${type === "returnable" ? "bg-fixture-soft text-navy" : "bg-paper text-muted"}`}>
      {TYPE_LABELS[type]}
    </span>
  );
}

export default function DCList() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const direction = (params.get("direction") === "inward" ? "inward" : "outward") as Direction;
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [type, setType] = useState("");
  const [ret, setRet] = useState("");

  useEffect(() => {
    const t = setTimeout(() => setQuery(search), 250);
    return () => clearTimeout(t);
  }, [search]);

  const { data, error, loading } = useLoad(() => api<DeliveryChallan[]>(
    `/api/v1/delivery-challans?direction=${direction}&search=${encodeURIComponent(query)}&dc_type=${type}&return_status=${ret}`),
  [direction, query, type, ret]);

  const inward = direction === "inward";
  return (
    <>
      <PageHeader title="Delivery challans" actions={<>
        <Button variant={inward ? "primary" : "secondary"} onClick={() => navigate("/delivery-challans/new?direction=inward")}>New inward DC</Button>
        <Button variant={inward ? "secondary" : "primary"} onClick={() => navigate("/delivery-challans/new?direction=outward")}>New outward DC</Button>
      </>} />

      <div className="mb-4 inline-flex rounded-full border border-line bg-white p-1" role="tablist">
        {(["outward", "inward"] as const).map((d) => (
          <button key={d} role="tab" aria-selected={direction === d} type="button" onClick={() => setParams({ direction: d })}
            className={`rounded-full px-5 py-1.5 text-sm font-semibold transition ${direction === d ? "bg-navy text-white" : "text-navy hover:bg-fixture-soft"}`}>
            {d === "outward" ? "Outward (we send)" : "Inward (we receive)"}
          </button>
        ))}
      </div>

      <div className="mb-4 flex flex-wrap gap-2">
        <Input type="search" placeholder="Search DC no, party, PO no or item" value={search} onChange={(e) => setSearch(e.target.value)}
          className="sm:max-w-sm" aria-label="Search challans" />
        <Select value={type} onChange={(e) => setType(e.target.value)} aria-label="Type" className="sm:w-48">
          <option value="">Returnable and non-returnable</option>
          <option value="returnable">Returnable</option>
          <option value="non_returnable">Non-returnable</option>
        </Select>
        <Select value={ret} onChange={(e) => setRet(e.target.value)} aria-label="Return status" className="sm:w-44">
          <option value="">Any return status</option>
          {(Object.keys(RETURN_LABELS) as (keyof typeof RETURN_LABELS)[]).map((s) => <option key={s} value={s}>{RETURN_LABELS[s]}</option>)}
        </Select>
      </div>

      {error && <ErrorNote message={error} />}
      {loading && !data ? <Spinner /> : data && data.length === 0 ? (
        query || type || ret ? <EmptyState title="No matching challans" body="Try another search or filter." /> : (
          <EmptyState title={`No ${direction} challans yet`}
            body={inward ? "Record material you receive, with photos or documents for reference." : "Make a delivery note for goods going to a customer or vendor."}
            action={<Button onClick={() => navigate(`/delivery-challans/new?direction=${direction}`)}>New {direction} DC</Button>} />
        )
      ) : data && (
        <div className="overflow-hidden rounded-lg border border-line bg-white">
          <table className="hidden w-full text-left md:table">
            <thead className="border-b border-line bg-fixture-soft text-sm text-navy">
              <tr>
                <th className="px-4 py-2.5 font-semibold">DC no</th>
                <th className="px-4 py-2.5 font-semibold">{inward ? "Received from" : "Delivered to"}</th>
                <th className="px-4 py-2.5 font-semibold">Date</th>
                <th className="px-4 py-2.5 font-semibold">{inward ? "Their DC / PO" : "PO no"}</th>
                <th className="px-4 py-2.5 text-right font-semibold">Items</th>
                <th className="px-4 py-2.5 font-semibold">Type</th>
                {inward && <th className="px-4 py-2.5 text-right font-semibold">Refs</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.map((d) => (
                <tr key={d.id} className="cursor-pointer hover:bg-paper" onClick={() => navigate(`/delivery-challans/${d.id}`)}>
                  <td className="whitespace-nowrap px-4 py-3 font-semibold text-navy">
                    <Link to={`/delivery-challans/${d.id}`} onClick={(e) => e.stopPropagation()}>{d.dc_no}</Link>
                  </td>
                  <td className="px-4 py-3 font-medium">{d.party_name}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-muted">{formatDate(d.dc_date)}</td>
                  <td className="px-4 py-3 text-sm text-muted">{[inward && d.party_dc_no, d.po_no].filter(Boolean).join(" · ") || "—"}</td>
                  <td className="px-4 py-3 text-right text-sm">{d.items.length} · qty {d.total_qty}</td>
                  <td className="px-4 py-3"><span className="flex flex-wrap gap-1"><TypeBadge type={d.dc_type} /><ReturnBadge status={d.return_status} /></span></td>
                  {inward && <td className="px-4 py-3 text-right text-sm">{d.files.length || "—"}</td>}
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="divide-y divide-line md:hidden">
            {data.map((d) => (
              <li key={d.id}>
                <Link to={`/delivery-challans/${d.id}`} className="block px-4 py-3 active:bg-paper">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-navy">{d.dc_no}</span><TypeBadge type={d.dc_type} />
                  </div>
                  <p className="mt-1 font-medium">{d.party_name}</p>
                  <div className="mt-0.5 flex justify-between text-sm text-muted">
                    <span>{formatDate(d.dc_date)}</span><ReturnBadge status={d.return_status} />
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
