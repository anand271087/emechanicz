import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Button, EmptyState, ErrorNote, Field, Input, Modal, PageHeader, Spinner, Textarea, useToast } from "../../components/ui";
import { api, del, post, put } from "../../lib/api";
import { useLoad } from "../../lib/useLoad";
import { emptyVendor, type Vendor, type VendorIn } from "./poLogic";

/** Vendors eMechanicz buys from (sub-vendors are a separate list). */
export default function Vendors() {
  const toast = useToast();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<Vendor | "new" | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setQuery(search), 250);
    return () => clearTimeout(t);
  }, [search]);

  const { data, error, loading, reload } = useLoad(
    () => api<Vendor[]>(`/api/v1/vendors?search=${encodeURIComponent(query)}`), [query]);

  async function remove(v: Vendor) {
    if (!window.confirm(`Delete vendor "${v.name}"?`)) return;
    try {
      await del(`/api/v1/vendors/${v.id}`);
      toast(`Deleted ${v.name}`);
      reload();
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }

  return (
    <>
      <PageHeader title="Vendors" actions={<Button onClick={() => setEditing("new")}>Add vendor</Button>}>
        <Link to="/purchase-orders" className="text-sm font-medium text-navy hover:underline">← Purchase orders</Link>
      </PageHeader>
      <Input type="search" placeholder="Search vendors" value={search} onChange={(e) => setSearch(e.target.value)}
        className="mb-4 sm:max-w-sm" aria-label="Search vendors" />
      {error && <ErrorNote message={error} />}
      {loading && !data ? <Spinner /> : data && data.length === 0 ? (
        <EmptyState title={query ? "No matching vendors" : "No vendors yet"}
          body={query ? "Try another name." : "Add the companies you buy from, with their GSTIN and contact."}
          action={!query && <Button onClick={() => setEditing("new")}>Add vendor</Button>} />
      ) : data && (
        <ul className="divide-y divide-line rounded-lg border border-line bg-white">
          {data.map((v) => (
            <li key={v.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="font-semibold">{v.name}</p>
                <p className="text-sm text-muted">
                  {[v.gstin && `GSTIN ${v.gstin}`, v.contact_person, v.phone, v.email].filter(Boolean).join(" · ") || "No details yet"}
                </p>
                {v.payment_terms && <p className="text-sm text-muted">Payment: {v.payment_terms}</p>}
              </div>
              <span className="flex gap-4 text-sm font-medium">
                <button onClick={() => setEditing(v)} className="text-navy hover:underline">Edit</button>
                <button onClick={() => remove(v)} className="text-danger hover:underline">Delete</button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <VendorDialog vendor={editing === "new" ? null : editing} onClose={() => setEditing(null)}
          onSaved={(v) => { toast(`Saved ${v.name}`); setEditing(null); reload(); }} />
      )}
    </>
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
        <Field label="GSTIN">{(id) => <Input id={id} value={form.gstin} onChange={set("gstin")} className="uppercase" />}</Field>
        <Field label="State">{(id) => <Input id={id} value={form.state} onChange={set("state")} />}</Field>
        <Field label="Contact person">{(id) => <Input id={id} value={form.contact_person} onChange={set("contact_person")} />}</Field>
        <Field label="Phone">{(id) => <Input id={id} type="tel" value={form.phone} onChange={set("phone")} />}</Field>
        <Field label="Email" hint="Purchase orders are emailed here.">
          {(id) => <Input id={id} type="email" value={form.email} onChange={set("email")} />}
        </Field>
        <Field label="Payment terms" hint="Printed on the PO, e.g. Net 30.">
          {(id) => <Input id={id} value={form.payment_terms} onChange={set("payment_terms")} />}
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
