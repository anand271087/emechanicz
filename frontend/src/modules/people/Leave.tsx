import { useMemo, useState, type ReactNode } from "react";
import { Button, EmptyState, ErrorNote, Field, Input, Modal, PageHeader, Panel, Select, Spinner, Textarea, useToast } from "../../components/ui";
import { api, post, put } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useLoad } from "../../lib/useLoad";
import Holidays from "./Holidays";
import {
  countDays, HOLIDAY_STYLE, type Holiday, dmy, earliestStart, LEAVE_LABELS, LEAVE_STYLES, LEAVE_TYPES, monthGrid, pyWeekday, STATUS_LABELS, STATUS_STYLES,
  toDate, type Balance, type LeaveMe, type LeaveRequest, type LeaveSettings, type LeaveType,
} from "./peopleLogic";

type Tab = "calendar" | "mine" | "holidays" | "approvals" | "settings";
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export default function Leave() {
  const { isAdmin } = useAuth();
  const { data: me, error, reload: reloadMe } = useLoad(() => api<LeaveMe>("/api/v1/leave/me"), []);
  const [tab, setTab] = useState<Tab>("calendar");
  const [apply, setApply] = useState<{ from: string; to: string } | null>(null);
  const [version, setVersion] = useState(0);
  const { data: pendingAll } = useLoad(
    () => (isAdmin ? api<LeaveRequest[]>("/api/v1/leave/requests?status=pending") : Promise.resolve([] as LeaveRequest[])), [isAdmin, version]);
  const changed = () => { setVersion((v) => v + 1); reloadMe(); };

  if (error) return <ErrorNote message={error} />;
  if (!me) return <Spinner />;
  const canApply = !!me.person || isAdmin;

  const tabs: [Tab, string][] = [["calendar", "Team calendar"], ["mine", "My leave"], ["holidays", "Company holidays"],
    ...(isAdmin ? [["approvals", `Approvals${pendingAll?.length ? ` (${pendingAll.length})` : ""}`], ["settings", "Leave rules"]] as [Tab, string][] : [])];

  return (
    <>
      <PageHeader title="Leave" actions={canApply && <Button onClick={() => setApply({ from: "", to: "" })}>Apply for leave</Button>}>
        <p className="text-muted">Pick the days on the calendar, or use Apply for leave. Casual and other leave need
          {" "}{me.settings.notice_days} days' notice; sick and family emergency leave don't.</p>
      </PageHeader>

      {!me.person && (
        <p className="mb-4 rounded-md border border-draft/30 bg-draft-soft px-3 py-2 text-sm text-draft">
          {isAdmin ? "You're not linked to a name in People, so you can apply only for others. Link your login under People → More."
            : "Your login isn't linked to a name in the People list yet, so you can't apply. Ask an admin to link it."}
        </p>
      )}
      {me.person && <Balances balances={me.balances} fy={me.fy} />}

      <div role="tablist" className="mb-4 flex flex-wrap gap-1 border-b border-line">
        {tabs.map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} type="button" onClick={() => setTab(k)}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-semibold ${tab === k ? "border-navy text-navy" : "border-transparent text-muted hover:text-navy"}`}>
            {label}
          </button>
        ))}
      </div>

      {tab === "calendar" && <TeamCalendar me={me} version={version} onPick={canApply ? (from, to) => setApply({ from, to }) : undefined} />}
      {tab === "mine" && <MyLeave version={version} onChanged={changed} />}
      {tab === "holidays" && <Holidays today={me.today} onChanged={changed} />}
      {tab === "approvals" && isAdmin && <Approvals version={version} onChanged={changed} />}
      {tab === "settings" && isAdmin && <Rules settings={me.settings} onSaved={changed} />}

      {apply && <ApplyDialog me={me} isAdmin={isAdmin} initial={apply} onClose={() => setApply(null)}
        onSaved={() => { setApply(null); changed(); }} />}
    </>
  );
}

function Balances({ balances, fy }: { balances: Balance[]; fy: string }) {
  return (
    <div className="mb-5">
      <p className="mb-2 text-sm font-medium text-muted">My leave this financial year ({fy})</p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {balances.map((b) => (
          <div key={b.leave_type} className="rounded-lg border border-line bg-white px-4 py-3">
            <p className="flex items-center gap-2 text-sm font-semibold"><span className={`size-2.5 rounded-full ${LEAVE_STYLES[b.leave_type]}`} />{LEAVE_LABELS[b.leave_type]}</p>
            <p className="mt-1 text-2xl font-bold text-navy">{b.left === null ? "No limit" : <>{b.left}<span className="text-sm font-medium text-muted"> of {b.allowance} left</span></>}</p>
            <p className="text-xs text-muted">{b.taken} taken{b.pending ? ` · ${b.pending} waiting for approval` : ""}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Month view of everyone's leave. Click a first and a last day to apply for those dates. */
function TeamCalendar({ me, version, onPick }: { me: LeaveMe; version: number; onPick?: (from: string, to: string) => void }) {
  const t = toDate(me.today);
  const [ym, setYm] = useState({ y: t.getFullYear(), m: t.getMonth() });
  const [start, setStart] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const weeks = useMemo(() => monthGrid(ym.y, ym.m), [ym]);
  const first = weeks[0][0];
  const last = weeks.at(-1)![6];
  const { data, error } = useLoad(() => api<LeaveRequest[]>(`/api/v1/leave/calendar?start=${first}&end=${last}`), [first, last, version]);
  const { data: hols } = useLoad(() => api<Holiday[]>(`/api/v1/leave/holidays?start=${first}&end=${last}`), [first, last, version]);
  const move = (n: number) => setYm(({ y, m }) => ({ y: m + n < 0 ? y - 1 : m + n > 11 ? y + 1 : y, m: (m + n + 12) % 12 }));
  const off = me.settings.weekly_off;
  const lo = start && hover ? (hover < start ? hover : start) : start;
  const hi = start && hover ? (hover < start ? start : hover) : start;

  const click = (day: string) => {
    if (!onPick) return;
    if (!start) { setStart(day); return; }
    const [a, b] = day < start ? [day, start] : [start, day];
    setStart(null);
    setHover(null);
    onPick(a, b);
  };

  return (
    <Panel>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Button variant="secondary" onClick={() => move(-1)} aria-label="Previous month">‹</Button>
        <h2 className="min-w-44 text-center text-lg font-bold text-navy">{MONTHS[ym.m]} {ym.y}</h2>
        <Button variant="secondary" onClick={() => move(1)} aria-label="Next month">›</Button>
        <Button variant="secondary" onClick={() => setYm({ y: t.getFullYear(), m: t.getMonth() })}>Today</Button>
        <span className="ml-auto text-sm text-muted">
          {start ? <>From <b>{dmy(start)}</b>: now click the last day. <button type="button" className="font-medium text-navy hover:underline"
            onClick={() => { setStart(null); setHover(null); }}>Cancel</button></>
            : onPick ? "Click the first day, then the last day, to apply." : ""}
        </span>
      </div>
      <div className="mb-2 flex flex-wrap gap-3 text-xs">
        {LEAVE_TYPES.map((k) => <span key={k} className={`rounded px-2 py-0.5 font-medium ${LEAVE_STYLES[k]}`}>{LEAVE_LABELS[k]}</span>)}
        <span className={`rounded px-2 py-0.5 font-medium ${HOLIDAY_STYLE}`}>★ Company holiday</span>
        <span className="rounded border border-dashed border-muted px-2 py-0.5 text-muted">Dashed = waiting for approval</span>
      </div>
      {error && <ErrorNote message={error} />}
      <div className="overflow-x-auto">
        <div className="grid min-w-[44rem] grid-cols-7 overflow-hidden rounded-md border border-line">
          {WEEKDAYS.map((d, i) => (
            <div key={d} className={`border-b border-line bg-fixture-soft px-2 py-1.5 text-xs font-semibold text-navy ${off.includes(i) ? "opacity-60" : ""}`}>{d}</div>
          ))}
          {weeks.flat().map((day) => {
            const inMonth = toDate(day).getMonth() === ym.m;
            const holiday = hols?.find((h) => h.on_date === day);
            const isOff = off.includes(pyWeekday(day)) || !!holiday;
            const selected = lo && hi && day >= lo && day <= hi;
            const items = (data ?? []).filter((r) => r.from_date <= day && r.to_date >= day && !(isOff && r.from_date !== day));
            return (
              <button key={day} type="button" onClick={() => click(day)} onMouseEnter={() => start && setHover(day)}
                aria-label={`${dmy(day)}${holiday ? `, holiday: ${holiday.name}` : ""}${items.length ? `: ${items.map((r) => r.person_name).join(", ")} on leave` : ""}`}
                className={`min-h-24 border-b border-r border-line p-1 text-left align-top transition
                  ${selected ? "bg-navy/15" : isOff ? "bg-paper" : "bg-white hover:bg-fixture-soft/60"} ${inMonth ? "" : "text-muted/60"}
                  ${onPick ? "cursor-pointer" : "cursor-default"}`}>
                <span className={`mb-1 inline-grid size-6 place-items-center rounded-full text-xs font-semibold
                  ${day === me.today ? "bg-navy text-white" : ""}`}>{toDate(day).getDate()}</span>
                <span className="block space-y-0.5">
                  {holiday && (
                    <span title={`Company holiday: ${holiday.name}`}
                      className={`block truncate rounded px-1.5 py-0.5 text-[11px] font-semibold ${HOLIDAY_STYLE} ${inMonth ? "" : "opacity-50"}`}>
                      ★ {holiday.name}
                    </span>
                  )}
                  {items.slice(0, 4).map((r) => (
                    <span key={r.id} title={`${r.person_name}: ${LEAVE_LABELS[r.leave_type]}, ${dmy(r.from_date)} to ${dmy(r.to_date)} (${STATUS_LABELS[r.status]})`}
                      className={`block truncate rounded px-1.5 py-0.5 text-[11px] font-medium ${LEAVE_STYLES[r.leave_type]}
                        ${r.status === "pending" ? "border border-dashed border-current bg-white/70" : ""} ${inMonth ? "" : "opacity-50"}`}>
                      {r.person_name}
                    </span>
                  ))}
                  {items.length > 4 && <span className="block px-1 text-[11px] text-muted">+{items.length - 4} more</span>}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </Panel>
  );
}

function ApplyDialog({ me, isAdmin, initial, onClose, onSaved }:
  { me: LeaveMe; isAdmin: boolean; initial: { from: string; to: string }; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const { data: people } = useLoad(
    () => (isAdmin ? api<{ id: string; name: string; team: string }[]>("/api/v1/leave/people") : Promise.resolve([])), [isAdmin]);
  const [personId, setPersonId] = useState(me.person?.id ?? "");
  const [type, setType] = useState<LeaveType>("casual");
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to || initial.from);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const forSelf = personId === me.person?.id;
  const earliest = earliestStart(type, me.today, me.settings, me.needs_notice);
  const tooSoon = !!earliest && !!from && from < earliest && !isAdmin;
  const holidayDates = useMemo(() => me.holidays.map((h) => h.on_date), [me.holidays]);
  const days = countDays(from, to, me.settings.weekly_off, holidayDates);
  const holidaysIn = me.holidays.filter((h) => from && to && h.on_date >= from && h.on_date <= to);
  const bal = forSelf ? me.balances.find((b) => b.leave_type === type) : undefined;
  const over = bal && bal.left !== null && days > bal.left;
  const problem = !personId ? "Pick who the leave is for." : !from || !to ? "Pick the from and to dates."
    : to < from ? "The 'to' date is before the 'from' date." : days === 0 ? "Those days are all weekly offs or company holidays."
    : tooSoon ? `${LEAVE_LABELS[type]} leave needs ${me.settings.notice_days} days' notice: the earliest start is ${dmy(earliest!)}.` : "";

  async function submit() {
    setBusy(true);
    setError("");
    try {
      await post("/api/v1/leave/requests", { leave_type: type, from_date: from, to_date: to, reason, person_id: isAdmin ? personId : null });
      toast(isAdmin && !forSelf ? "Leave entered and approved" : "Leave requested: an admin will approve it");
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title="Apply for leave">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (!problem) submit(); }}>
        {isAdmin && (
          <Field label="For">
            {(id) => (
              <Select id={id} value={personId} onChange={(e) => setPersonId(e.target.value)}>
                <option value="">Pick a person…</option>
                {(people ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}{p.id === me.person?.id ? " (me)" : ""}{p.team ? ` · ${p.team}` : ""}</option>)}
              </Select>
            )}
          </Field>
        )}
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium text-muted">Type of leave</legend>
          <div className="flex flex-wrap gap-2" role="radiogroup">
            {LEAVE_TYPES.map((k) => (
              <button key={k} type="button" role="radio" aria-checked={type === k} onClick={() => setType(k)}
                className={`rounded-full border px-4 py-1.5 text-sm font-semibold transition ${type === k ? "border-navy bg-navy text-white" : "border-line text-navy hover:border-navy"}`}>
                {LEAVE_LABELS[k]}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-xs text-muted">{earliest ? `Needs ${me.settings.notice_days} days' notice: start on ${dmy(earliest)} or later.` : "No notice needed; can also be entered after the day."}</p>
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="From">{(id) => <Input id={id} type="date" value={from} min={isAdmin ? undefined : earliest ?? undefined}
            onChange={(e) => { setFrom(e.target.value); if (!to || to < e.target.value) setTo(e.target.value); }} />}</Field>
          <Field label="To">{(id) => <Input id={id} type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />}</Field>
        </div>
        {days > 0 && (
          <p className="text-sm"><b>{days} day{days === 1 ? "" : "s"}</b> of leave
            <span className="text-muted"> (weekly offs{holidaysIn.length ? ` and ${holidaysIn.map((h) => h.name).join(", ")}` : " and holidays"} not counted){bal && bal.left !== null ? ` · ${bal.left} ${LEAVE_LABELS[type].toLowerCase()} left this year` : ""}</span>
            {over && <span className="block font-semibold text-draft">That's more than you have left; the admin will see it.</span>}
          </p>
        )}
        <Field label="Reason (optional)">{(id) => <Textarea id={id} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
        {problem && (from || to) && <p className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">{problem}</p>}
        {error && <ErrorNote message={error} />}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" busy={busy} disabled={!!problem}>{isAdmin && !forSelf ? "Enter leave" : "Request leave"}</Button>
        </div>
      </form>
    </Modal>
  );
}

function RequestRow({ r, actions }: { r: LeaveRequest; actions?: ReactNode }) {
  return (
    <li className="flex flex-wrap items-start gap-3 py-3">
      <span className={`mt-0.5 rounded px-2 py-0.5 text-xs font-semibold ${LEAVE_STYLES[r.leave_type]}`}>{LEAVE_LABELS[r.leave_type]}</span>
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-semibold">{r.mine ? "" : `${r.person_name} · `}{dmy(r.from_date)}{r.to_date !== r.from_date ? ` to ${dmy(r.to_date)}` : ""}
          <span className="font-normal text-muted"> · {r.days} day{r.days === 1 ? "" : "s"}</span></p>
        {r.reason && <p className="text-muted">{r.reason}</p>}
        {r.decision_note && <p className="text-xs text-muted">Admin: {r.decision_note}</p>}
        {r.over_allowance && <p className="text-xs font-semibold text-draft">Over the yearly allowance for this type</p>}
      </div>
      <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_STYLES[r.status]}`}>{STATUS_LABELS[r.status]}</span>
      {actions}
    </li>
  );
}

function MyLeave({ version, onChanged }: { version: number; onChanged: () => void }) {
  const toast = useToast();
  const { data, error } = useLoad(() => api<LeaveRequest[]>("/api/v1/leave/requests"), [version]);
  const { isAdmin } = useAuth();
  const mine = (data ?? []).filter((r) => r.mine || !isAdmin);
  if (error) return <ErrorNote message={error} />;
  if (!data) return <Spinner />;
  if (!mine.length) return <EmptyState title="No leave yet" body="Your leave requests and their approval show here." />;
  return (
    <Panel>
      <ul className="divide-y divide-line">
        {mine.map((r) => (
          <RequestRow key={r.id} r={r} actions={(r.status === "pending" || r.status === "approved") && (
            <button type="button" className="text-sm font-medium text-danger hover:underline" onClick={async () => {
              if (!confirm("Withdraw this leave?")) return;
              try { await post(`/api/v1/leave/requests/${r.id}/cancel`); toast("Leave withdrawn"); onChanged(); }
              catch (e) { toast((e as Error).message, "error"); }
            }}>Withdraw</button>
          )} />
        ))}
      </ul>
    </Panel>
  );
}

function Approvals({ version, onChanged }: { version: number; onChanged: () => void }) {
  const toast = useToast();
  const [status, setStatus] = useState("pending");
  const { data, error } = useLoad(() => api<LeaveRequest[]>(`/api/v1/leave/requests?status=${status}`), [status, version]);
  const [rejecting, setRejecting] = useState<LeaveRequest | null>(null);
  const [note, setNote] = useState("");

  async function decide(r: LeaveRequest, approve: boolean, why = "") {
    try {
      await post(`/api/v1/leave/requests/${r.id}/decide`, { approve, note: why });
      toast(`${r.person_name}: ${approve ? "approved" : "rejected"}`);
      setRejecting(null);
      setNote("");
      onChanged();
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }

  return (
    <Panel actions={<div className="w-56">
      <Select aria-label="Show" value={status} onChange={(e) => setStatus(e.target.value)}>
        <option value="pending">Waiting for approval</option>
        <option value="approved">Approved</option>
        <option value="rejected">Rejected</option>
        <option value="cancelled">Cancelled</option>
        <option value="">All</option>
      </Select></div>} title="Leave requests">
      {error && <ErrorNote message={error} />}
      {!data ? <Spinner /> : data.length === 0 ? <p className="text-sm text-muted">Nothing here.</p> : (
        <ul className="divide-y divide-line">
          {data.map((r) => (
            <RequestRow key={r.id} r={{ ...r, mine: false }} actions={<>
              {r.status === "pending" && (<>
                <Button className="min-h-8 px-3 text-sm" onClick={() => decide(r, true)}>Approve</Button>
                <Button variant="secondary" className="min-h-8 px-3 text-sm" onClick={() => setRejecting(r)}>Reject</Button>
              </>)}
              {r.status === "approved" && (
                <button type="button" className="text-sm font-medium text-danger hover:underline" onClick={async () => {
                  if (!confirm(`Cancel ${r.person_name}'s approved leave?`)) return;
                  try { await post(`/api/v1/leave/requests/${r.id}/cancel`); onChanged(); } catch (e) { toast((e as Error).message, "error"); }
                }}>Cancel</button>
              )}
            </>} />
          ))}
        </ul>
      )}
      {rejecting && (
        <Modal open onClose={() => setRejecting(null)} title={`Reject ${rejecting.person_name}'s leave`}>
          <form onSubmit={(e) => { e.preventDefault(); if (note.trim()) decide(rejecting, false, note); }} className="space-y-3">
            <Field label="Reason (shown to them)">{(id) => <Textarea id={id} rows={3} autoFocus value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setRejecting(null)}>Back</Button>
              <Button type="submit" disabled={!note.trim()}>Reject</Button>
            </div>
          </form>
        </Modal>
      )}
    </Panel>
  );
}

const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

function Rules({ settings, onSaved }: { settings: LeaveSettings; onSaved: () => void }) {
  const toast = useToast();
  const [allow, setAllow] = useState<Record<LeaveType, string>>(
    Object.fromEntries(LEAVE_TYPES.map((t) => [t, settings.allowance[t] == null ? "" : String(settings.allowance[t])])) as Record<LeaveType, string>);
  const [notice, setNotice] = useState(String(settings.notice_days));
  const [off, setOff] = useState<number[]>(settings.weekly_off);
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    try {
      await put("/api/v1/settings/leave_settings", { value: {
        allowance: Object.fromEntries(LEAVE_TYPES.map((t) => [t, allow[t].trim() === "" ? null : Number(allow[t])])),
        notice_days: Number(notice) || 0, weekly_off: off } });
      toast("Leave rules saved");
      onSaved();
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title="Leave rules" actions={<Button busy={busy} onClick={save}>Save</Button>}>
      <p className="mb-3 text-sm text-muted">Days allowed per person per financial year (April–March). Leave a box empty for no limit.</p>
      <div className="grid gap-3 sm:grid-cols-4">
        {LEAVE_TYPES.map((t) => (
          <Field key={t} label={LEAVE_LABELS[t]}>{(id) => <Input id={id} inputMode="decimal" placeholder="No limit" value={allow[t]}
            onChange={(e) => setAllow({ ...allow, [t]: e.target.value })} />}</Field>
        ))}
        <Field label="Notice for casual / others (days)">{(id) => <Input id={id} inputMode="numeric" value={notice} onChange={(e) => setNotice(e.target.value)} />}</Field>
      </div>
      <fieldset className="mt-4">
        <legend className="mb-1.5 text-sm font-medium text-muted">Weekly off (not counted as leave)</legend>
        <div className="flex flex-wrap gap-2">
          {DAY_NAMES.map((d, i) => (
            <label key={d} className="flex items-center gap-1.5 rounded-md border border-line px-3 py-1.5 text-sm">
              <input type="checkbox" checked={off.includes(i)} onChange={(e) => setOff(e.target.checked ? [...off, i].sort() : off.filter((x) => x !== i))} />{d}
            </label>
          ))}
        </div>
      </fieldset>
    </Panel>
  );
}
