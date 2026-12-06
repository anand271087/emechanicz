import { Fragment, useState, type ReactNode } from "react";
import { Link, Navigate } from "react-router-dom";
import { EmptyState, ErrorNote, PageHeader, Panel, RefBlock, Spinner } from "../../components/ui";
import { api } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { compactINR, formatDate, formatINR, formatMoney } from "../../lib/inr";
import type { DashboardData, DashboardLeave, DashboardPeriod, DashboardQuote } from "../../lib/types";
import { useLoad } from "../../lib/useLoad";
import { CPO_STATUS_LABELS, CPO_STATUS_STYLES, type CpoStatus } from "../customer-pos/cpoLogic";
import { countDue, JOB_LABELS, JOB_STYLES, MACHINES, stockText, WORK_LABELS, WORK_STYLES } from "../manufacturing/mfgLogic";
import { LEAVE_LABELS, LEAVE_STYLES, STATUS_LABELS as LEAVE_STATUS, type LeaveType } from "../people/peopleLogic";
import { STATUS_LABELS as PO_STATUS, type PoDisplayStatus } from "../purchase-orders/poLogic";
import { canOpen, MODULES } from "../registry";
import { VP_STATUS_LABELS, type VpStatus } from "../vendor-projects/vpLogic";
import { HBars, Meter, Swatch, TrendChart } from "./charts";
import { dueText, SERIES_COLORS, share, TREND_SERIES, type TrendMode } from "./dashLogic";
import MonthlyChart from "./MonthlyChart";

const PERIODS: { value: DashboardPeriod; label: string }[] = [
  { value: "today", label: "Today" }, { value: "30d", label: "Last 30 days" },
  { value: "quarter", label: "This quarter" }, { value: "year", label: "This year" },
];

const istDate = (iso: string) => formatDate(new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }));

type View = "summary" | "details";

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "5 Dec" from "2026-12-05". */
const dayMonth = (iso: string) => `${Number(iso.slice(8, 10))} ${MON[Number(iso.slice(5, 7)) - 1]}`;

function Toggle<T extends string>({ value, options, onChange, label }:
  { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="flex gap-1 rounded-md border border-line bg-white p-1" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} onClick={() => onChange(o.value)} aria-pressed={value === o.value}
          className={`flex-1 whitespace-nowrap rounded px-3 py-1.5 text-sm font-medium sm:flex-none ${value === o.value
            ? "bg-navy text-white" : "text-muted hover:text-navy"}`}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export default function Dashboard() {
  const { isAdmin, modules } = useAuth();
  const [period, setPeriod] = useState<DashboardPeriod>("30d");
  const [view, setView] = useState<View>("summary");
  const { data, error, loading } = useLoad(() => api<DashboardData>(`/api/v1/dashboard?period=${period}`), [period]);
  const dash = MODULES.find((m) => m.path === "/dashboard");
  if (dash && !canOpen(dash, isAdmin, modules)) return <Navigate to="/" replace />;
  /** Link to a module page only if this person can open it. */
  const can = (path: string) => {
    const m = MODULES.find((x) => x.path === path);
    return !m || canOpen(m, isAdmin, modules);
  };

  return (
    <>
      <PageHeader title="Dashboard">{data && <p className="text-muted">{data.label}</p>}</PageHeader>

      <div className="mb-5 flex flex-wrap items-center gap-3">
        <Toggle label="Period" value={period} onChange={setPeriod} options={PERIODS} />
        <Toggle label="View" value={view} onChange={setView}
          options={[{ value: "summary", label: "Summary" }, { value: "details", label: "Details" }]} />
      </div>

      {error && <ErrorNote message={error} />}
      {loading && !data ? <Spinner /> : data && (
        <div className={`space-y-5 transition-opacity ${loading ? "opacity-60" : ""}`}>
          <Tiles data={data} />
          {view === "summary" ? <Summary data={data} can={can} /> : <Details data={data} can={can} />}
        </div>
      )}
    </>
  );
}

function Tiles({ data }: { data: DashboardData }) {
  const cp = data.customer_pos, vp = data.vendor_pos, pr = data.vendor_projects, lv = data.leave;
  const conv = share(cp.value, data.totals.value);
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
      <Stat color={SERIES_COLORS.quotations} label="Quotations given" value={String(data.totals.quotations)}
        detail={`${compactINR(data.totals.value)} quoted${data.totals.value_usd ? ` + ${formatMoney(data.totals.value_usd, "USD")}` : ""}`} />
      <Stat color={SERIES_COLORS.customer_pos} label="Customer POs received" value={String(cp.count)}
        detail={`${compactINR(cp.value)}${cp.value_usd ? ` + ${formatMoney(cp.value_usd, "USD")}` : ""}`} />
      <Stat color={SERIES_COLORS.vendor_pos} label="Vendor POs raised" value={String(vp.count)}
        detail={`${compactINR(vp.value)}, ${compactINR(vp.paid)} paid`} />
      <Stat color={SERIES_COLORS.vendor_projects} label="Vendor projects open" value={String(pr.open)}
        detail={pr.overdue ? `${pr.overdue} overdue, ${pr.due_this_week} due this week` : `${pr.due_this_week} due this week`}
        alert={pr.overdue > 0} />
      <Stat color={SERIES_COLORS.leave} label="On leave today" value={String(lv.today.length)}
        detail={`of ${lv.people} people${lv.pending_approvals ? `, ${lv.pending_approvals} to approve` : ""}`} />
      <Stat label="PO value vs quoted" value={conv === null ? "–" : `${conv}%`}
        detail={conv === null ? "Nothing quoted in this period" : `${compactINR(cp.value)} of ${compactINR(data.totals.value)} (₹)`} />
    </div>
  );
}

function Summary({ data, can }: { data: DashboardData; can: (p: string) => boolean }) {
  const [mode, setMode] = useState<TrendMode>("count");
  const [asTable, setAsTable] = useState(false);
  const cp = data.customer_pos, vp = data.vendor_pos, pr = data.vendor_projects, lv = data.leave;
  return (
    <>
      <Panel title="Last 12 months" actions={
        <div className="flex items-center gap-3">
          <select value={mode} onChange={(e) => setMode(e.target.value as TrendMode)} aria-label="Show"
            className="rounded border border-line bg-white px-2 py-1 text-sm">
            <option value="count">Number per month</option>
            <option value="value">Value per month (₹)</option>
          </select>
          <button onClick={() => setAsTable(!asTable)} className="text-sm font-medium text-navy hover:underline">
            {asTable ? "View as chart" : "View as table"}
          </button>
        </div>}>
        <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted">
          {TREND_SERIES.map((s) => <span key={s.key} className="inline-flex items-center gap-1.5"><Swatch color={s.color} line />{s.label}</span>)}
          {mode === "value" && <span>Rupee amounts only; USD documents are left out.</span>}
        </div>
        <TrendChart months={data.trend} mode={mode} asTable={asTable} />
      </Panel>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Customer POs received, by status">
          <HBars color={SERIES_COLORS.customer_pos} empty="No customer POs in this period"
            rows={cp.by_status.map((s) => ({ key: s.status, label: CPO_STATUS_LABELS[s.status as CpoStatus] ?? s.status,
              value: s.count, detail: `${s.count} ${s.count === 1 ? "PO" : "POs"} in this period` }))} />
          <Footnote>Open now (received, in progress, on hold): <b>{cp.open_count}</b> worth <b>{compactINR(cp.open_value)}</b></Footnote>
        </Panel>
        <Panel title="Vendor POs raised, by status">
          <HBars color={SERIES_COLORS.vendor_pos} empty="No vendor POs in this period"
            rows={vp.by_status.map((s) => ({ key: s.status, label: PO_STATUS[s.status as PoDisplayStatus] ?? s.status,
              value: s.count, detail: `${s.count} ${s.count === 1 ? "PO" : "POs"} in this period` }))} />
          <Footnote>
            Waiting for approval: <b>{vp.awaiting_approval}</b> · Goods to receive: <b>{vp.to_receive}</b> ·
            Balance to pay: <b>{compactINR(vp.balance_due)}</b>
          </Footnote>
        </Panel>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Vendor projects">
          <div className="grid gap-5 sm:grid-cols-2">
            <div>
              <p className="mb-1 text-sm font-medium text-muted">All projects by status</p>
              <HBars color={SERIES_COLORS.vendor_projects} empty="No vendor projects yet"
                rows={pr.by_status.map((s) => ({ key: s.status, label: VP_STATUS_LABELS[s.status as VpStatus] ?? s.status,
                  value: s.count, detail: `${s.count} ${s.count === 1 ? "project" : "projects"}` }))} />
            </div>
            <div className="space-y-3">
              <Meter value={pr.average_progress} color={SERIES_COLORS.vendor_projects} label="Average delivered, open projects" />
              <p className="text-sm text-muted">In this period: <b className="text-ink">{pr.given}</b> given,{" "}
                <b className="text-ink">{pr.completed}</b> completed</p>
              <p className="text-sm font-medium text-muted">Open projects per vendor</p>
              <HBars color={SERIES_COLORS.vendor_projects} empty="No open projects"
                rows={pr.by_vendor.map((v) => ({ key: v.name, label: v.name, value: v.count }))} />
            </div>
          </div>
          <Attention items={pr.attention} can={can} />
        </Panel>

        <Panel title="Leave">
          <div className="grid gap-5 sm:grid-cols-2">
            <div>
              <p className="mb-1 text-sm font-medium text-muted">Away today</p>
              <LeaveList rows={lv.today} empty="Everyone is in today." />
              <p className="mb-1 mt-4 text-sm font-medium text-muted">Next 14 days</p>
              <LeaveList rows={lv.upcoming} empty="No leave coming up." />
              {lv.holidays.length > 0 && <>
                <p className="mb-1 mt-4 text-sm font-medium text-muted">Company holidays coming up</p>
                <ul className="space-y-1 text-sm">
                  {lv.holidays.map((h) => (
                    <li key={h.id} className="flex justify-between gap-2"><span className="truncate">★ {h.name}</span>
                      <span className="shrink-0 text-muted">{dayMonth(h.on_date)}</span></li>
                  ))}
                </ul>
              </>}
            </div>
            <div>
              <p className="mb-1 text-sm font-medium text-muted">Approved days in this period</p>
              <HBars color={SERIES_COLORS.leave} empty="No leave taken in this period"
                rows={lv.by_type.map((t) => ({ key: t.leave_type, label: t.label, value: t.days,
                  detail: `${t.requests} ${t.requests === 1 ? "request" : "requests"}, ${t.days} days` }))} />
              {lv.pending_approvals > 0 && (
                <Footnote>
                  {can("/leave") ? <Link to="/leave" className="font-medium text-navy hover:underline">
                    {lv.pending_approvals} {lv.pending_approvals === 1 ? "request" : "requests"} waiting for approval</Link>
                    : `${lv.pending_approvals} waiting for approval`}
                </Footnote>
              )}
            </div>
          </div>
        </Panel>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Top customers by value quoted">
          <HBars color={SERIES_COLORS.quotations} empty="No quotations in this period"
            rows={data.top_customers.map((c) => ({ key: c.name, label: c.name, value: c.value, shown: compactINR(c.value),
              detail: `${c.quotations} ${c.quotations === 1 ? "quotation" : "quotations"}, ₹ ${formatINR(c.value)}` }))} />
        </Panel>
        <Panel title="Top vendors by PO value">
          <HBars color={SERIES_COLORS.vendor_pos} empty="No vendor POs in this period"
            rows={vp.top_vendors.map((v) => ({ key: v.name, label: v.name, value: v.value, shown: compactINR(v.value),
              detail: `${v.count} ${v.count === 1 ? "PO" : "POs"}, ₹ ${formatINR(v.value)}` }))} />
        </Panel>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <TasksPanel data={data} can={can} />
        <MaterialsPanel data={data} can={can} />
        <InventoryPanel data={data} can={can} />
        <ManufacturingPanel data={data} can={can} />
      </div>
    </>
  );
}

function Details({ data, can }: { data: DashboardData; can: (p: string) => boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  const cp = data.customer_pos, vp = data.vendor_pos, pr = data.vendor_projects, lv = data.leave;
  return (
    <>
      {data.totals.quotations === 0 ? (
        <EmptyState title="No quotations in this period" body="Pick a longer period, or create a quotation to see it here." />
      ) : (
        <>
          <Panel title="Quotations by team member">
            <div className="-mx-4 -my-4 overflow-x-auto">
              <table className="w-full min-w-[480px] text-left">
                <thead className="border-b border-line bg-fixture-soft text-sm text-navy">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Team member</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Quotations</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Value</th>
                    <th className="px-4 py-2.5"><span className="sr-only">Show quotations</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {data.by_person.map((p) => {
                    const expanded = open === p.user_id;
                    return (
                      <Fragment key={p.user_id}>
                        <tr className="hover:bg-paper">
                          <td className="px-4 py-3 font-semibold">{p.name}</td>
                          <td className="px-4 py-3 text-right font-semibold">{p.quotations}</td>
                          <td className="px-4 py-3 text-right"><Values inr={p.value} usd={p.value_usd} /></td>
                          <td className="px-4 py-3 text-right">
                            <button onClick={() => setOpen(expanded ? null : p.user_id)} aria-expanded={expanded}
                              className="text-sm font-medium text-navy hover:underline">
                              {expanded ? "Hide quotations" : "Show quotations"}
                            </button>
                          </td>
                        </tr>
                        {expanded && (
                          <tr className="bg-paper">
                            <td colSpan={4} className="px-4 py-3"><QuoteRows quotes={p.quotes} link={can("/quotes")} /></td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Panel>

          <div className="grid gap-5 lg:grid-cols-2">
            <Panel title="Top customers (quotations)">
              <ol className="divide-y divide-line">
                {data.top_customers.map((c) => (
                  <li key={c.name} className="flex items-baseline justify-between gap-3 py-2">
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{c.name}</span>
                      <span className="text-sm text-muted">{c.quotations} {c.quotations === 1 ? "quotation" : "quotations"}</span>
                    </span>
                    <span className="shrink-0 font-semibold"><Values inr={c.value} usd={c.value_usd} /></span>
                  </li>
                ))}
              </ol>
            </Panel>
            <Panel title="Latest quotations">
              <QuoteRows quotes={data.recent} showCreator link={can("/quotes")} />
            </Panel>
          </div>

          {data.monthly.length > 0 && (
            <Panel title="Quotations per month">
              <MonthlyChart months={data.monthly} />
            </Panel>
          )}
        </>
      )}

      <Panel title="Customer POs received">
        {cp.recent.length === 0 ? <p className="text-sm text-muted">No customer POs in this period.</p> : (
          <Table head={["PO no", "Date", "Customer", "Project", "Status", "Value"]} right={[5]}>
            {cp.recent.map((r) => (
              <tr key={r.id} className="hover:bg-paper">
                <td className="px-3 py-2 font-medium">
                  {can("/customer-pos") ? <Link to={`/customer-pos/${r.id}`} className="text-navy hover:underline">{r.po_no}</Link> : r.po_no}
                </td>
                <td className="px-3 py-2 whitespace-nowrap">{formatDate(r.po_date)}</td>
                <td className="px-3 py-2">{r.customer}</td>
                <td className="px-3 py-2 text-muted">{r.project_name || "–"}</td>
                <td className="px-3 py-2"><Chip cls={CPO_STATUS_STYLES[r.status as CpoStatus]}>{CPO_STATUS_LABELS[r.status as CpoStatus] ?? r.status}</Chip></td>
                <td className="px-3 py-2 text-right font-semibold whitespace-nowrap">{formatMoney(r.value, r.currency)}</td>
              </tr>
            ))}
          </Table>
        )}
        {cp.top_customers.length > 0 && (
          <p className="mt-3 text-sm text-muted">Biggest customers by PO value (₹): {cp.top_customers.map((c) =>
            `${c.name} ${compactINR(c.value)}`).join(" · ")}</p>
        )}
      </Panel>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Vendor POs by vendor">
          {vp.top_vendors.length === 0 ? <p className="text-sm text-muted">No vendor POs in this period.</p> : (
            <Table head={["Vendor", "POs", "Value"]} right={[1, 2]}>
              {vp.top_vendors.map((v) => (
                <tr key={v.name}><td className="px-3 py-2">{v.name}</td><td className="px-3 py-2 text-right">{v.count}</td>
                  <td className="px-3 py-2 text-right font-semibold">{formatMoney(v.value, "INR")}</td></tr>
              ))}
            </Table>
          )}
          <Footnote>Total {formatMoney(vp.value, "INR")}, paid {formatMoney(vp.paid, "INR")}. Balance on all open POs:{" "}
            {formatMoney(vp.balance_due, "INR")}</Footnote>
        </Panel>
        <Panel title="Leave: today and the next 14 days">
          {lv.today.length + lv.upcoming.length === 0 ? <p className="text-sm text-muted">No one is away.</p> : (
            <Table head={["Name", "Type", "Dates", "Days", "Status"]} right={[3]}>
              {[...lv.today, ...lv.upcoming].map((r) => (
                <tr key={r.id}>
                  <td className="px-3 py-2"><span className="font-medium">{r.person_name}</span>
                    {r.team && <span className="block text-xs text-muted">{r.team}</span>}</td>
                  <td className="px-3 py-2"><Chip cls={LEAVE_STYLES[r.leave_type as LeaveType]}>{LEAVE_LABELS[r.leave_type as LeaveType]}</Chip></td>
                  <td className="px-3 py-2 whitespace-nowrap">{formatDate(r.from_date)}{r.to_date !== r.from_date && ` – ${formatDate(r.to_date)}`}</td>
                  <td className="px-3 py-2 text-right">{r.days}</td>
                  <td className="px-3 py-2 text-sm">{LEAVE_STATUS[r.status as keyof typeof LEAVE_STATUS] ?? r.status}</td>
                </tr>
              ))}
            </Table>
          )}
        </Panel>
      </div>

      <Panel title="Vendor projects that need attention">
        {pr.attention.length === 0 ? <p className="text-sm text-muted">Nothing overdue or due in the next 7 days.</p> : (
          <Table head={["Project", "Vendor", "Due", "Delivered", "Status"]} right={[3]}>
            {pr.attention.map((p) => (
              <tr key={p.id} className="hover:bg-paper">
                <td className="px-3 py-2 font-medium">
                  {can("/subvendor-projects") ? <Link to={`/subvendor-projects/${p.id}`} className="text-navy hover:underline">{p.title}</Link> : p.title}
                </td>
                <td className="px-3 py-2">{p.vendor}</td>
                <td className="px-3 py-2 whitespace-nowrap">{p.due_on && formatDate(p.due_on)}
                  <DueNote days={p.days_left} /></td>
                <td className="px-3 py-2 text-right">{p.progress}%</td>
                <td className="px-3 py-2">{VP_STATUS_LABELS[p.status as VpStatus]}</td>
              </tr>
            ))}
          </Table>
        )}
      </Panel>
    </>
  );
}

function Footnote({ children }: { children: ReactNode }) {
  return <p className="mt-3 border-t border-line pt-2 text-sm text-muted [&_b]:text-ink">{children}</p>;
}

function Chip({ cls, children }: { cls?: string; children: ReactNode }) {
  return <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap ${cls ?? "bg-paper text-muted"}`}>{children}</span>;
}

/** Overdue is shown in the danger colour with a warning sign and words, never colour alone. */
function DueNote({ days }: { days: number | null }) {
  const late = days !== null && days < 0;
  return (
    <span className={`block text-xs ${late ? "font-semibold text-danger" : "text-muted"}`}>
      {late && <span aria-hidden="true">⚠ </span>}{dueText(days)}
    </span>
  );
}

function Table({ head, right = [], children }: { head: string[]; right?: number[]; children: ReactNode }) {
  return (
    <div className="-mx-4 overflow-x-auto px-4">
      <table className="w-full min-w-[460px] text-left text-sm">
        <thead className="border-b border-line text-muted">
          <tr>{head.map((h, i) => <th key={h} className={`px-3 py-1.5 font-medium ${right.includes(i) ? "text-right" : ""}`}>{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-line">{children}</tbody>
      </table>
    </div>
  );
}

function Attention({ items, can }: { items: DashboardData["vendor_projects"]["attention"]; can: (p: string) => boolean }) {
  if (!items.length) return null;
  return (
    <div className="mt-4 border-t border-line pt-3">
      <p className="mb-1 text-sm font-medium text-muted">Overdue or due within 7 days</p>
      <ul className="divide-y divide-line">
        {items.map((p) => (
          <li key={p.id} className="flex items-center justify-between gap-3 py-1.5 text-sm">
            <span className="min-w-0">
              {can("/subvendor-projects")
                ? <Link to={`/subvendor-projects/${p.id}`} className="font-medium text-navy hover:underline">{p.title}</Link>
                : <span className="font-medium">{p.title}</span>}
              <span className="text-muted"> · {p.vendor}</span>
            </span>
            <span className="shrink-0 text-right"><DueNote days={p.days_left} /></span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function LeaveList({ rows, empty }: { rows: DashboardLeave[]; empty: string }) {
  if (!rows.length) return <p className="text-sm text-muted">{empty}</p>;
  return (
    <ul className="space-y-1.5">
      {rows.map((r) => (
        <li key={r.id} className="flex items-center justify-between gap-2 text-sm">
          <span className="min-w-0 truncate"><span className="font-medium">{r.person_name}</span>
            {r.status === "pending" && <span className="text-muted"> (to approve)</span>}</span>
          <span className="flex shrink-0 items-center gap-2">
            <Chip cls={LEAVE_STYLES[r.leave_type as LeaveType]}>{LEAVE_LABELS[r.leave_type as LeaveType]}</Chip>
            <span className="whitespace-nowrap text-muted">{r.from_date === r.to_date ? dayMonth(r.from_date)
              : `${dayMonth(r.from_date)} – ${dayMonth(r.to_date)}`}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function TasksPanel({ data, can }: { data: DashboardData; can: (p: string) => boolean }) {
  const t = data.tasks, d = t.today;
  const missing = d.people.filter((p) => !p.entered && !p.on_leave);
  const done = share(t.period_done, t.period_tasks);
  return (
    <Panel title="Daily tasks" actions={can("/tasks") ? <Link to="/tasks?view=entries" className="text-sm font-medium text-navy hover:underline">Who's filled in →</Link> : undefined}>
      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <p className="mb-1 text-sm font-medium text-muted">Today</p>
          <p className="text-sm"><b className="text-2xl text-navy">{d.entered}</b> filled in · <b className={missing.length ? "text-danger" : ""}>{missing.length}</b> not yet
            {d.on_leave ? ` · ${d.on_leave} on leave` : ""}</p>
          <p className="text-sm text-muted">{d.done} of {d.tasks} tasks done · {d.hours} h logged</p>
          {missing.length > 0 && (
            <>
              <p className="mb-1 mt-3 text-sm font-medium text-danger">⚠ Not filled in yet</p>
              <p className="text-sm">{missing.map((p) => p.name).join(", ")}</p>
            </>
          )}
        </div>
        <div className="space-y-3">
          <Meter value={done ?? 0} color={SERIES_COLORS.tasks} label="Tasks done in this period" />
          <p className="text-sm text-muted"><b className="text-ink">{t.period_done}</b> of <b className="text-ink">{t.period_tasks}</b> tasks ·{" "}
            <b className="text-ink">{t.period_hours}</b> hours logged</p>
        </div>
      </div>
    </Panel>
  );
}

function MaterialsPanel({ data, can }: { data: DashboardData; can: (p: string) => boolean }) {
  const m = data.materials;
  return (
    <Panel title="Items to be procured" actions={can("/material-requests") ? <Link to="/material-requests" className="text-sm font-medium text-navy hover:underline">Open the list →</Link> : undefined}>
      <p className="mb-3 text-sm"><b className="text-2xl text-navy">{m.to_procure}</b> to procure · <b>{m.ordered}</b> ordered, not received
        {m.late > 0 && <> · <b className="text-danger">{m.late}</b> past the date needed</>}
        {m.urgent > 0 && <> · <b>{m.urgent}</b> urgent</>}</p>
      <p className="mb-1 text-sm font-medium text-muted">Open lines by project</p>
      {/* Material requests are purchases, so they share the vendor PO colour. */}
      <HBars color={SERIES_COLORS.vendor_pos} empty="Nothing waiting to be bought"
        rows={m.by_project.map((p) => ({ key: p.name, label: p.name, value: p.count, shown: String(p.count),
          detail: `${p.count} open ${p.count === 1 ? "line" : "lines"}` }))} />
    </Panel>
  );
}

function InventoryPanel({ data, can }: { data: DashboardData; can: (p: string) => boolean }) {
  const inv = data.inventory;
  const q = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, ""));
  return (
    <Panel title="Inventory" actions={can("/inventory") ? <Link to="/inventory" className="text-sm font-medium text-navy hover:underline">Stock list →</Link> : undefined}>
      {inv.items === 0 ? <p className="text-sm text-muted">No stock items yet. Add them or upload your stock list in Inventory.</p> : (
        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <p className="text-sm"><b className="text-2xl text-navy">{inv.items}</b> items · <b className={inv.low ? "text-draft" : ""}>{inv.low}</b> running low ·{" "}
              <b className={inv.out ? "text-danger" : ""}>{inv.out}</b> out of stock</p>
            <p className="text-sm text-muted">This period: {inv.moves_in} movements in, {inv.moves_out} out</p>
            {inv.attention.length > 0 && (
              <>
                <p className="mb-1 mt-3 text-sm font-medium text-muted">Needs buying</p>
                <ul className="space-y-1 text-sm">{inv.attention.map((a) => (
                  <li key={a.id} className="flex justify-between gap-2">
                    <span className="truncate">{can("/inventory") ? <Link to={`/inventory/${a.id}`} className="hover:underline">{a.name}</Link> : a.name}</span>
                    <span className={`whitespace-nowrap tabular-nums ${a.state === "out" ? "font-semibold text-danger" : "text-draft"}`}>
                      {a.state === "out" ? "⚠ " : ""}{q(a.on_hand)}{a.min_qty ? ` / min ${q(a.min_qty)}` : ""} {a.unit}</span>
                  </li>))}</ul>
              </>
            )}
          </div>
          <div>
            <p className="mb-1 text-sm font-medium text-muted">Issues to projects this period</p>
            {inv.issues_by_project.length === 0 ? <p className="text-sm text-muted">None</p> : (
              <ol className="space-y-1 text-sm">{inv.issues_by_project.map((p) => (
                <li key={p.name} className="flex justify-between gap-2"><span className="truncate">{p.name}</span>
                  <span className="tabular-nums text-muted">{p.count} {p.count === 1 ? "issue" : "issues"}</span></li>))}</ol>
            )}
          </div>
        </div>
      )}
    </Panel>
  );
}

/** The machine shop's materials list with how many open CNC / lathe jobs use each and how many were completed this period. */
function MaterialUse({ list, canEdit }: { list: DashboardData["manufacturing"]["materials"]; canEdit: boolean }) {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const listedNames = new Set(list.filter((m) => m.listed).map((m) => m.name.toLowerCase()));
  return (
    <>
      <p className="mb-1 mt-4 flex items-baseline justify-between gap-2 text-sm font-medium text-muted">
        <span>Materials <span className="text-xs font-normal">(open jobs, and done this period)</span></span>
        {canEdit && <Link to="/manufacturing/materials" className="text-xs font-medium text-navy hover:underline">Materials page →</Link>}
      </p>
      {list.length === 0 ? <p className="text-sm text-muted">No materials listed yet.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-muted"><tr>
              <th className="py-1 pr-2 font-medium">Material · grade / part no</th>
              <th className="px-2 py-1 font-medium">Size</th>
              <th className="px-2 py-1 text-right font-medium">Available</th>
              <th className="px-2 py-1 text-right font-medium">Open</th>
              <th className="whitespace-nowrap px-2 py-1 text-right font-medium">CNC · Lathe</th>
              <th className="py-1 pl-2 text-right font-medium">Done</th>
            </tr></thead>
            <tbody className="divide-y divide-line tabular-nums">
              {list.map((m) => (
                <tr key={`${m.listed}|${m.name}|${m.grade}`} className={m.listed ? "" : "text-muted"}>
                  <td className="py-1.5 pr-2">
                    <span className={m.listed ? "font-medium text-ink" : "italic"}>{m.name}</span>
                    {!m.listed && <span className="ml-1.5 rounded bg-draft-soft px-1 text-[11px] font-semibold not-italic text-draft">
                      {listedNames.has(m.name.toLowerCase()) && !m.grade ? "grade not given" : "not in the list"}</span>}
                    {m.grade && <span className="block text-xs text-muted">{m.grade}</span>}
                  </td>
                  <td className="whitespace-nowrap px-2 py-1.5">{m.size || <span className="text-muted">—</span>}</td>
                  <td className="whitespace-nowrap px-2 py-1.5 text-right">{m.listed && m.qty != null ? <>
                    <b className="text-ink">{stockText(m)}</b>
                    <span className={`block text-[11px] ${m.counted_on && !countDue(m, today) ? "text-muted" : "font-semibold text-draft"}`}>
                      {m.counted_on ? `as of ${formatDate(m.counted_on)}` : ""}{countDue(m, today) ? " · update due" : ""}</span></>
                    : <span className="text-muted">—</span>}</td>
                  <td className={`px-2 py-1.5 text-right ${m.open ? "font-semibold text-navy" : "text-muted"}`}>{m.open}</td>
                  <td className="px-2 py-1.5 text-right text-muted">{m.cnc} · {m.lathe}</td>
                  <td className="py-1.5 pl-2 text-right">{m.completed}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function ManufacturingPanel({ data, can }: { data: DashboardData; can: (p: string) => boolean }) {
  const mf = data.manufacturing;
  const q = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, ""));
  const link = can("/manufacturing/cnc");
  return (
    <Panel title="Manufacturing: open jobs">
      <div className="grid gap-4 sm:grid-cols-2">
        {(["cnc", "lathe"] as const).map((m) => {
          const x = mf.machines[m];
          return (
            <div key={m} className="rounded-md border border-line px-3 py-2.5">
              <p className="flex items-baseline justify-between gap-2">
                <span className="font-semibold text-navy">{MACHINES[m]}</span>
                {link && <Link to={`/manufacturing/${m}`} className="text-xs font-medium text-navy hover:underline">Open →</Link>}
              </p>
              <p className="text-sm"><b className="text-2xl text-navy">{x.open}</b> open
                {x.late > 0 && <> · <b className="text-danger">⚠ {x.late} late</b></>}
                {x.urgent > 0 && <> · <b>{x.urgent}</b> urgent</>}</p>
              <p className="text-sm text-muted">{x.requested} waiting to be accepted · {x.accepted} in work{x.on_hold ? ` · ${x.on_hold} on hold` : ""}</p>
              <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
                <span className="text-muted">Machinists:</span>
                <span className={`whitespace-nowrap rounded border px-1.5 font-semibold ${WORK_STYLES.not_started}`}>{x.yet_to_start ?? 0} {WORK_LABELS.not_started.toLowerCase()}</span>
                <span className={`whitespace-nowrap rounded border px-1.5 font-semibold ${WORK_STYLES.in_progress}`}>{x.in_progress ?? 0} {WORK_LABELS.in_progress.toLowerCase()}</span>
              </p>
              <p className="mt-1 text-xs text-muted">This period: <b className="text-ink">{x.completed}</b> completed · <b className="text-ink">{x.stored}</b> given to store</p>
            </div>
          );
        })}
      </div>
      <p className="mb-1 mt-4 text-sm font-medium text-muted">Machinist workload</p>
      {mf.by_machinist.length === 0 ? (
        <p className="text-sm text-muted">No jobs assigned to a machinist{mf.unassigned ? `; ${mf.unassigned} open ${mf.unassigned === 1 ? "job is" : "jobs are"} not assigned yet` : ""}.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-muted"><tr>
              <th className="py-1 pr-2 font-medium">Machinist</th>
              <th className="px-2 py-1 text-right font-medium">Open</th>
              <th className="px-2 py-1 text-right font-medium">Yet to start</th>
              <th className="px-2 py-1 text-right font-medium">In progress</th>
              <th className="px-2 py-1 text-right font-medium">On hold</th>
              <th className="px-2 py-1 text-right font-medium">Late</th>
              <th className="px-2 py-1 text-right font-medium">Urgent</th>
              <th className="py-1 pl-2 text-right font-medium">Done</th>
            </tr></thead>
            <tbody className="divide-y divide-line tabular-nums">
              {mf.by_machinist.map((w) => (
                <tr key={w.person_id}>
                  <td className="py-1.5 pr-2 font-medium">{w.name}</td>
                  <td className="px-2 py-1.5 text-right"><b className="text-navy">{w.open}</b>
                    <span className="block whitespace-nowrap text-[11px] text-muted">CNC {w.cnc} · Lathe {w.lathe}</span></td>
                  <td className="px-2 py-1.5 text-right text-muted">{w.yet_to_start ?? 0}</td>
                  <td className={`px-2 py-1.5 text-right ${w.in_progress ? "font-semibold text-draft" : "text-muted"}`}>{w.in_progress ?? 0}</td>
                  <td className="px-2 py-1.5 text-right text-muted">{w.on_hold}</td>
                  <td className={`px-2 py-1.5 whitespace-nowrap text-right ${w.late ? "font-semibold text-danger" : "text-muted"}`}>{w.late ? `⚠ ${w.late}` : "0"}</td>
                  <td className={`px-2 py-1.5 text-right ${w.urgent ? "font-semibold text-ink" : "text-muted"}`}>{w.urgent}</td>
                  <td className="py-1.5 pl-2 text-right">{w.completed}</td>
                </tr>
              ))}
              {mf.unassigned > 0 && (
                <tr><td className="whitespace-nowrap py-1.5 pr-2 italic text-muted">Not assigned</td>
                  <td className="px-2 py-1.5 text-right font-semibold text-draft">{mf.unassigned}</td><td colSpan={6} /></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      <MaterialUse list={mf.materials ?? []} canEdit={can("/manufacturing/materials")} />
      <p className="mb-1 mt-4 text-sm font-medium text-muted">Needs attention</p>
      {mf.attention.length === 0 ? <p className="text-sm text-muted">No open jobs.</p> : (
        <ul className="divide-y divide-line text-sm">
          {mf.attention.map((a) => (
            <li key={a.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 py-1.5">
              {link ? <Link to={`/manufacturing/${a.machine}/${a.id}`} className="font-semibold text-navy hover:underline">{a.job_no}</Link>
                : <span className="font-semibold">{a.job_no}</span>}
              <span className="min-w-0 flex-1 truncate">{a.part_name} × {q(a.qty)} {a.unit}
                {(a.project || a.customer) && <span className="text-muted"> · {a.project || a.customer}</span>}</span>
              <span className={`rounded px-1.5 py-0.5 text-xs font-semibold ${JOB_STYLES[a.status]}`}>{JOB_LABELS[a.status]}</span>
              {a.machinist && a.status !== "on_hold" && a.work_status &&
                <span className={`rounded border px-1.5 text-xs font-semibold ${WORK_STYLES[a.work_status]}`} title={`${a.machinist}'s status`}>{WORK_LABELS[a.work_status]}</span>}
              {a.urgent && <span className="text-xs font-semibold text-danger">Urgent</span>}
              <span className={`w-full text-xs sm:w-auto ${a.late ? "font-semibold text-danger" : "text-muted"}`}>
                {a.needed_by ? `${a.late ? "⚠ was needed" : "needed"} by ${formatDate(a.needed_by)}` : "no date"}
                {a.machinist && <span className="font-normal text-muted"> · {a.machinist}</span>}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** Rupee and dollar totals, each on its own line; never added together. */
function Values({ inr, usd }: { inr: number; usd: number }) {
  return (
    <span className="inline-flex flex-col items-end whitespace-nowrap">
      {(inr > 0 || !usd) && <span>{formatMoney(inr, "INR")}</span>}
      {usd > 0 && <span>{formatMoney(usd, "USD")}</span>}
    </span>
  );
}

function Stat({ label, value, detail, color, alert }:
  { label: string; value: string; detail?: string; color?: string; alert?: boolean }) {
  return (
    <div className="rounded-lg border border-line bg-white px-4 py-3">
      <p className="flex items-center gap-1.5 text-sm text-muted">{color && <Swatch color={color} />}{label}</p>
      <p className="text-3xl font-bold text-navy">{value}</p>
      {detail && <p className={`text-sm ${alert ? "font-medium text-danger" : "text-muted"}`}>{alert && <span aria-hidden="true">⚠ </span>}{detail}</p>}
    </div>
  );
}

function QuoteRows({ quotes, showCreator, link = true }: { quotes: DashboardQuote[]; showCreator?: boolean; link?: boolean }) {
  return (
    <ul className="divide-y divide-line">
      {quotes.map((q) => (
        <li key={q.id}>
          <Link to={link ? `/quotes/${q.id}` : "#"} onClick={(e) => { if (!link) e.preventDefault(); }}
            className="block py-2 hover:bg-white/60">
            <span className="flex min-w-0 items-center gap-2">
              <RefBlock refNo={q.ref_no} size="sm" />
              <span className="truncate">{q.customer}</span>
            </span>
            <span className="mt-1 flex items-baseline justify-between gap-3 text-sm">
              <span className="text-muted">{showCreator ? `${q.created_by_name}, ` : ""}{istDate(q.created_at)}</span>
              <span className="font-semibold">{formatMoney(q.value, q.currency)}</span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
