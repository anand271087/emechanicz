import { useState } from "react";
import { Link } from "react-router-dom";
import { EmptyState, ErrorNote, PageHeader, Panel, Spinner } from "../../components/ui";
import { api } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useLoad } from "../../lib/useLoad";
import { canOpen, MODULES } from "../registry";
import { dmy, LEAVE_LABELS, type LeaveType } from "../people/peopleLogic";
import { MaterialChip } from "../manufacturing/Jobs";
import { JOB_LABELS, JOB_STYLES, MACHINES, qtyText, stockText, workOpen, type JobStatus, type Machine, type WorkStatus } from "../manufacturing/mfgLogic";
import { WorkStatusPicker } from "../manufacturing/WorkBits";
import { STAGE_LABELS, STAGE_STYLES, type StageStatus } from "../projects/projLogic";
import { hoursText, type Task } from "../tasks/taskLogic";
import { periodLabel, type Series } from "./myWorkLogic";

interface StageRow {
  project_id: string; project: string; customer: string; customer_po_no: string; project_status: string; project_due: string | null;
  stage_id: string; stage: string; sl_no: number; status: StageStatus; from: string | null; to: string | null;
  done_on: string | null; open: boolean; overdue: boolean;
}
interface MyWorkData {
  today: string; fy: string; person: { id: string; name: string; team: string } | null;
  materials: { to_procure: number; ordered: number };
  stages: StageRow[];
  completed: { projects: Series; stages: Series; open_projects: number; recent: { id: string; title: string; customer: string; completed_on: string }[] } | null;
  tasks: Task[]; week_hours: number; today_hours: number;
  leave: { balances: { leave_type: LeaveType; label: string; allowance: number | null; taken: number; pending: number; left: number | null }[];
    upcoming: { id: string; leave_type: LeaveType; from_date: string; to_date: string; days: number; status: string }[] } | null;
  machine_jobs: {
    open: number; cnc: number; lathe: number; accepted: number; on_hold: number; late: number; urgent: number; completed: Series;
    jobs: { id: string; machine: Machine; job_no: string; part_name: string; material: string; grade: string; size: string; qty: number; unit: string;
      status: JobStatus; work_status: WorkStatus; urgent: boolean; late: boolean; needed_by: string | null; project: string; customer: string;
      stock: { qty: number | null; unit: string; counted_on: string | null; size: string } | null }[];
  } | null;
}

/** The colour of the one series on this page (first slot of the dashboard palette). */
const BAR = "#257de0";

export default function MyWork() {
  const { isAdmin, modules } = useAuth();
  const { data, error, reload } = useLoad(() => api<MyWorkData>("/api/v1/my-work"), []);
  const can = (path: string) => { const m = MODULES.find((x) => x.path === path); return !!m && canOpen(m, isAdmin, modules); };
  if (error) return <ErrorNote message={error} />;
  if (!data) return <Spinner />;
  const link = (path: string, label: string) => can(path) ? <Link to={path} className="text-sm font-medium text-navy hover:underline">{label}</Link> : undefined;

  if (!data.person) {
    return (
      <>
        <PageHeader title="My work" />
        <EmptyState title="Your login isn't linked to a name in People yet"
          body="Ask an admin to link your login under People → More. Then your projects, tasks and leave show here." />
        {(data.materials.to_procure + data.materials.ordered) > 0 && (
          <p className="mt-4 text-sm">You have {data.materials.to_procure + data.materials.ordered} material requests still open. <Link to="/material-requests" className="font-medium text-navy hover:underline">See them</Link></p>
        )}
      </>
    );
  }
  const open = data.stages.filter((s) => s.open);
  const c = data.completed!;
  const openTasks = data.tasks.filter((t) => t.status !== "done");

  return (
    <>
      <PageHeader title="My work"><p className="text-muted">{data.person.name}{data.person.team ? ` · ${data.person.team}` : ""} · {dmy(data.today)}</p></PageHeader>

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label="Stages I'm on" value={open.length} sub={`${c.open_projects} open ${c.open_projects === 1 ? "project" : "projects"}`}
          warn={open.filter((s) => s.overdue).length ? `${open.filter((s) => s.overdue).length} past the end date` : ""} />
        <Tile label="Projects completed" value={c.projects.month} sub={`this month · ${c.projects.week} this week · ${c.projects.year} in FY ${data.fy}`} />
        <Tile label="Today's tasks" value={openTasks.length} sub={`${data.tasks.length - openTasks.length} done · ${hoursText(data.today_hours)} logged today`} />
        <Tile label="Hours this week" value={data.week_hours} sub="from your task log" />
      </div>

      <div className="grid gap-5 lg:grid-cols-[3fr_2fr]">
        <Panel title="My project stages" actions={link("/projects", "Project Tracking →")}>
          {open.length === 0 ? <p className="text-sm text-muted">You aren't on any open stage right now.</p> : (
            <ul className="divide-y divide-line">
              {open.map((s) => (
                <li key={s.stage_id} className="flex flex-wrap items-start justify-between gap-2 py-2.5">
                  <span className="min-w-0">
                    <span className="block font-medium text-ink">
                      {can("/projects") ? <Link to={`/projects/${s.project_id}`} className="hover:underline">{s.project}</Link> : s.project}
                      <span className="text-muted"> · {s.stage}</span></span>
                    <span className="block text-sm text-muted">{[s.customer, s.customer_po_no && `PO ${s.customer_po_no}`].filter(Boolean).join(" · ") || "Internal"}</span>
                  </span>
                  <span className="text-right text-sm">
                    <span className={`rounded border px-2 py-0.5 text-xs font-semibold ${STAGE_STYLES[s.status]}`}>{STAGE_LABELS[s.status]}</span>
                    <span className="mt-1 block text-muted">{s.from ? dmy(s.from) : "No start"} → {s.to ? dmy(s.to) : "open"}</span>
                    {s.overdue && <span className="block font-medium text-danger">Past the end date</span>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Today's tasks" actions={link("/tasks", "Log hours →")}>
          {data.tasks.length === 0 ? <p className="text-sm text-muted">No tasks for today.</p> : (
            <ul className="divide-y divide-line">
              {data.tasks.map((t) => (
                <li key={t.id} className="flex items-start justify-between gap-2 py-2">
                  <span className={t.status === "done" ? "text-muted line-through" : "text-ink"}>{t.title}
                    {t.project_title && <span className="block text-xs text-muted no-underline">{t.project_title}</span>}</span>
                  <span className="whitespace-nowrap text-sm text-muted">{t.status === "done" ? "Done" : ""} {t.hours ? hoursText(t.hours) : ""}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      {data.machine_jobs && <MachineJobs m={data.machine_jobs} fy={data.fy} onChanged={reload} />}

      <div className="mt-5 grid gap-5 lg:grid-cols-[3fr_2fr]">
        <Completed c={c} />
        <div className="space-y-5">
          {data.leave && (
            <Panel title={`My leave · FY ${data.fy}`} actions={link("/leave", "Apply →")}>
              <table className="w-full text-sm">
                <thead className="text-left text-muted"><tr><th className="py-1 font-medium">Type</th><th className="py-1 text-right font-medium">Taken</th>
                  <th className="py-1 text-right font-medium">Waiting</th><th className="py-1 text-right font-medium">Left</th></tr></thead>
                <tbody>{data.leave.balances.map((b) => (
                  <tr key={b.leave_type} className="border-t border-line"><td className="py-1.5">{b.label}</td>
                    <td className="py-1.5 text-right tabular-nums">{b.taken}</td><td className="py-1.5 text-right tabular-nums">{b.pending || "—"}</td>
                    <td className="py-1.5 text-right tabular-nums">{b.left ?? "No limit"}</td></tr>))}</tbody>
              </table>
              {data.leave.upcoming.length > 0 && (
                <ul className="mt-3 space-y-1 text-sm">
                  {data.leave.upcoming.map((r) => (
                    <li key={r.id}>{LEAVE_LABELS[r.leave_type]}: {dmy(r.from_date)}{r.to_date !== r.from_date ? ` to ${dmy(r.to_date)}` : ""}
                      <span className="text-muted"> · {r.status === "pending" ? "waiting for approval" : "approved"}</span></li>))}
                </ul>
              )}
            </Panel>
          )}
          <Panel title="My material requests" actions={<Link to="/material-requests?view=mine" className="text-sm font-medium text-navy hover:underline">Request material →</Link>}>
            <p className="text-sm"><b className="text-ink">{data.materials.to_procure}</b> waiting to be bought · <b className="text-ink">{data.materials.ordered}</b> ordered</p>
          </Panel>
        </div>
      </div>
    </>
  );
}

/** CNC / lathe jobs assigned to me as machinist. */
function MachineJobs({ m, fy, onChanged }: { m: NonNullable<MyWorkData["machine_jobs"]>; fy: string; onChanged: () => void }) {
  return (
    <Panel title="My machine jobs" className="mt-5" actions={<Link to="/manufacturing/cnc" className="text-sm font-medium text-navy hover:underline">CNC &amp; Lathe →</Link>}>
      <p className="text-sm"><b className="text-2xl text-navy">{m.open}</b> open
        <span className="text-muted"> ({m.cnc} CNC · {m.lathe} Lathe) · {m.accepted} in work · {m.on_hold} on hold</span>
        {m.late > 0 && <> · <b className="text-danger">⚠ {m.late} late</b></>}
        {m.urgent > 0 && <> · <b>{m.urgent}</b> urgent</>}</p>
      <p className="mb-2 text-sm text-muted">Completed: <b className="text-ink">{m.completed.week}</b> this week · <b className="text-ink">{m.completed.month}</b> this month ·{" "}
        <b className="text-ink">{m.completed.year}</b> in FY {fy}</p>
      {m.jobs.length === 0 ? <p className="text-sm text-muted">No open jobs assigned to you.</p> : (
        <ul className="divide-y divide-line">
          {m.jobs.map((j) => (
            <li key={j.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
              <Link to={`/manufacturing/${j.machine}/${j.id}`} className="w-52 shrink-0 whitespace-nowrap font-semibold text-navy hover:underline">{j.job_no}</Link>
              <span className="min-w-40 flex-1">
                <span className="font-medium text-ink">{j.part_name}</span> × {qtyText(j.qty)} {j.unit}
                <span className="block text-xs text-muted">{MACHINES[j.machine]} · {j.project || j.customer || "No project"}</span>
              </span>
              <span className="flex flex-col items-start gap-0.5">
                <MaterialChip job={j} />
                <StockNote stock={j.stock} hasMaterial={!!j.material} />
              </span>
              <span className={`rounded px-2 py-0.5 text-xs font-semibold ${JOB_STYLES[j.status]}`}>{JOB_LABELS[j.status]}</span>
              {j.urgent && <span className="rounded bg-danger-soft px-1.5 py-0.5 text-xs font-semibold text-danger">Urgent</span>}
              <span className={`w-36 text-right text-sm ${j.late ? "font-semibold text-danger" : "text-muted"}`}>
                {j.needed_by ? `${j.late ? "⚠ was due" : "Needed by"} ${dmy(j.needed_by)}` : "No date"}</span>
              <div className="flex w-full items-center justify-end gap-2">
                <span className="text-xs text-muted">My status:</span>
                {workOpen(j.status) ? <WorkStatusPicker compact jobId={j.id} value={j.work_status} onSaved={onChanged} />
                  : <span className="text-xs text-muted">{JOB_LABELS[j.status]}: the manufacturing team has to reopen it</span>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** How much of the job's material the store had at the inventory lead's last weekly count. */
function StockNote({ stock, hasMaterial }: { stock: NonNullable<MyWorkData["machine_jobs"]>["jobs"][number]["stock"]; hasMaterial: boolean }) {
  if (!hasMaterial) return null;
  if (!stock) return <span className="text-xs text-muted">Not in the materials list</span>;
  if (stock.qty == null) return <span className="text-xs text-muted">Available: not counted yet</span>;
  return (
    <span className={`text-xs ${stock.qty > 0 ? "text-muted" : "font-semibold text-danger"}`}>
      Available: <b className={stock.qty > 0 ? "text-ink" : ""}>{stockText(stock)}</b>
      {stock.size && <> of {stock.size}</>}{stock.counted_on && <> · as of {dmy(stock.counted_on)}</>}
      {stock.qty <= 0 && " ⚠"}
    </span>
  );
}

function Tile({ label, value, sub, warn }: { label: string; value: number; sub: string; warn?: string }) {
  return (
    <div className="rounded-lg border border-line bg-white px-4 py-3">
      <p className="text-sm font-medium text-muted">{label}</p>
      <p className="text-3xl font-bold text-navy tabular-nums">{value}</p>
      <p className="text-xs text-muted">{sub}</p>
      {warn && <p className="text-xs font-medium text-danger">⚠ {warn}</p>}
    </div>
  );
}

type Kind = "projects" | "stages";
type Period = "weeks" | "months";

/** Projects (or stages) completed per week or month: one series of labelled columns, with a table view. */
function Completed({ c }: { c: NonNullable<MyWorkData["completed"]> }) {
  const [kind, setKind] = useState<Kind>("projects");
  const [period, setPeriod] = useState<Period>("weeks");
  const [table, setTable] = useState(false);
  const s = c[kind];
  const points = period === "weeks" ? s.weeks.map((w) => ({ key: w.start, label: periodLabel(w.start, "week"), count: w.count }))
    : s.months.map((m) => ({ key: m.month, label: periodLabel(m.month, "month"), count: m.count }));
  const max = Math.max(1, ...points.map((p) => p.count));
  const toggle = <T extends string>(value: T, set: (v: T) => void, options: [T, string][], label: string) => (
    <div role="group" aria-label={label} className="flex rounded-md border border-line p-0.5">
      {options.map(([k, l]) => (
        <button key={k} type="button" aria-pressed={value === k} onClick={() => set(k)}
          className={`rounded px-2.5 py-1 text-xs font-semibold ${value === k ? "bg-navy text-white" : "text-muted hover:text-navy"}`}>{l}</button>
      ))}
    </div>
  );

  return (
    <Panel title={`${kind === "projects" ? "Projects" : "Stages"} I completed`}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {toggle(kind, setKind, [["projects", "Projects"], ["stages", "Stages"]], "What to count")}
        {toggle(period, setPeriod, [["weeks", "By week"], ["months", "By month"]], "Period")}
        <button type="button" className="ml-auto text-sm font-medium text-navy hover:underline" onClick={() => setTable(!table)}>
          {table ? "Show chart" : "Show table"}</button>
      </div>
      <p className="mb-3 text-sm text-muted"><b className="text-ink">{s.week}</b> this week · <b className="text-ink">{s.month}</b> this month ·{" "}
        <b className="text-ink">{s.year}</b> this financial year</p>
      {table ? (
        <table className="w-full text-sm">
          <thead className="text-left text-muted"><tr><th className="py-1 font-medium">{period === "weeks" ? "Week of" : "Month"}</th>
            <th className="py-1 text-right font-medium">Completed</th></tr></thead>
          <tbody>{points.map((p) => <tr key={p.key} className="border-t border-line"><td className="py-1.5">{p.label}</td>
            <td className="py-1.5 text-right tabular-nums">{p.count}</td></tr>)}</tbody>
        </table>
      ) : (
        <div className="flex h-40 items-end gap-2 border-b border-line" role="img"
          aria-label={points.map((p) => `${p.label}: ${p.count}`).join(", ")}>
          {points.map((p) => (
            <div key={p.key} className="flex h-full flex-1 flex-col items-center justify-end gap-1" title={`${p.label}: ${p.count}`}>
              {p.count > 0 && <span className="text-xs font-semibold text-ink tabular-nums">{p.count}</span>}
              <div className="w-full max-w-10 rounded-t" style={{ height: `${(p.count / max) * 75}%`, minHeight: p.count ? 4 : 0, background: BAR }} />
            </div>
          ))}
        </div>
      )}
      {!table && (
        <div className="mt-1 flex gap-2">{points.map((p) => <span key={p.key} className="flex-1 text-center text-[11px] text-muted">{p.label}</span>)}</div>
      )}
      {c.recent.length > 0 && (
        <>
          <p className="mb-1 mt-4 text-sm font-medium text-muted">Recently completed projects</p>
          <ul className="space-y-1 text-sm">{c.recent.map((p) => (
            <li key={p.id}>{p.title}{p.customer ? <span className="text-muted"> · {p.customer}</span> : null}
              <span className="text-muted"> · {dmy(p.completed_on)}</span></li>))}</ul>
        </>
      )}
    </Panel>
  );
}

