import { useRef, useState } from "react";
import { Button, EmptyState, ErrorNote, Field, Input, Modal, Panel, Spinner, useToast } from "../../components/ui";
import { api, del, downloadFile, post, put } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useLoad } from "../../lib/useLoad";
import { dmy, HOLIDAY_STYLE, toDate, type Holiday } from "./peopleLogic";

const DAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Company holidays by year: everyone sees them; admins add, edit, delete and upload the list. */
export default function Holidays({ today, onChanged }: { today: string; onChanged: () => void }) {
  const { isAdmin } = useAuth();
  const toast = useToast();
  const [year, setYear] = useState(Number(today.slice(0, 4)));
  const { data, error, loading, reload } = useLoad(
    () => api<Holiday[]>(`/api/v1/leave/holidays?start=${year}-01-01&end=${year}-12-31`), [year]);
  const [editing, setEditing] = useState<Holiday | "new" | null>(null);
  const [pending, setPending] = useState<File | null>(null);
  const [importing, setImporting] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const changed = () => { reload(); onChanged(); };
  const next = data?.find((h) => h.on_date >= today);

  async function importFile(file: File, mode: "merge" | "replace") {
    setPending(null);
    setImporting(true);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("mode", mode);
      const r = await api<{ added: string[]; updated: string[]; removed: string[]; unchanged: number; problems: string[] }>(
        "/api/v1/leave/holidays/import", { method: "POST", body: form });
      toast(`Holidays: ${r.added.length} added, ${r.updated.length} renamed${r.removed.length ? `, ${r.removed.length} removed` : ""}${r.unchanged ? `, ${r.unchanged} unchanged` : ""}`);
      if (r.problems.length) toast(r.problems.slice(0, 3).join(" · ") + (r.problems.length > 3 ? ` (+${r.problems.length - 3} more)` : ""), "error");
      changed();
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setImporting(false);
    }
  }

  async function remove(h: Holiday) {
    if (!window.confirm(`Remove ${h.name} (${dmy(h.on_date)}) from the holidays?`)) return;
    try {
      await del(`/api/v1/leave/holidays/${h.id}`);
      toast(`Removed ${h.name}`);
      changed();
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }

  return (
    <Panel title={`Company holidays ${year}`} actions={
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" onClick={() => setYear(year - 1)} aria-label="Previous year">‹</Button>
        <Button variant="secondary" onClick={() => setYear(year + 1)} aria-label="Next year">›</Button>
        <Button variant="secondary" onClick={() => downloadFile("/api/v1/leave/holidays/export.xlsx").catch((e) => toast(e.message, "error"))}>
          Download</Button>
        {isAdmin && <>
          <Button variant="secondary" busy={importing} onClick={() => fileInput.current?.click()}>Upload list</Button>
          <Button onClick={() => setEditing("new")}>Add holiday</Button>
        </>}
      </div>}>
      {isAdmin && (
        <p className="mb-3 text-sm text-muted">Upload the holiday list as Excel or CSV: each row needs a date (with the year) and the holiday's name,
          in any columns. Holidays aren't counted as leave days.{" "}
          <button type="button" className="font-medium text-navy hover:underline"
            onClick={() => downloadFile("/api/v1/leave/holidays/template.xlsx").catch((e) => toast(e.message, "error"))}>Download the template</button>
        </p>
      )}
      <input ref={fileInput} type="file" accept=".xlsx,.xlsm,.csv" hidden
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) setPending(f); }} />
      {error && <ErrorNote message={error} />}
      {loading && !data ? <Spinner /> : data && (data.length === 0 ? (
        <EmptyState title={`No holidays for ${year} yet`}
          body={isAdmin ? "Upload the company's holiday list, or add holidays one by one." : "An admin hasn't added this year's holidays yet."} />
      ) : (
        <ul className="divide-y divide-line">
          {data.map((h) => {
            const past = h.on_date < today;
            return (
              <li key={h.id} className={`flex flex-wrap items-center gap-3 py-2.5 ${past ? "opacity-60" : ""}`}>
                <span className={`grid w-14 shrink-0 place-items-center rounded-md py-1 text-center ${HOLIDAY_STYLE}`}>
                  <span className="text-lg font-bold leading-none">{toDate(h.on_date).getDate()}</span>
                  <span className="text-[11px] font-semibold uppercase">{toDate(h.on_date).toLocaleString("en-IN", { month: "short" })}</span>
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{h.name}</span>
                  <span className="text-sm text-muted">{DAY[toDate(h.on_date).getDay()]}, {dmy(h.on_date)}
                    {h === next && <span className="ml-2 rounded-full bg-sent-soft px-2 py-0.5 text-xs font-semibold text-sent">Next holiday</span>}</span>
                </span>
                {isAdmin && (
                  <span className="flex gap-3 text-sm">
                    <button type="button" className="font-medium text-navy hover:underline" onClick={() => setEditing(h)}>Edit</button>
                    <button type="button" className="font-medium text-danger hover:underline" onClick={() => remove(h)}>Delete</button>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      ))}

      {pending && (
        <Modal open onClose={() => setPending(null)} title={`Upload ${pending.name}`}>
          <p className="text-sm text-muted">Dates in the file are added, and a changed name replaces the saved one.</p>
          <div className="mt-4 grid gap-2">
            <button type="button" onClick={() => importFile(pending, "merge")}
              className="rounded-lg border-2 border-navy bg-fixture-soft p-3 text-left hover:bg-white">
              <span className="font-semibold text-navy">Add to the saved holidays</span>
              <span className="block text-sm text-muted">Holidays not in the file stay.</span>
            </button>
            <button type="button" onClick={() => importFile(pending, "replace")}
              className="rounded-lg border border-line p-3 text-left hover:border-navy">
              <span className="font-semibold text-navy">Replace the list for the years in the file</span>
              <span className="block text-sm text-muted">Saved holidays in those years that the file doesn't list are removed.</span>
            </button>
          </div>
        </Modal>
      )}
      {editing && <HolidayDialog holiday={editing === "new" ? null : editing} onClose={() => setEditing(null)}
        onSaved={() => { setEditing(null); changed(); }} />}
    </Panel>
  );
}

function HolidayDialog({ holiday, onClose, onSaved }: { holiday: Holiday | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [onDate, setOnDate] = useState(holiday?.on_date ?? "");
  const [name, setName] = useState(holiday?.name ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save() {
    setBusy(true);
    setError("");
    try {
      const body = { on_date: onDate, name };
      if (holiday) await put(`/api/v1/leave/holidays/${holiday.id}`, body);
      else await post("/api/v1/leave/holidays", body);
      toast(`Saved ${name.trim()}`);
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open onClose={onClose} title={holiday ? "Edit holiday" : "Add holiday"}>
      <div className="space-y-3">
        <Field label="Date">{(id) => <Input id={id} type="date" value={onDate} onChange={(e) => setOnDate(e.target.value)} />}</Field>
        <Field label="Holiday">{(id) => <Input id={id} value={name} placeholder="e.g. Republic Day" onChange={(e) => setName(e.target.value)} />}</Field>
        {error && <ErrorNote message={error} />}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button busy={busy} disabled={!onDate || !name.trim()} onClick={save}>Save</Button>
        </div>
      </div>
    </Modal>
  );
}
