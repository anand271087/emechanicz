import { useEffect, useMemo, useRef, useState } from "react";
import { Button, EmptyState, ErrorNote, Field, Input, Modal, PageHeader, Select, Spinner, Textarea, useToast } from "../../components/ui";
import { api, del, downloadFile, post, put } from "../../lib/api";
import { formatDate } from "../../lib/inr";
import type { AppUser } from "../../lib/types";
import { useLoad } from "../../lib/useLoad";
import { DOWNLOAD_ICON, UPLOAD_ICON } from "../customer-pos/FileDrop";
import { emptyPerson, filterPeople, type Person, type PersonFilters, type PersonIn } from "./peopleLogic";

const FILTER = "w-full rounded-md border border-line bg-white px-2 py-1 text-sm font-normal text-ink placeholder:text-muted focus:border-navy focus:outline-none";
const CELL = "w-full rounded-md border border-transparent bg-transparent px-2 py-1.5 hover:border-line focus:border-navy focus:bg-white focus:outline-none";

/** Everyone who works here, as an editable table (admins only: it holds personal details). */
export default function People() {
  const toast = useToast();
  const { data, error, loading, reload } = useLoad(() => api<Person[]>("/api/v1/people"), []);
  const { data: users } = useLoad(() => api<AppUser[]>("/api/v1/users").catch(() => [] as AppUser[]), []);
  const [rows, setRows] = useState<Person[]>([]);
  useEffect(() => { if (data) setRows(data); }, [data]);
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<PersonFilters>({ status: "active" });
  const [editing, setEditing] = useState<Person | "new" | null>(null);
  const [pending, setPending] = useState<File | null>(null);
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const shown = useMemo(() => filterPeople(rows, search, filters), [rows, search, filters]);
  const filtering = !!search.trim() || Object.entries(filters).some(([k, v]) => k !== "status" && v?.trim()) || filters.status !== "active";
  const teams = [...new Set(rows.map((r) => r.team).filter(Boolean))].sort();
  const replace = (p: Person) => setRows((rs) => rs.map((r) => (r.id === p.id ? p : r)));
  const loginName = (id: string | null) => {
    const u = users?.find((x) => x.id === id);
    return u ? u.name || u.email : "";
  };

  async function importFile(file: File, mode: "overwrite" | "merge") {
    setPending(null);
    setImporting(true);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("mode", mode);
      const r = await api<{ added: string[]; updated: string[]; unchanged: number; problems: string[] }>(
        "/api/v1/people/import", { method: "POST", body: form });
      toast(`People: ${r.added.length} added, ${r.updated.length} updated${r.unchanged ? `, ${r.unchanged} unchanged` : ""}`);
      if (r.problems.length) toast(r.problems.slice(0, 3).join(" · ") + (r.problems.length > 3 ? ` (+${r.problems.length - 3} more)` : ""), "error");
      reload();
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setImporting(false);
    }
  }

  async function remove(p: Person) {
    if (!window.confirm(`Delete ${p.name} from the People list?`)) return;
    try {
      await del(`/api/v1/people/${p.id}`);
      setRows((rs) => rs.filter((r) => r.id !== p.id));
      toast(`Deleted ${p.name}`);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }

  return (
    <>
      <PageHeader title="People" actions={<>
        <Button variant="secondary" busy={exporting} onClick={async () => {
          setExporting(true);
          try { await downloadFile("/api/v1/people/export.xlsx"); } catch (e) { toast((e as Error).message, "error"); }
          finally { setExporting(false); }
        }}><span className="inline-flex items-center gap-1.5">{DOWNLOAD_ICON}Download in Excel</span></Button>
        <Button variant="secondary" busy={importing} onClick={() => fileInput.current?.click()}>
          <span className="inline-flex items-center gap-1.5">{UPLOAD_ICON}Upload Excel</span>
        </Button>
        <Button onClick={() => setEditing("new")}>Add person</Button>
      </>}>
        <p className="text-sm text-muted">Click a cell to edit; it saves when you move on. Address, birthday and emergency contact are under More.{" "}
          <button type="button" className="font-medium text-navy hover:underline"
            onClick={() => downloadFile("/api/v1/people/template.xlsx").catch((e) => toast(e.message, "error"))}>Download the Excel template</button>
        </p>
      </PageHeader>
      <input ref={fileInput} type="file" accept=".xlsx,.xlsm,.csv" hidden
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) setPending(f); }} />
      {pending && (
        <Modal open onClose={() => setPending(null)} title={`Upload ${pending.name}`}>
          <p className="text-sm text-muted">New names in the file are added. People not in the file stay as they are. For people already saved:</p>
          <div className="mt-4 grid gap-2">
            <button type="button" onClick={() => importFile(pending, "overwrite")}
              className="rounded-lg border-2 border-navy bg-fixture-soft p-3 text-left hover:bg-white">
              <span className="font-semibold text-navy">Overwrite with the file</span>
              <span className="block text-sm text-muted">Every column in the file replaces what's saved; a blank cell empties it. Use this after editing a downloaded list.</span>
            </button>
            <button type="button" onClick={() => importFile(pending, "merge")}
              className="rounded-lg border border-line p-3 text-left hover:border-navy">
              <span className="font-semibold text-navy">Only take what the file fills in</span>
              <span className="block text-sm text-muted">Filled cells replace saved details; blank cells keep what's saved.</span>
            </button>
          </div>
          <p className="mt-3 text-xs text-muted">Columns: Name, Team, Designation, Phone, Email, Address, Date of birth, Emergency contact,
            Joining date (DD-MM-YYYY), Notes.</p>
        </Modal>
      )}

      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Input type="search" placeholder="Search all columns" value={search} onChange={(e) => setSearch(e.target.value)}
          className="sm:max-w-xs" aria-label="Search people" />
        <Select aria-label="Show" value={filters.status ?? ""} className="sm:w-48" onChange={(e) => setFilters({ ...filters, status: e.target.value })}>
          <option value="active">Working here</option>
          <option value="left">Left</option>
          <option value="">Everyone</option>
        </Select>
        {data && <span className="text-sm text-muted">{shown.length} {shown.length === 1 ? "person" : "people"}</span>}
        {filtering && <button type="button" className="text-sm font-medium text-navy hover:underline"
          onClick={() => { setSearch(""); setFilters({ status: "active" }); }}>Clear filters</button>}
      </div>
      <datalist id="people-teams">{teams.map((t) => <option key={t} value={t} />)}</datalist>

      {error && <ErrorNote message={error} />}
      {loading && !data ? <Spinner /> : data && rows.length === 0 ? (
        <EmptyState title="No people yet" body="Upload your staff list from Excel (download the template first), or add people one by one."
          action={<Button onClick={() => setEditing("new")}>Add person</Button>} />
      ) : data && (
        <div className="max-h-[calc(100dvh-14rem)] overflow-auto rounded-lg border border-line bg-white">
          <table className="w-full min-w-[60rem] table-fixed text-left text-sm">
            <colgroup>
              <col className="w-[4%]" /><col className="w-[12%]" /><col className="w-[19%]" /><col className="w-[12%]" /><col className="w-[14%]" />
              <col className="w-[11%]" /><col className="w-[9%]" /><col className="w-[10%]" /><col className="w-[9%]" />
            </colgroup>
            <thead className="sticky top-0 z-10 bg-fixture-soft text-navy shadow-[0_1px_0_var(--color-line)]">
              <tr>
                {["#", "Employee ID", "Name", "Team", "Designation", "Phone", "Joined", "Login"].map((h) => (
                  <th key={h} className="px-2 pb-1 pt-2.5 font-semibold">{h}</th>
                ))}
                <th className="px-2 pb-1 pt-2.5"><span className="sr-only">Actions</span></th>
              </tr>
              <tr>
                <th />
                {(["employee_code", "name", "team", "designation", "phone"] as const).map((col) => (
                  <th key={col} className="px-1 pb-2 font-normal">
                    <input type="search" placeholder="Filter" aria-label={`Filter ${col}`} value={filters[col] ?? ""}
                      onChange={(e) => setFilters({ ...filters, [col]: e.target.value })} className={FILTER} />
                  </th>
                ))}
                <th /><th /><th />
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {shown.map((p, i) => (
                <PersonRow key={p.id} n={i + 1} person={p} login={loginName(p.user_id)} onSaved={replace}
                  onMore={() => setEditing(p)} onDelete={() => remove(p)} />
              ))}
              {shown.length === 0 && <tr><td colSpan={9} className="px-4 py-6 text-center text-muted">Nobody matches these filters.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {editing && (
        <PersonDialog person={editing === "new" ? null : editing} users={users ?? []} people={rows} onClose={() => setEditing(null)}
          onSaved={(p) => {
            toast(`Saved ${p.name}`);
            setEditing(null);
            setRows((rs) => (rs.some((r) => r.id === p.id) ? rs.map((r) => (r.id === p.id ? p : r))
              : [...rs, p].sort((a, b) => a.name.localeCompare(b.name))));
          }} />
      )}
    </>
  );
}

function PersonRow({ n, person, login, onSaved, onMore, onDelete }:
  { n: number; person: Person; login: string; onSaved: (p: Person) => void; onMore: () => void; onDelete: () => void }) {
  const toast = useToast();
  const [draft, setDraft] = useState(person);
  const [state, setState] = useState<"" | "saving" | "saved">("");
  useEffect(() => setDraft(person), [person]);

  async function save(next: Person) {
    const { id, ...body } = next;
    if (!body.name.trim()) { toast("A person needs a name.", "error"); setDraft(person); return; }
    if ((Object.keys(body) as (keyof PersonIn)[]).every((k) => body[k] === person[k])) return;
    setState("saving");
    try {
      onSaved(await put<Person>(`/api/v1/people/${id}`, body));
      setState("saved");
      setTimeout(() => setState(""), 1500);
    } catch (e) {
      toast(`${person.name}: ${(e as Error).message}`, "error");
      setDraft(person);
      setState("");
    }
  }

  const text = (k: "employee_code" | "name" | "team" | "designation" | "phone", label: string, extra = "") => (
    <input aria-label={`${label}, ${person.name}`} value={draft[k]} className={`${CELL} ${extra}`}
      list={k === "team" ? "people-teams" : undefined}
      onChange={(e) => setDraft({ ...draft, [k]: e.target.value })} onBlur={() => save(draft)}
      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} />
  );

  return (
    <tr className={`align-top hover:bg-paper/60 ${person.active ? "" : "opacity-60"}`}>
      <td className="px-2 py-3 text-muted">{n}</td>
      <td className="px-1 py-1.5">{text("employee_code", "Employee ID", "font-mono text-xs")}</td>
      <td className="px-1 py-1.5">{text("name", "Name", "font-semibold")}</td>
      <td className="px-1 py-1.5">{text("team", "Team")}</td>
      <td className="px-1 py-1.5">{text("designation", "Designation")}</td>
      <td className="px-1 py-1.5">{text("phone", "Phone")}</td>
      <td className="px-2 py-3">{person.joining_date ? formatDate(person.joining_date) : <span className="text-muted">—</span>}</td>
      <td className="truncate px-2 py-3" title={login}>{login || <span className="text-muted">none</span>}</td>
      <td className="whitespace-nowrap px-2 py-3 text-right">
        <span className="mr-2 inline-block w-4 text-xs text-muted" aria-live="polite">{state === "saving" ? "…" : state === "saved" ? "✓" : ""}</span>
        <button type="button" onClick={onMore} className="font-medium text-navy hover:underline"
          title="Address, date of birth, emergency contact, joining date, login">More</button>
        <button type="button" onClick={onDelete} aria-label={`Delete ${person.name}`} className="ml-3 text-danger hover:underline">✕</button>
      </td>
    </tr>
  );
}

/** Add or edit a person, with the details not shown in the table. */
function PersonDialog({ person, users, people, onClose, onSaved }:
  { person: Person | null; users: AppUser[]; people: Person[]; onClose: () => void; onSaved: (p: Person) => void }) {
  const [form, setForm] = useState<PersonIn>(person ?? emptyPerson);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k: keyof PersonIn) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });
  const linked = new Set(people.filter((p) => p.id !== person?.id && p.user_id).map((p) => p.user_id));

  async function submit() {
    setBusy(true);
    setError("");
    try {
      const body = { ...form, dob: form.dob || null, joining_date: form.joining_date || null, user_id: form.user_id || null };
      onSaved(person ? await put<Person>(`/api/v1/people/${person.id}`, body) : await post<Person>("/api/v1/people", body));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={person ? `Edit ${person.name}` : "Add person"}>
      <form onSubmit={(e) => { e.preventDefault(); submit(); }} className="grid gap-3 sm:grid-cols-2">
        <Field label="Name" className="sm:col-span-2">{(id) => <Input id={id} required value={form.name} onChange={set("name")} autoFocus />}</Field>
        <Field label="Employee ID">{(id) => <Input id={id} value={form.employee_code} placeholder="e.g. ETS010113001" onChange={set("employee_code")} />}</Field>
        <Field label="Blood group">{(id) => <Input id={id} value={form.blood_group} list="blood-groups" onChange={set("blood_group")} />}</Field>
        <datalist id="blood-groups">{["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"].map((b) => <option key={b} value={b} />)}</datalist>
        <Field label="Team">{(id) => <Input id={id} list="people-teams" value={form.team} onChange={set("team")} />}</Field>
        <Field label="Designation">{(id) => <Input id={id} value={form.designation} onChange={set("designation")} />}</Field>
        <Field label="Phone">{(id) => <Input id={id} type="tel" value={form.phone} onChange={set("phone")} />}</Field>
        <Field label="Email">{(id) => <Input id={id} type="email" value={form.email} onChange={set("email")} />}</Field>
        <Field label="Date of birth">{(id) => <Input id={id} type="date" value={form.dob ?? ""} onChange={set("dob")} />}</Field>
        <Field label="Joining date">{(id) => <Input id={id} type="date" value={form.joining_date ?? ""} onChange={set("joining_date")} />}</Field>
        <Field label="Emergency contact" hint="Name, relation and number, e.g. Father, 98450 00000" className="sm:col-span-2">
          {(id) => <Input id={id} value={form.emergency_contact} onChange={set("emergency_contact")} />}
        </Field>
        <Field label="Address" className="sm:col-span-2">{(id) => <Textarea id={id} rows={3} value={form.address} onChange={set("address")} />}</Field>
        <Field label="Login" hint="Lets them apply for their own leave.">
          {(id) => (
            <Select id={id} value={form.user_id ?? ""} onChange={set("user_id")}>
              <option value="">No login</option>
              {users.filter((u) => !linked.has(u.id)).map((u) => <option key={u.id} value={u.id}>{u.name ? `${u.name} (${u.email})` : u.email}</option>)}
            </Select>
          )}
        </Field>
        <Field label="Status">
          {(id) => (
            <Select id={id} value={form.active ? "yes" : "no"} onChange={(e) => setForm({ ...form, active: e.target.value === "yes" })}>
              <option value="yes">Working here</option>
              <option value="no">Left</option>
            </Select>
          )}
        </Field>
        <Field label="Notes" className="sm:col-span-2">{(id) => <Textarea id={id} rows={2} value={form.notes} onChange={set("notes")} />}</Field>
        {error && <div className="sm:col-span-2"><ErrorNote message={error} /></div>}
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" busy={busy}>Save</Button>
        </div>
      </form>
    </Modal>
  );
}
