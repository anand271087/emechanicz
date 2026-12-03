import { useEffect, useMemo, useRef, useState } from "react";
import { Button, EmptyState, ErrorNote, Field, Input, Modal, PageHeader, Select, Spinner, Textarea, useToast } from "../../components/ui";
import { api, del, downloadFile, post, put, uploadFile } from "../../lib/api";
import { UPLOAD_ICON } from "../customer-pos/FileDrop";
import { useLoad } from "../../lib/useLoad";
import { CREDIT_TERMS, emptyVendor, filterVendors, type Vendor, type VendorIn } from "./poLogic";

/** Vendors eMechanicz buys from, as an editable table: change a cell and it saves when you leave it. */
export default function Vendors() {
  const toast = useToast();
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<Vendor | "new" | null>(null);
  const [importing, setImporting] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const { data, error, loading, reload } = useLoad(() => api<Vendor[]>("/api/v1/vendors"), []);
  const [rows, setRows] = useState<Vendor[]>([]);
  useEffect(() => { if (data) setRows(data); }, [data]);
  const shown = useMemo(() => filterVendors(rows, search), [rows, search]);
  const replace = (v: Vendor) => setRows((rs) => rs.map((r) => (r.id === v.id ? v : r)));

  async function remove(v: Vendor) {
    if (!window.confirm(`Delete vendor "${v.name}"?`)) return;
    try {
      await del(`/api/v1/vendors/${v.id}`);
      toast(`Deleted ${v.name}`);
      setRows((rs) => rs.filter((r) => r.id !== v.id));
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }

  async function importFile(file: File) {
    setImporting(true);
    try {
      const r = await uploadFile<{ added: string[]; updated: string[]; unchanged: number }>("/api/v1/vendors/import", file);
      toast(`Vendors: ${r.added.length} added, ${r.updated.length} updated${r.unchanged ? `, ${r.unchanged} already up to date` : ""}`);
      reload();
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setImporting(false);
    }
  }

  return (
    <>
      <PageHeader title="Vendor list" actions={<>
        <Button variant="secondary" busy={importing} onClick={() => fileInput.current?.click()}
          title="Excel or CSV with a Vendor name column; other columns are picked up by their headings">
          <span className="inline-flex items-center gap-1.5">{UPLOAD_ICON}Upload vendor list</span>
        </Button>
        <Button onClick={() => setEditing("new")}>Add vendor</Button>
      </>}>
        <p className="text-sm text-muted">
          Click any cell to change it; it saves when you move on. Uploading a list adds new names and fills in saved ones.{" "}
          <button type="button" className="font-medium text-navy hover:underline"
            onClick={() => downloadFile("/api/v1/vendors/template.xlsx").catch((e) => toast(e.message, "error"))}>Download the template</button>
        </p>
      </PageHeader>
      <input ref={fileInput} type="file" accept=".xlsx,.xlsm,.csv" hidden
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) importFile(f); }} />
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Input type="search" placeholder="Search name, specialisation, location, GST…" value={search}
          onChange={(e) => setSearch(e.target.value)} className="sm:max-w-sm" aria-label="Search vendors" />
        {data && <span className="text-sm text-muted">{search ? `${shown.length} of ${rows.length}` : rows.length} vendors</span>}
      </div>
      {error && <ErrorNote message={error} />}
      {loading && !data ? <Spinner /> : data && rows.length === 0 ? (
        <EmptyState title="No vendors yet" body="Upload your vendor list from Excel, or add them one by one."
          action={<Button onClick={() => setEditing("new")}>Add vendor</Button>} />
      ) : data && (
        <div className="overflow-x-auto rounded-lg border border-line bg-white">
          <table className="w-full min-w-[68rem] table-fixed text-left text-sm">
            <thead className="border-b border-line bg-fixture-soft text-navy">
              <tr>
                <th className="w-10 px-3 py-2.5 font-semibold">#</th>
                <th className="w-56 px-2 py-2.5 font-semibold">Vendor name</th>
                <th className="px-2 py-2.5 font-semibold">Address</th>
                <th className="w-40 px-2 py-2.5 font-semibold">Specialisation</th>
                <th className="w-40 px-2 py-2.5 font-semibold">GST no</th>
                <th className="w-36 px-2 py-2.5 font-semibold">Location</th>
                <th className="w-40 px-2 py-2.5 font-semibold">Credit terms</th>
                <th className="w-28 px-2 py-2.5"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {shown.map((v, i) => (
                <VendorRow key={v.id} n={i + 1} vendor={v} onSaved={replace}
                  onMore={() => setEditing(v)} onDelete={() => remove(v)} />
              ))}
              {shown.length === 0 && (
                <tr><td colSpan={8} className="px-4 py-6 text-center text-muted">No vendor matches "{search}".</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {editing && (
        <VendorDialog vendor={editing === "new" ? null : editing} onClose={() => setEditing(null)}
          onSaved={(v) => {
            toast(`Saved ${v.name}`);
            setEditing(null);
            setRows((rs) => (rs.some((r) => r.id === v.id) ? rs.map((r) => (r.id === v.id ? v : r))
              : [...rs, v].sort((a, b) => a.name.localeCompare(b.name))));
          }} />
      )}
    </>
  );
}

const CELL = "w-full rounded-md border border-transparent bg-transparent px-2 py-1.5 hover:border-line focus:border-navy focus:bg-white focus:outline-none";

/** One vendor as a table row; each field saves on its own when it loses focus. */
function VendorRow({ n, vendor, onSaved, onMore, onDelete }:
  { n: number; vendor: Vendor; onSaved: (v: Vendor) => void; onMore: () => void; onDelete: () => void }) {
  const toast = useToast();
  const [draft, setDraft] = useState(vendor);
  const [state, setState] = useState<"" | "saving" | "saved">("");
  useEffect(() => setDraft(vendor), [vendor]);

  async function save(next: Vendor) {
    const { id, ...body } = next;
    const clean = { ...body, name: body.name.trim(), gstin: body.gstin.trim().toUpperCase() };
    if (!clean.name) { toast("A vendor needs a name.", "error"); setDraft(vendor); return; }
    if ((Object.keys(clean) as (keyof typeof clean)[]).every((k) => clean[k] === vendor[k])) return;
    setState("saving");
    try {
      const saved = await put<Vendor>(`/api/v1/vendors/${id}`, clean);
      onSaved(saved);
      setState("saved");
      setTimeout(() => setState(""), 1500);
    } catch (e) {
      toast(`${vendor.name}: ${(e as Error).message}`, "error");
      setDraft(vendor);
      setState("");
    }
  }

  const text = (k: "name" | "specialisation" | "gstin" | "location", label: string, extra = "") => (
    <input aria-label={`${label}, ${vendor.name}`} value={draft[k]} className={`${CELL} ${extra}`}
      onChange={(e) => setDraft({ ...draft, [k]: e.target.value })} onBlur={() => save(draft)}
      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} />
  );
  const terms = CREDIT_TERMS.includes(draft.payment_terms) || !draft.payment_terms
    ? CREDIT_TERMS : [...CREDIT_TERMS, draft.payment_terms];

  return (
    <tr className="align-top hover:bg-paper/60">
      <td className="px-3 py-3 text-muted">{n}</td>
      <td className="px-1 py-1.5">{text("name", "Vendor name", "font-semibold")}</td>
      <td className="px-1 py-1.5">
        <textarea aria-label={`Address, ${vendor.name}`} rows={Math.min(5, Math.max(1, draft.address.split("\n").reduce((n, l) => n + Math.ceil((l.length || 1) / 20), 0)))} value={draft.address}
          className={`${CELL} resize-none`} onChange={(e) => setDraft({ ...draft, address: e.target.value })} onBlur={() => save(draft)} />
      </td>
      <td className="px-1 py-1.5">{text("specialisation", "Specialisation")}</td>
      <td className="px-1 py-1.5">{text("gstin", "GST no", "uppercase")}</td>
      <td className="px-1 py-1.5">{text("location", "Location")}</td>
      <td className="px-1 py-1.5">
        <select aria-label={`Credit terms, ${vendor.name}`} value={draft.payment_terms} className={CELL}
          onChange={(e) => { const next = { ...draft, payment_terms: e.target.value }; setDraft(next); save(next); }}>
          <option value="">—</option>
          {terms.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
      </td>
      <td className="whitespace-nowrap px-2 py-3 text-right">
        <span className="mr-2 inline-block w-4 text-xs text-muted" aria-live="polite">
          {state === "saving" ? "…" : state === "saved" ? "✓" : ""}
        </span>
        <button type="button" onClick={onMore} className="font-medium text-navy hover:underline" title="Contact, phone, email, bank details, notes">More</button>
        <button type="button" onClick={onDelete} aria-label={`Delete ${vendor.name}`} className="ml-3 text-danger hover:underline">✕</button>
      </td>
    </tr>
  );
}

/** Add or edit a vendor. Shown only while open. */
export function VendorDialog({ vendor, onClose, onSaved }:
  { vendor: Vendor | null; onClose: () => void; onSaved: (v: Vendor) => void }) {
  const [form, setForm] = useState<VendorIn>(vendor ?? emptyVendor);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k: keyof VendorIn) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });

  async function submit() {
    setBusy(true);
    setError("");
    try {
      onSaved(vendor ? await put<Vendor>(`/api/v1/vendors/${vendor.id}`, form) : await post<Vendor>("/api/v1/vendors", form));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={vendor ? `Edit ${vendor.name}` : "Add vendor"}>
      <form onSubmit={(e) => { e.preventDefault(); submit(); }} className="grid gap-3 sm:grid-cols-2">
        <Field label="Company name" className="sm:col-span-2">
          {(id) => <Input id={id} required value={form.name} onChange={set("name")} autoFocus />}
        </Field>
        <Field label="Address" className="sm:col-span-2">
          {(id) => <Textarea id={id} rows={3} value={form.address} onChange={set("address")} />}
        </Field>
        <Field label="Specialisation" hint="What they make or supply.">
          {(id) => <Input id={id} value={form.specialisation} onChange={set("specialisation")} />}
        </Field>
        <Field label="Location" hint="City or area, e.g. Peenya, Bangalore.">
          {(id) => <Input id={id} value={form.location} onChange={set("location")} />}
        </Field>
        <Field label="GST no">{(id) => <Input id={id} value={form.gstin} onChange={set("gstin")} className="uppercase" />}</Field>
        <Field label="State" hint="Decides CGST + SGST or IGST on POs.">{(id) => <Input id={id} value={form.state} onChange={set("state")} />}</Field>
        <Field label="Contact person">{(id) => <Input id={id} value={form.contact_person} onChange={set("contact_person")} />}</Field>
        <Field label="Phone">{(id) => <Input id={id} type="tel" value={form.phone} onChange={set("phone")} />}</Field>
        <Field label="Email" hint="Purchase orders are emailed here.">
          {(id) => <Input id={id} type="email" value={form.email} onChange={set("email")} />}
        </Field>
        <Field label="Credit terms" hint="Printed on the PO as payment terms.">
          {(id) => (
            <Select id={id} value={form.payment_terms} onChange={set("payment_terms")}>
              <option value="">—</option>
              {[...CREDIT_TERMS, ...(form.payment_terms && !CREDIT_TERMS.includes(form.payment_terms) ? [form.payment_terms] : [])]
                .map((t) => <option key={t} value={t}>{t}</option>)}
            </Select>
          )}
        </Field>
        <Field label="Bank details" className="sm:col-span-2">
          {(id) => <Textarea id={id} rows={3} value={form.bank_details} onChange={set("bank_details")} />}
        </Field>
        <Field label="Notes" className="sm:col-span-2">
          {(id) => <Textarea id={id} rows={2} value={form.notes} onChange={set("notes")} />}
        </Field>
        {error && <div className="sm:col-span-2"><ErrorNote message={error} /></div>}
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" busy={busy}>Save vendor</Button>
        </div>
      </form>
    </Modal>
  );
}
