import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Button, EmptyState, ErrorNote, Field, Input, Modal, PageHeader, Select, Spinner, Textarea, useToast } from "../../components/ui";
import { api, del, post, put } from "../../lib/api";
import { useLoad } from "../../lib/useLoad";
import { addDays, dmy, toDate } from "../people/peopleLogic";
import { days, shortDate, weekStart } from "../projects/projLogic";
import {
  dayTotal, fitsDay, hoursOn, hoursText, onDate, QUICK_HOURS, type Entries, type Task, type TasksMe,
} from "./taskLogic";

type Tab = "day" | "week" | "entries";
const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
interface Draft { task?: Task; person_id: string; start_on: string; kind?: "daily" | "weekly" }

export default function Tasks() {
  const { data: me, error } = useLoad(() => api<TasksMe>("/api/v1/tasks/me"), []);
  const [params, setParams] = useSearchParams();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [version, setVersion] = useState(0);
  if (error) return <ErrorNote message={error} />;
  if (!me) return <Spinner />;
  const tab = (params.get("view") as Tab) || (me.person || !me.is_manager ? "day" : "week");
  const tabs: [Tab, string][] = [["day", "My day"], ...(me.is_manager ? [["week", "Team week"], ["entries", "Who's filled in"]] as [Tab, string][] : [])];
  const changed = () => setVersion((v) => v + 1);

  return (
    <>
      <PageHeader title="Daily Tasks" actions={<>
        {me.is_manager && <Button variant="secondary" onClick={() => setDraft({ person_id: "", start_on: me.today })}>Assign a task</Button>}
        {me.person && <Button onClick={() => setDraft({ person_id: me.person!.id, start_on: me.today })}>Add my task</Button>}
      </>}>
        <p className="text-muted">{me.is_manager ? "Give tasks for a day or a week; people tick them off and log their hours."
          : "Tick off your tasks and log the hours you spend on each, every day."}</p>
      </PageHeader>
      {tabs.length > 1 && (
        <div role="tablist" className="mb-4 flex flex-wrap gap-1 border-b border-line">
          {tabs.map(([k, label]) => (
            <button key={k} role="tab" aria-selected={tab === k} type="button" onClick={() => setParams(k === "day" ? {} : { view: k })}
              className={`-mb-px border-b-2 px-4 py-2 text-sm font-semibold ${tab === k ? "border-navy text-navy" : "border-transparent text-muted hover:text-navy"}`}>
              {label}
            </button>
          ))}
        </div>
      )}
      {tab === "day" && <MyDay me={me} version={version} onEdit={setDraft} />}
      {tab === "week" && me.is_manager && <TeamWeek me={me} version={version} onAssign={setDraft} />}
      {tab === "entries" && me.is_manager && <Filled today={me.today} version={version} />}
      {draft && <TaskDialog me={me} draft={draft} onClose={() => setDraft(null)} onSaved={() => { setDraft(null); changed(); }} />}
    </>
  );
}

function DayNav({ day, setDay, today }: { day: string; setDay: (d: string) => void; today: string }) {
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <Button variant="secondary" onClick={() => setDay(addDays(day, -1))} aria-label="Previous day">‹</Button>
      <div className="w-44"><Input type="date" value={day} max={undefined} onChange={(e) => e.target.value && setDay(e.target.value)} aria-label="Day" /></div>
      <Button variant="secondary" onClick={() => setDay(addDays(day, 1))} aria-label="Next day">›</Button>
      {day !== today && <Button variant="secondary" onClick={() => setDay(today)}>Today</Button>}
      <span className="text-sm text-muted">{WEEKDAY[toDate(day).getDay()]}day, {dmy(day)}</span>
    </div>
  );
}

/** My tasks for a day: tick them off and log hours with one tap. */
function MyDay({ me, version, onEdit }: { me: TasksMe; version: number; onEdit: (d: Draft) => void }) {
  const toast = useToast();
  const [day, setDay] = useState(me.today);
  const [local, setLocal] = useState(0);
  const pid = me.person?.id ?? "";
  const { data, error, loading } = useLoad(
    () => (pid ? api<Task[]>(`/api/v1/tasks?start=${day}&end=${day}&person_id=${pid}`) : Promise.resolve([] as Task[])),
    [day, version, local, pid]);
  const [custom, setCustom] = useState<Record<string, string>>({});
  if (!me.person) {
    return <EmptyState title="Your login isn't linked to a name in People"
      body={me.is_manager ? "Use Team week to assign tasks, or link your login under People → More to keep your own day." : "Ask an admin to link your login under People, then your tasks show here."} />;
  }
  const tasks = (data ?? []).filter((t) => onDate(t, day));
  const total = dayTotal(tasks, day);
  const future = day > me.today;

  async function setHours(t: Task, hours: number) {
    if (!fitsDay(tasks, t.id, day, hours)) { toast("That's more than 24 hours in the day.", "error"); return; }
    try {
      await put(`/api/v1/tasks/${t.id}/logs`, { on_date: day, hours });
      setLocal((n) => n + 1);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }
  async function toggle(t: Task) {
    try {
      await post(`/api/v1/tasks/${t.id}/done`, { done: t.status !== "done" });
      setLocal((n) => n + 1);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }

  return (
    <>
      <DayNav day={day} setDay={setDay} today={me.today} />
      <div className="mb-4 flex flex-wrap gap-3">
        <div className="rounded-lg border border-line bg-white px-4 py-3">
          <p className="text-sm text-muted">Hours logged</p>
          <p className="text-3xl font-bold text-navy">{hoursText(total)}</p>
        </div>
        <div className="rounded-lg border border-line bg-white px-4 py-3">
          <p className="text-sm text-muted">Tasks done</p>
          <p className="text-3xl font-bold text-navy">{tasks.filter((t) => t.status === "done").length}<span className="text-base font-medium text-muted"> of {tasks.length}</span></p>
        </div>
        {!future && total === 0 && tasks.length > 0 && (
          <p className="self-center rounded-md bg-draft-soft px-3 py-2 text-sm font-medium text-draft">⚠ No hours logged for this day yet.</p>
        )}
      </div>
      {error && <ErrorNote message={error} />}
      {loading && !data ? <Spinner /> : tasks.length === 0 ? (
        <EmptyState title="No tasks for this day" body="Add your own task, or ask your manager to assign one." />
      ) : (
        <ul className="space-y-2">
          {tasks.map((t) => {
            const h = hoursOn(t, day);
            const own = t.self_assigned;
            return (
              <li key={t.id} className={`rounded-lg border bg-white px-4 py-3 ${t.status === "done" ? "border-sent/40" : "border-line"}`}>
                <div className="flex flex-wrap items-start gap-3">
                  <input type="checkbox" checked={t.status === "done"} onChange={() => toggle(t)} className="mt-1 size-5 accent-navy"
                    aria-label={`${t.title} done`} />
                  <div className="min-w-0 flex-1">
                    <p className={`font-semibold ${t.status === "done" ? "text-muted line-through" : ""}`}>{t.title}</p>
                    <p className="text-xs text-muted">
                      {t.kind === "weekly" ? `This week's task: ${shortDate(t.start_on)} – ${shortDate(t.end_on)}` : "Today's task"}
                      {t.project_title && <> · <Link to={`/projects/${t.project_id}`} className="text-navy hover:underline">{t.project_title}</Link></>}
                      {t.planned_hours ? ` · planned ${hoursText(t.planned_hours)}` : ""}
                      {t.assigned_by_name && !t.self_assigned && ` · from ${t.assigned_by_name}`}
                      {t.kind === "weekly" && t.hours > 0 && ` · ${hoursText(t.hours)} so far`}
                    </p>
                    {t.details && <p className="mt-1 whitespace-pre-line text-sm">{t.details}</p>}
                  </div>
                  {(me.is_manager || own) && (
                    <button type="button" className="text-sm font-medium text-navy hover:underline"
                      onClick={() => onEdit({ task: t, person_id: t.person_id, start_on: t.start_on })}>Edit</button>
                  )}
                </div>
                {!future && (
                  <div className="mt-2 flex flex-wrap items-center gap-2 pl-8">
                    <span className="text-sm text-muted">Hours today:</span>
                    {QUICK_HOURS.map((q) => (
                      <button key={q} type="button" onClick={() => setHours(t, h === q ? 0 : q)} aria-pressed={h === q}
                        className={`min-w-11 rounded-md border px-2.5 py-1 text-sm font-semibold ${h === q ? "border-navy bg-navy text-white" : "border-line hover:border-navy"}`}>
                        {q}h</button>
                    ))}
                    <span className="flex items-center gap-1">
                      <span className="w-20"><Input inputMode="decimal" placeholder="Other" aria-label="Other hours" value={custom[t.id] ?? ""}
                        onChange={(e) => setCustom({ ...custom, [t.id]: e.target.value })} /></span>
                      <Button variant="secondary" disabled={!custom[t.id]} onClick={() => {
                        const v = Number(custom[t.id]);
                        if (!(v >= 0 && v <= 24)) { toast("Enter hours between 0 and 24", "error"); return; }
                        setHours(t, v); setCustom({ ...custom, [t.id]: "" });
                      }}>Set</Button>
                    </span>
                    <span className="ml-auto text-sm font-semibold">{h ? hoursText(h) : <span className="text-muted">Not logged</span>}</span>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {tasks.length > 0 && <p className="mt-3 text-right text-sm">Day total: <b>{hoursText(total)}</b></p>}
    </>
  );
}

/** People down the side, the week across: each day's tasks (ticked when done) and hours logged. */
function TeamWeek({ me, version, onAssign }: { me: TasksMe; version: number; onAssign: (d: Draft) => void }) {
  const [start, setStart] = useState(weekStart(me.today));
  const week = useMemo(() => days(start, 7), [start]);
  const { data, error, loading } = useLoad(() => api<Task[]>(`/api/v1/tasks?start=${week[0]}&end=${week[6]}`), [start, version]);
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Button variant="secondary" onClick={() => setStart(addDays(start, -7))} aria-label="Previous week">‹</Button>
        <h2 className="min-w-56 text-center font-bold text-navy">{shortDate(week[0])} – {shortDate(week[6])} {toDate(week[6]).getFullYear()}</h2>
        <Button variant="secondary" onClick={() => setStart(addDays(start, 7))} aria-label="Next week">›</Button>
        <Button variant="secondary" onClick={() => setStart(weekStart(me.today))}>This week</Button>
        <span className="ml-auto text-sm text-muted">Click + in a day to give that person a task.</span>
      </div>
      {error && <ErrorNote message={error} />}
      {loading && !data ? <Spinner /> : (
        <div className="overflow-x-auto rounded-lg border border-line bg-white">
          <table className="w-full min-w-[64rem] table-fixed text-left text-sm">
            <thead className="border-b border-line bg-fixture-soft text-navy">
              <tr>
                <th className="w-40 px-3 py-2 font-semibold">Person</th>
                {week.map((d) => <th key={d} className={`px-2 py-2 text-xs font-semibold ${d === me.today ? "bg-navy text-white" : ""}`}>
                  {WEEKDAY[toDate(d).getDay()]} {toDate(d).getDate()}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {me.people.map((p) => {
                const mine = (data ?? []).filter((t) => t.person_id === p.id);
                return (
                  <tr key={p.id} className="align-top">
                    <td className="px-3 py-2"><span className="font-semibold">{p.name}</span><span className="block text-xs text-muted">{p.team}</span></td>
                    {week.map((d) => {
                      const today = mine.filter((t) => onDate(t, d));
                      const h = dayTotal(today, d);
                      return (
                        <td key={d} className={`group px-1 py-1.5 ${toDate(d).getDay() === 0 ? "bg-paper" : ""}`}>
                          <div className="space-y-0.5">
                            {today.map((t) => (
                              <p key={t.id} title={`${t.title}${t.project_title ? ` · ${t.project_title}` : ""}${t.kind === "weekly" ? " (weekly)" : ""}`}
                                className={`truncate rounded border px-1.5 py-0.5 text-[11px] font-medium ${t.status === "done"
                                  ? "border-sent/40 bg-sent-soft text-sent" : t.kind === "weekly" ? "border-dashed border-navy/40 bg-white" : "border-line bg-white"}`}>
                                {t.status === "done" ? "✓ " : ""}{t.title}</p>
                            ))}
                          </div>
                          <div className="mt-0.5 flex items-center justify-between">
                            <span className="text-[11px] font-semibold text-muted">{h ? hoursText(h) : d <= me.today && today.length ? <span className="text-danger">0 h</span> : ""}</span>
                            <button type="button" aria-label={`Give ${p.name} a task on ${dmy(d)}`}
                              className="rounded px-1.5 text-sm font-bold text-navy opacity-40 hover:bg-fixture-soft hover:opacity-100 group-hover:opacity-100"
                              onClick={() => onAssign({ person_id: p.id, start_on: d })}>+</button>
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

/** For one day: who has logged hours and who hasn't (people on approved leave set apart). */
function Filled({ today, version }: { today: string; version: number }) {
  const [day, setDay] = useState(today);
  const { data, error, loading } = useLoad(() => api<Entries>(`/api/v1/tasks/entries?on=${day}`), [day, version]);
  return (
    <>
      <DayNav day={day} setDay={setDay} today={today} />
      {error && <ErrorNote message={error} />}
      {loading && !data ? <Spinner /> : data && (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-5">
            <Tile label="Filled in" value={data.entered} />
            <Tile label="Not filled in" value={data.not_entered} alert={data.not_entered > 0} />
            <Tile label="On leave" value={data.on_leave} />
            <Tile label="Tasks done" value={`${data.done} of ${data.tasks}`} />
            <Tile label="Hours logged" value={hoursText(data.hours)} />
          </div>
          <div className="overflow-x-auto rounded-lg border border-line bg-white">
            <table className="w-full min-w-[36rem] text-left text-sm">
              <thead className="border-b border-line bg-fixture-soft text-navy">
                <tr><th className="px-3 py-2 font-semibold">Person</th><th className="px-3 py-2 font-semibold">Filled in?</th>
                  <th className="px-3 py-2 text-right font-semibold">Tasks done</th><th className="px-3 py-2 text-right font-semibold">Hours</th></tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.people.map((p) => (
                  <tr key={p.person_id}>
                    <td className="px-3 py-2"><span className="font-medium">{p.name}</span>{p.team && <span className="text-muted"> · {p.team}</span>}
                      {!p.has_login && <span className="block text-xs text-muted">No login linked</span>}</td>
                    <td className="px-3 py-2">{p.entered ? <span className="font-semibold text-sent">✓ Yes</span>
                      : p.on_leave ? <span className="text-muted">On leave</span> : <span className="font-semibold text-danger">⚠ Not yet</span>}</td>
                    <td className="px-3 py-2 text-right">{p.tasks ? `${p.done} of ${p.tasks}` : "–"}</td>
                    <td className="px-3 py-2 text-right font-semibold">{p.hours ? hoursText(p.hours) : "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}

function Tile({ label, value, alert }: { label: string; value: string | number; alert?: boolean }) {
  return (
    <div className="rounded-lg border border-line bg-white px-4 py-3">
      <p className="text-sm text-muted">{label}</p>
      <p className={`text-2xl font-bold ${alert ? "text-danger" : "text-navy"}`}>{alert && "⚠ "}{value}</p>
    </div>
  );
}

function TaskDialog({ me, draft, onClose, onSaved }: { me: TasksMe; draft: Draft; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const t = draft.task;
  const [personId, setPersonId] = useState(draft.person_id);
  const [title, setTitle] = useState(t?.title ?? "");
  const [details, setDetails] = useState(t?.details ?? "");
  const [projectId, setProjectId] = useState(t?.project_id ?? "");
  const [kind, setKind] = useState<"daily" | "weekly">(t?.kind ?? draft.kind ?? "daily");
  const [start, setStart] = useState(t?.start_on ?? draft.start_on);
  const [end, setEnd] = useState(t?.end_on ?? addDays(weekStart(draft.start_on), 5));
  const [planned, setPlanned] = useState(t?.planned_hours ? String(t.planned_hours) : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pickPerson = me.is_manager;

  async function save() {
    setBusy(true);
    setError("");
    try {
      const body = { person_id: personId || null, title, details, project_id: projectId || null, kind, start_on: start,
        end_on: kind === "weekly" ? end : start, planned_hours: planned ? Number(planned) : null };
      if (t) await put(`/api/v1/tasks/${t.id}`, body); else await post("/api/v1/tasks", body);
      toast(t ? "Task saved" : "Task added");
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (!t || !window.confirm(`Delete the task "${t.title}"?`)) return;
    try {
      await del(`/api/v1/tasks/${t.id}`);
      toast("Task deleted");
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <Modal open onClose={onClose} title={t ? "Edit task" : pickPerson && personId !== me.person?.id ? "Assign a task" : "Add my task"}>
      <div className="space-y-3">
        {pickPerson && (
          <Field label="For">
            {(fid) => <Select id={fid} value={personId} onChange={(e) => setPersonId(e.target.value)}>
              <option value="">Pick a person…</option>
              {me.people.map((p) => <option key={p.id} value={p.id}>{p.name}{p.team ? ` (${p.team})` : ""}</option>)}
            </Select>}
          </Field>
        )}
        <Field label="Task">{(fid) => <Input id={fid} value={title} autoFocus placeholder="e.g. Finish 2D drawing of base plate" onChange={(e) => setTitle(e.target.value)} />}</Field>
        <Field label="Details (optional)">{(fid) => <Textarea id={fid} rows={2} value={details} onChange={(e) => setDetails(e.target.value)} />}</Field>
        <Field label="Project (optional)">
          {(fid) => <Select id={fid} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            <option value="">Not for a project</option>
            {me.projects.map((p) => <option key={p.id} value={p.id}>{p.title}{p.customer ? ` · ${p.customer}` : ""}</option>)}
          </Select>}
        </Field>
        <div className="flex gap-2" role="group" aria-label="Daily or weekly">
          {(["daily", "weekly"] as const).map((k) => (
            <button key={k} type="button" aria-pressed={kind === k} onClick={() => {
              setKind(k);
              if (k === "weekly") { const ws = weekStart(start); setStart(ws < me.today ? me.today : ws); setEnd(addDays(ws, 5)); }
            }} className={`flex-1 rounded-md border px-3 py-2 text-sm font-semibold ${kind === k ? "border-navy bg-navy text-white" : "border-line"}`}>
              {k === "daily" ? "For one day" : "For the week"}</button>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={kind === "daily" ? "Day" : "From"}>{(fid) => <Input id={fid} type="date" value={start} onChange={(e) => setStart(e.target.value)} />}</Field>
          {kind === "weekly" && <Field label="To">{(fid) => <Input id={fid} type="date" value={end} min={start} onChange={(e) => setEnd(e.target.value)} />}</Field>}
          <Field label="Planned hours">{(fid) => <Input id={fid} inputMode="decimal" value={planned} placeholder="Optional" onChange={(e) => setPlanned(e.target.value)} />}</Field>
        </div>
        {error && <ErrorNote message={error} />}
        <div className="flex justify-between gap-2">
          {t ? <Button variant="secondary" onClick={remove}>Delete</Button> : <span />}
          <span className="flex gap-2">
            <Button variant="secondary" onClick={onClose}>Cancel</Button>
            <Button busy={busy} disabled={!title.trim() || !start || (pickPerson && !personId)} onClick={save}>{t ? "Save" : "Add task"}</Button>
          </span>
        </div>
      </div>
    </Modal>
  );
}
