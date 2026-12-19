import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Button, EmptyState, ErrorNote, Input, PageHeader, Select, Spinner, useToast } from "../../components/ui";
import { api, del } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { formatDate, formatMoney } from "../../lib/inr";
import { useLoad } from "../../lib/useLoad";
import { canOpen, MODULES } from "../registry";
import ChecklistDialog from "./ChecklistDialog";
import FollowUpLight from "./FollowUpLight";
import StatusSelect from "./StatusSelect";
import {
  ENQUIRY_TYPE_LABELS, pipeline, stepOf, standing, STATUS_LABELS, STATUS_STYLES, STEP_SHORT, type Pursuit, type PursuitStatus, type StepKey,
} from "./pursuitLogic";

export function PursuitBadge({ status, label }: { status: PursuitStatus; label?: string }) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_STYLES[status]}`}>
      <span className="size-1.5 rounded-full bg-current" />{label ?? STATUS_LABELS[status]}
    </span>
  );
}

/** The 9 steps as small segments: filled = done, ring = current. */
export function StepDots({ p }: { p: Pursuit }) {
  return (
    <span className="flex gap-0.5" aria-hidden="true">
      {p.steps.map((s) => (
        <span key={s.key} title={`${s.name}: ${s.status === "pending" ? (p.current_step === s.key ? "now" : "to do") : s.status}`}
          className={`h-1.5 w-3 rounded-full ${s.status === "done" ? "bg-sent" : s.status === "skipped" ? "bg-line"
            : p.current_step === s.key ? "bg-navy" : "bg-paper ring-1 ring-line ring-inset"}`} />
      ))}
    </span>
  );
}

/** Red flag: requirements were marked gathered (or taken from the quotation) but some answers are missing. */
function MissingFlag({ p, plain = false }: { p: Pursuit; plain?: boolean }) {
  const n = p.missing_answers ?? 0;
  if (p.status !== "open" || !n || stepOf(p, "requirements")?.status !== "done") return null;
  const cls = "mt-1 inline-flex items-center gap-1 rounded-full bg-danger px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap text-white";
  const text = <><span className="size-1.5 rounded-full bg-white" aria-hidden="true" />{n} answer{n === 1 ? "" : "s"} to get</>;
  // Inside a row that is already a link (phones) it is plain text.
  if (plain) return <span className={cls}>{text}</span>;
  return (
    <Link to={`/pursuits/${p.id}`} onClick={(e) => e.stopPropagation()} title="Open the enquiry and ask the customer for these"
      className={`${cls} hover:bg-danger/90`}>{text}</Link>
  );
}

function NextFollowUp({ p }: { p: Pursuit }) {
  if (!p.next_follow_up || p.status !== "open") return <span className="text-muted">—</span>;
  return (
    <span className={`inline-flex items-center gap-2 ${p.follow_up_due ? "font-semibold text-danger" : ""}`}>
      <FollowUpLight p={p} />{formatDate(p.next_follow_up)}{p.follow_up_due ? " · due" : ""}
    </span>
  );
}

/** "to_quote" / "given" are open enquiries whose quotation step is pending / done (filtered here, fetched as open). */
const STATUSES: [string, string][] = [["open", "Open"], ["to_quote", "Quotation in progress"], ["given", "Quotation given"], ["lost", "Lost"], ["dropped", "Not pursued"], ["all", "All"]];

const toQuote = (p: Pursuit) => p.status === "open" && stepOf(p, "quote")?.status === "pending";

export default function PursuitList() {
  const navigate = useNavigate();
  const { isAdmin, session, modules } = useAuth();
  const quotesModule = MODULES.find((m) => m.path === "/quotes");
  const canQuote = !!quotesModule && canOpen(quotesModule, isAdmin, modules);
  const toast = useToast();
  const [deleting, setDeleting] = useState("");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  // Coming back from saving a new enquiry: show its status and pick out its row.
  const back = (useLocation().state ?? {}) as { added?: string; show?: string };
  const [status, setStatus] = useState(back.show && back.show !== "won" ? back.show : "open");
  const [step, setStep] = useState<StepKey | "">("");
  const [editChecklist, setEditChecklist] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setQuery(search), 250);
    return () => clearTimeout(t);
  }, [search]);

  const { data, setData, error, loading } = useLoad(
    () => api<Pursuit[]>(`/api/v1/pursuits?status=${status === "to_quote" || status === "given" ? "open" : status}&search=${encodeURIComponent(query)}`), [status, query]);
  const shown = data?.filter((p) => (!step || p.current_step === step) && (status !== "to_quote" || toQuote(p)) && (status !== "given" || (p.status === "open" && !toQuote(p))));
  const strip = pipeline(data ?? []);
  /** A status saved from the row: keep it in the list until the next reload, so nothing jumps away mid-click. */
  const saved = (next: Pursuit) => setData((rows) => rows?.map((r) => (r.id === next.id ? next : r)) ?? rows);
  /** Only the person who added an enquiry or an admin may delete it (the server checks too). */
  const canDelete = (p: Pursuit) => isAdmin || (!!p.created_by && p.created_by === session?.user.id);
  const remove = async (p: Pursuit) => {
    if (!confirm(`Delete enquiry ${p.enq_no} (${p.title}) with its files and follow-ups?`)) return;
    setDeleting(p.id);
    try {
      await del(`/api/v1/pursuits/${p.id}`);
      setData((rows) => rows?.filter((r) => r.id !== p.id) ?? rows);
      toast(`Deleted ${p.enq_no}`);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setDeleting("");
    }
  };
  const trash = (p: Pursuit) => canDelete(p) && (
    <button type="button" aria-label={`Delete enquiry ${p.enq_no}`} title="Delete this enquiry" disabled={deleting === p.id}
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); remove(p); }}
      className="grid size-8 shrink-0 place-items-center rounded-md border border-line text-danger hover:bg-danger-soft disabled:opacity-50">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="size-4" aria-hidden="true">
        <path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6" />
      </svg>
    </button>
  );
  const due = data?.filter((p) => p.follow_up_due || p.quote_overdue).length ?? 0;

  return (
    <>
      <PageHeader title="New Requirement" actions={<>
        {isAdmin && (
          <button type="button" onClick={() => setEditChecklist(true)} title="Requirement questions" aria-label="Requirement questions"
            className="grid size-10 place-items-center rounded-md border border-line bg-white text-navy hover:bg-paper">
            {/* a checklist */}
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="size-5" aria-hidden="true">
              <path d="M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2" />
            </svg>
          </button>
        )}
        {/* A quotation straight away, without entering an enquiry first. */}
        {canQuote && <Button variant="secondary" onClick={() => navigate("/quotes/new")}>Generate quotation</Button>}
        <Button onClick={() => navigate("/pursuits/new")}>New enquiry</Button>
      </>}>
        <p className="text-muted">Customer enquiries from requirements to quote, follow-up and won or lost.</p>
      </PageHeader>

      {status === "open" && data && data.length > 0 && (
        <nav aria-label="Open enquiries by step" className="mb-4 flex flex-wrap gap-1.5">
          <button type="button" onClick={() => setStep("")} aria-pressed={step === ""}
            className={`rounded-full border px-3 py-1 text-sm font-medium ${step === "" ? "border-navy bg-navy text-white" : "border-line bg-white text-navy hover:bg-paper"}`}>
            All <span className="tabular-nums">{data.length}</span>
          </button>
          {strip.map(({ key, count }) => (
            <button key={key} type="button" onClick={() => setStep(step === key ? "" : key)} aria-pressed={step === key} disabled={!count}
              className={`rounded-full border px-3 py-1 text-sm font-medium disabled:opacity-40 ${step === key ? "border-navy bg-navy text-white" : "border-line bg-white text-navy hover:bg-paper"}`}>
              {STEP_SHORT[key]} <span className="tabular-nums">{count}</span>
            </button>
          ))}
        </nav>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Input type="search" placeholder="Search enquiry, customer, contact or quote" value={search} onChange={(e) => setSearch(e.target.value)}
          className="sm:max-w-sm" aria-label="Search enquiries" />
        <Select value={status} onChange={(e) => { setStatus(e.target.value); setStep(""); }} aria-label="Show" className="sm:w-60">
          {STATUSES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </Select>
        {due > 0 && status === "open" && <span className="rounded-full bg-danger-soft px-3 py-1 text-sm font-semibold text-danger">{due} need attention</span>}
      </div>

      {error && <ErrorNote message={error} />}
      {loading && !data ? <Spinner /> : shown && shown.length === 0 ? (
        query || status !== "open" || step ? <EmptyState title="No matching enquiries" body="Try another search or filter." /> : (
          <EmptyState title="No open enquiries" body="Add each customer enquiry here and take it step by step to a quote."
            action={<Button onClick={() => navigate("/pursuits/new")}>New enquiry</Button>} />
        )
      ) : shown && (
        <div className="overflow-hidden rounded-lg border border-line bg-white">
          <table className="hidden w-full text-left md:table">
            <thead className="border-b border-line bg-fixture-soft text-sm text-navy">
              <tr>
                <th className="px-3 py-2.5 font-semibold whitespace-nowrap">No. / Date</th>
                <th className="px-3 py-2.5 font-semibold">Enquiry</th>
                <th className="px-3 py-2.5 font-semibold">Customer</th>
                <th className="px-3 py-2.5 font-semibold">Where it stands</th>
                <th className="px-3 py-2.5 font-semibold">Quote due</th>
                <th className="px-3 py-2.5 font-semibold">Next follow-up</th>
                <th className="px-3 py-2.5 text-right font-semibold">Target value</th>
                <th className="px-3 py-2.5 font-semibold">Status</th>
                <th className="px-2 py-2.5"><span className="sr-only">Delete</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {shown.map((p) => (
                <tr key={p.id} className={`cursor-pointer align-top hover:bg-paper ${p.id === back.added ? "bg-fixture-soft" : ""}`} onClick={() => navigate(`/pursuits/${p.id}`)}>
                  <td className="px-3 py-3 text-sm whitespace-nowrap">
                    <span className="block font-medium tabular-nums">{p.enq_no}</span>
                    <span className="block text-xs text-muted">{formatDate(p.received_on)}</span>
                  </td>
                  <td className="px-3 py-3">
                    <Link to={`/pursuits/${p.id}`} className="font-semibold text-navy" onClick={(e) => e.stopPropagation()}>{p.title}</Link>
                    {p.owner_name && <span className="block text-xs text-muted">{p.owner_name}</span>}
                    {p.enquiry_type && p.enquiry_type !== "other" && p.title !== ENQUIRY_TYPE_LABELS[p.enquiry_type] && <span className="mt-1 inline-block rounded bg-paper px-1.5 py-0.5 text-[11px] font-semibold text-navy">{ENQUIRY_TYPE_LABELS[p.enquiry_type]}</span>}
                  </td>
                  <td className="px-3 py-3 text-sm">
                    <span className="font-medium">{p.party}</span>
                    {!p.customer_id && <span className="block text-xs text-muted">New company</span>}
                    {(p.region || p.customers?.state) && <span className="block text-xs text-muted">{p.region || p.customers?.state}</span>}
                    {p.contact_name && <span className="block text-muted">{p.contact_name}</span>}
                  </td>
                  <td className="px-3 py-3 text-sm">
                    {p.status === "open" ? <span className="font-medium">{standing(p)}</span> : <PursuitBadge status={p.status} />}
                    <span className="mt-1 block"><StepDots p={p} /></span>
                    <MissingFlag p={p} />
                    {p.quotes && <span className="mt-0.5 block text-xs text-muted">{p.quotes.ref_no} · {p.quotes.status === "sent" ? "sent" : "draft"}</span>}
                  </td>
                  <td className="px-3 py-3 text-sm whitespace-nowrap">
                    <span className={p.quote_overdue ? "font-semibold text-danger" : ""}>{p.quote_due_on ? formatDate(p.quote_due_on) : "—"}</span>
                    {p.quote_overdue && <span className="block text-xs text-danger">Overdue</span>}
                  </td>
                  <td className="px-3 py-3 text-sm whitespace-nowrap"><NextFollowUp p={p} /></td>
                  <td className="px-3 py-3 text-right text-sm tabular-nums whitespace-nowrap">{p.est_value != null ? formatMoney(p.est_value, p.currency) : "—"}</td>
                  <td className="px-3 py-3"><StatusSelect p={p} onSaved={saved} /></td>
                  <td className="px-2 py-3">{trash(p)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="divide-y divide-line md:hidden">
            {shown.map((p) => (
              <li key={p.id}>
                <Link to={`/pursuits/${p.id}`} className="block space-y-1.5 px-4 py-3 active:bg-paper">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 font-semibold text-navy"><FollowUpLight p={p} />{p.title}</span>
                    <span className="flex items-center gap-2">{p.status !== "open" && <PursuitBadge status={p.status} />}{trash(p)}</span>
                  </div>
                  <p className="text-sm font-medium">{p.party} <span className="font-normal text-muted">· {p.enq_no}</span></p>
                  {p.status === "open" && <p className="text-sm">{standing(p)}</p>}
                  <StepDots p={p} />
                  <MissingFlag p={p} plain />
                  {(p.follow_up_due || p.quote_overdue) && (
                    <p className="text-xs font-semibold text-danger">{p.quote_overdue ? "Quote overdue" : "Follow-up due"}</p>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
      {editChecklist && <ChecklistDialog onClose={() => setEditChecklist(false)} />}
    </>
  );
}
