import { useState, type FormEvent } from "react";
import { Button, ErrorNote, Field, Input, Select, Textarea } from "../../components/ui";
import { post, put } from "../../lib/api";
import { INDIAN_STATES, OUTSIDE_INDIA, regionFromGst, UNION_TERRITORIES } from "../../lib/states";
import AddressLookup from "./AddressLookup";
import { contactsOf, type Customer, type CustomerContact as Contact, type CustomerIn } from "../../lib/types";

const blank = (): Contact => ({ name: "", designation: "", phone: "", email: "" });

/** Add or change a customer: company, GST, address, state and any number of contact people. */
export default function CustomerForm({ customer, initialName = "", onSaved, onCancel }:
  { customer?: Customer; initialName?: string; onSaved: (c: Customer) => void; onCancel: () => void }) {
  const [company, setCompany] = useState(customer?.company_name ?? initialName);
  const [gst, setGst] = useState(customer?.gst_no ?? "");
  const [address, setAddress] = useState(customer?.address ?? "");
  const [state, setState] = useState(customer?.state ?? "");
  // Outside India: the state field holds the country typed in (empty until typed).
  const inIndia = (v: string) => (INDIAN_STATES as readonly string[]).includes(v) || (UNION_TERRITORIES as readonly string[]).includes(v);
  const [abroad, setAbroad] = useState(() => !!customer?.state && !inIndia(customer.state));
  const country = abroad && state !== OUTSIDE_INDIA ? state : "";
  /** Typing a GST number fills an empty state from its first two digits. */
  const gstTyped = (v: string) => {
    setGst(v);
    const r = regionFromGst(v);
    if (r && !state && !abroad) setState(r);
  };
  const [people, setPeople] = useState<Contact[]>(() => {
    const known = customer ? contactsOf(customer) : [];
    return known.length ? known.map((c) => ({ ...blank(), ...c })) : [blank()];
  });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const setPerson = (i: number, patch: Partial<Contact>) => setPeople(people.map((p, j) => (j === i ? { ...p, ...patch } : p)));

  async function submit(e: FormEvent) {
    e.preventDefault();
    e.stopPropagation();
    setBusy(true);
    setError("");
    try {
      const body: CustomerIn = {
        company_name: company, gst_no: gst, address, state: abroad ? country.trim() || OUTSIDE_INDIA : state, contacts: people,
        contact_person: "", email: "", phone: "", // the server takes these from the first contact
      };
      const saved = customer
        ? await put<Customer>(`/api/v1/customers/${customer.id}`, body)
        : await post<Customer>("/api/v1/customers", body);
      onSaved(saved);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
      <Field label="Company name" className="sm:col-span-2">
        {(id) => <Input id={id} required value={company} onChange={(e) => setCompany(e.target.value)} autoFocus />}
      </Field>
      <Field label="State / region">
        {(id) => (
          <Select id={id} value={abroad ? OUTSIDE_INDIA : state} onChange={(e) => {
            const v = e.target.value;
            setAbroad(v === OUTSIDE_INDIA);
            setState(v === OUTSIDE_INDIA ? "" : v);
          }}>
            <option value="">Pick the state…</option>
            <optgroup label="States">{INDIAN_STATES.map((s) => <option key={s} value={s}>{s}</option>)}</optgroup>
            <optgroup label="Union territories">{UNION_TERRITORIES.map((s) => <option key={s} value={s}>{s}</option>)}</optgroup>
            <option value={OUTSIDE_INDIA}>{OUTSIDE_INDIA}</option>
          </Select>
        )}
      </Field>
      {abroad ? (
        <Field label="Country / region" hint="e.g. Germany, or USA – Texas">
          {(id) => <Input id={id} value={country} autoFocus maxLength={60} onChange={(e) => setState(e.target.value)} />}
        </Field>
      ) : (
        <Field label="GST no">
          {(id) => <Input id={id} value={gst} onChange={(e) => gstTyped(e.target.value)} />}
        </Field>
      )}
      {abroad && (
        <Field label="Tax / registration no (optional)">
          {(id) => <Input id={id} value={gst} onChange={(e) => gstTyped(e.target.value)} />}
        </Field>
      )}
      <div className="sm:col-span-2">
        <div className="mb-1 flex items-baseline justify-between gap-2">
          <label htmlFor="cust-address" className="text-sm font-medium text-muted">Address</label>
          <AddressLookup initial={company} onPick={(a) => {
            setAddress(a.address);
            setAbroad(!a.india);
            setState(a.region);
          }} />
        </div>
        <Textarea id="cust-address" rows={2} value={address} onChange={(e) => setAddress(e.target.value)} />
      </div>

      <fieldset className="sm:col-span-2">
        <legend className="mb-1 text-sm font-medium text-muted">Contact people <span className="font-normal">(the first is the main contact, Kind Attn on quotations)</span></legend>
        <ol className="space-y-2">
          {people.map((p, i) => (
            <li key={i} className="grid gap-2 rounded-md border border-line p-2 sm:grid-cols-[1fr_1fr_auto]">
              <Input aria-label={`Contact ${i + 1} name`} placeholder={i === 0 ? "Name, e.g. Mr. Reegan M" : "Name"} value={p.name}
                onChange={(e) => setPerson(i, { name: e.target.value })} />
              <Input aria-label={`Contact ${i + 1} designation`} placeholder="Designation / department" value={p.designation}
                onChange={(e) => setPerson(i, { designation: e.target.value })} />
              <button type="button" aria-label={`Remove contact ${i + 1}`} title="Remove" disabled={people.length === 1}
                className="grid size-10 place-items-center rounded-md border border-line text-danger hover:bg-danger-soft disabled:opacity-30 sm:row-span-2"
                onClick={() => setPeople(people.filter((_, j) => j !== i))}>✕</button>
              <Input aria-label={`Contact ${i + 1} phone`} type="tel" placeholder="Phone" value={p.phone}
                onChange={(e) => setPerson(i, { phone: e.target.value })} />
              <Input aria-label={`Contact ${i + 1} email`} type="email" placeholder="Email" value={p.email}
                onChange={(e) => setPerson(i, { email: e.target.value })} />
            </li>
          ))}
        </ol>
        <button type="button" className="mt-2 text-sm font-medium text-navy hover:underline" onClick={() => setPeople([...people, blank()])}>
          + Add another person
        </button>
      </fieldset>

      {error && <div className="sm:col-span-2"><ErrorNote message={error} /></div>}
      <div className="flex justify-end gap-2 sm:col-span-2">
        <Button type="button" variant="secondary" onClick={onCancel}>Cancel</Button>
        <Button type="submit" busy={busy}>{customer ? "Save customer" : "Add customer"}</Button>
      </div>
    </form>
  );
}
