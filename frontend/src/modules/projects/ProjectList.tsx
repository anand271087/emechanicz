import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Button, EmptyState, ErrorNote, Input, Modal, PageHeader, Select, Spinner, Textarea, useToast } from "../../components/ui";
import { api, downloadFile, put } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { formatDate } from "../../lib/inr";
import { useLoad } from "../../lib/useLoad";
import { addDays, dmy, toDate } from "../people/peopleLogic";
import {
  days, dueText, onDay, shortDate, STAGE_STYLES, STATUS_LABELS, STATUS_STYLES, templateToText, textToTemplate, weekStart,
  type Project, type ProjectOptions, type ProjectStatus, type Resources, type Work,
} from "./projLogic";

type Tab = "projects" | "resources" | "day";
const TABS: [Tab, string][] = [["projects", "Projects"], ["resources", "Who's on what (week)"], ["day", "Day view"]];
const todayIso = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function ProjectStatusBadge({ status }: { status: ProjectStatus }) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_STYLES[status]}`}>
      <span className="size-1.5 rounded-full bg-current" />{STATUS_LABELS[status]}
    </span>
  );
}

export default function ProjectList() {
  const { isAdmin } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = (params.get("view") as Tab) || "projects";
  const { data: options, reload: reloadOptions } = useLoad(() => api<ProjectOptions>("/api/v1/projects/options"), []);
  const [editStages, setEditStages] = useState(false);

  return (
    <>
      <PageHeader title="Project Tracking" actions={<>
        {isAdmin && <Button variant="secondary" onClick={() => setEditStages(true)}>Stages</Button>}
        {isAdmin && <Button variant="secondary" onClick={() => navigate("/projects/import")}>Upload project list</Button>}
        <Button onClick={() => navigate("/projects/new")}>New project</Button>
      </>}>
        <p className="text-muted">Customer jobs, the stage each one is at, and who is working on it.</p>
      </PageHeader>
      <div role="tablist" className="mb-4 flex flex-wrap gap-1 border-b border-line">
        {TABS.map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} type="button" onClick={() => setParams(k === "projects" ? {} : { view: k })}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-semibold ${tab === k ? "border-navy text-navy" : "border-transparent text-muted hover:text-navy"}`}>
            {label}
          </button>
        ))}
      </div>
      {tab === "projects" && <Projects options={options} />}
      {tab === "resources" && <Week />}
      {tab === "day" && <Day />}
      {editStages && options && <StagesDialog stages={templateToText(options.stages)} onClose={() => setEditStages(false)}
        onSaved={() => { setEditStages(false); reloadOptions(); }} />}
    </>
  );
}

const FILTERS: [string, string][] = [["open", "Open (not completed)"], ["overdue", "Overdue"], ["", "All"],
  ...(Object.entries(STATUS_LABELS) as [string, string][])];

function Projects({ options }: { options: ProjectOptions | null }) {
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("open");
  const [stage, setStage] = useState("");
  const [person, setPerson] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setQuery(search), 250);
    return () => clearTimeout(t);
  }, [search]);
  const qs = new URLSearchParams({ search: query, status, stage, person_id: person }).toString();
  const { data, error, loading } = useLoad(() => api<Project[]>(`/api/v1/projects?${qs}`), [qs]);
  const overdue = data?.filter((p) => p.overdue).length ?? 0;

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Input type="search" placeholder="Search customer, project, PO, person" value={search}
          onChange={(e) => setSearch(e.target.value)} className="sm:max-w-xs" aria-label="Search projects" />
        <Select aria-label="Status" value={status} className="sm:w-52" onChange={(e) => setStatus(e.target.value)}>
          {FILTERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </Select>
        <Select aria-label="Current stage" value={stage} className="sm:w-48" onChange={(e) => setStage(e.target.value)}>
          <option value="">Any stage</option>
          {options?.stages.map((s) => <option key={s.name} value={s.name}>At: {s.name}</option>)}
        </Select>
        <Select aria-label="Person" value={person} className="sm:w-48" onChange={(e) => setPerson(e.target.value)}>
          <option value="">Anyone</option>
          {options?.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>
        {data && <span className="text-sm text-muted">{data.length} {data.length === 1 ? "project" : "projects"}
          {overdue > 0 && <span className="font-semibold text-danger"> · ⚠ {overdue} overdue</span>}</span>}
      </div>
      {error && <ErrorNote message={error} />}
      {loading && !data ? <Spinner /> : data && (data.length === 0 ? (
        <EmptyState title="No projects here" body="Create a project, upload your project list, or change the filters." />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-line bg-white">
          <table className="w-full min-w-[60rem] text-left text-sm">
            <thead className="border-b border-line bg-fixture-soft text-navy">
              <tr>
                <th className="px-3 py-2.5 font-semibold">Customer / project</th>
                <th className="px-3 py-2.5 font-semibold">PO</th>
                <th className="px-3 py-2.5 font-semibold">Stage now</th>
                <th className="px-3 py-2.5 font-semibold">Stages</th>
                <th className="px-3 py-2.5 font-semibold">Who</th>
                <th className="px-3 py-2.5 font-semibold">Due</th>
                <th className="px-3 py-2.5 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.map((p) => (
                <tr key={p.id} className="align-top hover:bg-paper">
                  <td className="px-3 py-2.5">
                    <span className="block text-xs font-semibold uppercase tracking-wide text-muted">{p.customers?.company_name ?? "No customer"}</span>
                    <Link to={`/projects/${p.id}`} className="font-semibold text-navy hover:underline">{p.title}</Link>
                    {p.items.length > 1 && <span className="block text-xs text-muted">{p.items.length} products</span>}
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">{p.customer_po_no || "–"}
                    {p.po_date && <span className="block text-xs text-muted">{formatDate(p.po_date)}</span>}</td>
                  <td className="px-3 py-2.5">
                    {p.current_stage ? <>
                      <span className={`inline-block rounded border px-2 py-0.5 text-xs font-semibold ${STAGE_STYLES[p.current_stage.status]}`}>
                        {p.current_stage.name}</span>
                      <span className="block text-xs text-muted">{p.current_stage.people.join(", ") || "Nobody assigned"}</span>
                    </> : <span className="text-muted">–</span>}
                  </td>
                  <td className="px-3 py-2.5"><StageStrip p={p} /></td>
                  <td className="px-3 py-2.5 text-xs">{p.people.join(", ") || <span className="text-muted">–</span>}</td>
                  <td className="px-3 py-2.5 whitespace-nowrap">{p.due_on ? formatDate(p.due_on) : "–"}
                    <span className={`block text-xs ${p.overdue ? "font-semibold text-danger" : "text-muted"}`}>{p.overdue && "⚠ "}{dueText(p)}</span></td>
                  <td className="px-3 py-2.5"><ProjectStatusBadge status={p.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </>
  );
}

/** One small block per stage, coloured by its state, with the count written beside it. */
export function StageStrip({ p }: { p: Project }) {
  return (
    <span className="block min-w-36">
      <span className="flex gap-0.5" aria-hidden="true">
        {p.stages.map((s) => (
          <span key={s.id} title={`${s.name}: ${s.status.replace("_", " ")}`} className={`h-2.5 flex-1 rounded-sm
            ${s.status === "done" ? "bg-sent" : s.status === "in_progress" ? "bg-navy" : s.status === "skipped" ? "bg-paper" : "bg-line"}`} />
        ))}
      </span>
      <span className="mt-1 block text-xs text-muted">{p.stages_done} of {p.stages_total} done</span>
    </span>
  );
}

function WorkChip({ w }: { w: Work }) {
  return (
    <Link to={`/projects/${w.project_id}`} title={`${w.customer}: ${w.project} · ${w.stage}${w.from ? ` (${dmy(w.from)}${w.to ? ` – ${dmy(w.to)}` : ""})` : ""}`}
      className={`block truncate rounded border px-1.5 py-0.5 text-[11px] font-medium hover:underline ${STAGE_STYLES[w.stage_status]}`}>
      <span className="font-semibold">{w.stage}</span> · {w.project}
    </Link>
  );
}

/** People down the side, the days of a week across: each cell shows the stages that person is on that day. */
function Week() {
  const today = todayIso();
  const [start, setStart] = useState(weekStart(today));
  const week = useMemo(() => days(start, 7), [start]);
  const { data, error, loading } = useLoad(
    () => api<Resources>(`/api/v1/projects/resources?start=${week[0]}&end=${week[6]}`), [start]);
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Button variant="secondary" onClick={() => setStart(addDays(start, -7))} aria-label="Previous week">‹</Button>
        <h2 className="min-w-56 text-center font-bold text-navy">{shortDate(week[0])} – {shortDate(week[6])} {toDate(week[6]).getFullYear()}</h2>
        <Button variant="secondary" onClick={() => setStart(addDays(start, 7))} aria-label="Next week">›</Button>
        <Button variant="secondary" onClick={() => setStart(weekStart(today))}>This week</Button>
        {data && <span className="ml-auto text-sm text-muted">
          {data.people.filter((p) => p.work.length).length} of {data.people.length} people on project work this week</span>}
      </div>
      {error && <ErrorNote message={error} />}
      {loading && !data ? <Spinner /> : data && (data.people.length === 0 ? (
        <EmptyState title="No people yet" body="Add people under People, then put them on project stages." />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-line bg-white">
          <table className="w-full min-w-[64rem] table-fixed text-left text-sm">
            <thead className="border-b border-line bg-fixture-soft text-navy">
              <tr>
                <th className="w-40 px-3 py-2 font-semibold">Person</th>
                {week.map((d) => (
                  <th key={d} className={`px-2 py-2 text-xs font-semibold ${d === today ? "bg-navy text-white" : ""}`}>
                    {WEEKDAY[toDate(d).getDay()]} {toDate(d).getDate()}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.people.map((p) => (
                <tr key={p.person_id} className="align-top">
                  <td className="px-3 py-2"><span className="font-semibold">{p.name}</span>
                    <span className="block text-xs text-muted">{p.team || " "}</span></td>
                  {week.map((d) => {
                    const work = p.work.filter((w) => onDay(w, d, today));
                    return (
                      <td key={d} className={`space-y-0.5 px-1 py-1.5 ${toDate(d).getDay() === 0 ? "bg-paper" : ""}`}>
                        {work.map((w) => <WorkChip key={w.assignment_id} w={w} />)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </>
  );
}

/** One day: what each person is working on, and who isn't on any project stage. */
function Day() {
  const today = todayIso();
  const [day, setDay] = useState(today);
  const { data, error, loading } = useLoad(() => api<Resources>(`/api/v1/projects/resources?start=${day}&end=${day}`), [day]);
  const rows = (data?.people ?? []).map((p) => ({ ...p, work: p.work.filter((w) => onDay(w, day, today)) }));
  const busy = rows.filter((p) => p.work.length);
  const free = rows.filter((p) => !p.work.length);
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Button variant="secondary" onClick={() => setDay(addDays(day, -1))} aria-label="Previous day">‹</Button>
        <div className="w-44"><Input type="date" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} aria-label="Day" /></div>
        <Button variant="secondary" onClick={() => setDay(addDays(day, 1))} aria-label="Next day">›</Button>
        <Button variant="secondary" onClick={() => setDay(today)}>Today</Button>
        <span className="ml-auto text-sm text-muted">{WEEKDAY[toDate(day).getDay()]}day, {dmy(day)}</span>
      </div>
      {error && <ErrorNote message={error} />}
      {loading && !data ? <Spinner /> : data && (
        <div className="grid gap-4 lg:grid-cols-3">
          <section className="rounded-lg border border-line bg-white lg:col-span-2">
            <h2 className="border-b border-line px-4 py-2.5 font-semibold text-navy">Working on projects ({busy.length})</h2>
            {busy.length === 0 ? <p className="px-4 py-6 text-sm text-muted">No one is on a project stage this day.</p> : (
              <ul className="divide-y divide-line">
                {busy.map((p) => (
                  <li key={p.person_id} className="flex flex-wrap gap-3 px-4 py-2.5">
                    <span className="w-36 shrink-0"><span className="font-semibold">{p.name}</span>
                      <span className="block text-xs text-muted">{p.team}</span></span>
                    <span className="min-w-0 flex-1 space-y-1">
                      {p.work.map((w) => (
                        <Link key={w.assignment_id} to={`/projects/${w.project_id}`} className="block rounded-md border border-line px-2.5 py-1.5 hover:border-navy">
                          <span className={`mr-2 inline-block rounded border px-1.5 text-xs font-semibold ${STAGE_STYLES[w.stage_status]}`}>{w.stage}</span>
                          <span className="font-medium">{w.project}</span>
                          <span className="block text-xs text-muted">{w.customer}{w.to ? ` · till ${shortDate(w.to)}` : ""}</span>
                        </Link>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="rounded-lg border border-line bg-white">
            <h2 className="border-b border-line px-4 py-2.5 font-semibold text-navy">Not on a project stage ({free.length})</h2>
            <ul className="divide-y divide-line">
              {free.map((p) => <li key={p.person_id} className="px-4 py-2 text-sm"><span className="font-medium">{p.name}</span>
                {p.team && <span className="text-muted"> · {p.team}</span>}</li>)}
            </ul>
          </section>
        </div>
      )}
    </>
  );
}

function StagesDialog({ stages, onClose, onSaved }: { stages: string; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [text, setText] = useState(stages);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save() {
    setBusy(true);
    setError("");
    try {
      await put("/api/v1/settings/project_stages", { value: textToTemplate(text) });
      toast("Stages saved: new projects start with them");
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open onClose={onClose} title="Project stages">
      <p className="mb-2 text-sm text-muted">One stage per line, in order. Put its steps after a colon, separated by commas,
        e.g. <i>Design: Concept, 2D drawing, 3D drawing</i>. New projects start with these; existing projects keep theirs.</p>
      <Textarea rows={12} value={text} onChange={(e) => setText(e.target.value)} aria-label="Stages" spellCheck={false} />
      <p className="mt-2 text-xs text-muted">The project list template follows these stages.{" "}
        <button type="button" className="font-medium text-navy hover:underline"
          onClick={() => downloadFile("/api/v1/projects/template.xlsx").catch((e) => toast(e.message, "error"))}>Download the template</button></p>
      {error && <ErrorNote message={error} />}
      <div className="mt-3 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button busy={busy} onClick={save}>Save stages</Button>
      </div>
    </Modal>
  );
}
