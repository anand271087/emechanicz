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

/** Outward (we send) or inward (we receive), on the list when both are shown. */
function WayBadge({ direction }: { direction: Direction }) {
  return direction === "inward"
    ? <span className="whitespace-nowrap rounded-full bg-sent-soft px-2.5 py-0.5 text-xs font-semibold text-sent">Inward</span>
    : <span className="whitespace-nowrap rounded-full bg-fixture-soft px-2.5 py-0.5 text-xs font-semibold text-navy">Outward</span>;
}

export default function DCList() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const raw = params.get("direction");
  const direction: Direction | "" = raw === "inward" || raw === "outward" ? raw : "";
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
  const outward = direction === "outward";
  const setDirection = (d: string) => setParams(d ? { direction: d } : {}, { replace: true });
  return (
    <>
      <PageHeader title="Delivery challans" actions={<>
        <Button variant={inward ? "primary" : "secondary"} onClick={() => navigate("/delivery-challans/new?direction=inward")}>New inward DC</Button>
        <Button variant={inward ? "secondary" : "primary"} onClick={() => navigate("/delivery-challans/new?direction=outward")}>New outward DC</Button>
      </>} />

      <div className="mb-4 flex flex-wrap gap-2">
        <Select value={direction} onChange={(e) => setDirection(e.target.value)} aria-label="Outward or inward" className="sm:w-48">
          <option value="">Outward and inward</option>
          <option value="outward">Outward (we send)</option>
          <option value="inward">Inward (we receive)</option>
        </Select>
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
        query || type || ret || direction ? <EmptyState title="No matching challans" body="Try another search or filter." /> : (
          <EmptyState title="No challans yet"
            body="Make a delivery note for goods going to a customer or vendor, or record material you receive with photos or documents for reference."
            action={<Button onClick={() => navigate("/delivery-challans/new?direction=outward")}>New outward DC</Button>} />
        )
      ) : data && (
        <div className="overflow-hidden rounded-lg border border-line bg-white">
          <table className="hidden w-full text-left md:table">
            <thead className="border-b border-line bg-fixture-soft text-sm text-navy">
              <tr>
                <th className="px-4 py-2.5 font-semibold">DC no</th>
                {!direction && <th className="px-4 py-2.5 font-semibold">Way</th>}
                <th className="px-4 py-2.5 font-semibold">{inward ? "Received from" : outward ? "Delivered to" : "Party"}</th>
                <th className="px-4 py-2.5 font-semibold">Date</th>
                <th className="px-4 py-2.5 font-semibold">{inward ? "Their DC / PO" : outward ? "PO no" : "PO / their DC"}</th>
                <th className="px-4 py-2.5 text-right font-semibold">Items</th>
                <th className="px-4 py-2.5 font-semibold">Type</th>
                {!outward && <th className="px-4 py-2.5 text-right font-semibold">Refs</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.map((d) => (
                <tr key={d.id} className="cursor-pointer hover:bg-paper" onClick={() => navigate(`/delivery-challans/${d.id}`)}>
                  <td className="whitespace-nowrap px-4 py-3 font-semibold text-navy">
                    <Link to={`/delivery-challans/${d.id}`} onClick={(e) => e.stopPropagation()}>{d.dc_no}</Link>
                  </td>
                  {!direction && <td className="px-4 py-3"><WayBadge direction={d.direction} /></td>}
                  <td className="px-4 py-3 font-medium">{d.party_name}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-muted">{formatDate(d.dc_date)}</td>
                  <td className="px-4 py-3 text-sm text-muted">{[d.direction === "inward" && d.party_dc_no, d.po_no].filter(Boolean).join(" · ") || "—"}</td>
                  <td className="px-4 py-3 text-right text-sm">{d.items.length} · qty {d.total_qty}</td>
                  <td className="px-4 py-3"><span className="flex flex-wrap gap-1"><TypeBadge type={d.dc_type} /><ReturnBadge status={d.return_status} /></span></td>
                  {!outward && <td className="px-4 py-3 text-right text-sm">{d.direction === "inward" ? d.files.length || "—" : ""}</td>}
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="divide-y divide-line md:hidden">
            {data.map((d) => (
              <li key={d.id}>
                <Link to={`/delivery-challans/${d.id}`} className="block px-4 py-3 active:bg-paper">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-navy">{d.dc_no}</span>
                    <span className="flex gap-1">{!direction && <WayBadge direction={d.direction} />}<TypeBadge type={d.dc_type} /></span>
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
