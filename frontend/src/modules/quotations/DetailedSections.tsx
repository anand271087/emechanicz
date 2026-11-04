import { Field, Input, Textarea } from "../../components/ui";
import type { Contact, DetailedFields } from "../../lib/types";
import ListEditor from "./ListEditor";
import TermsEditor from "./TermsEditor";

const PLACEHOLDER_HINT = "{customer}, {project} and {currency} are filled in automatically.";

interface Props {
  details: DetailedFields;
  onChange: (details: DetailedFields) => void;
  /** Settings edits defaults, which have no project of their own. */
  hideProject?: boolean;
}

/** Cover and proposal text of a Detailed quotation: project, introduction, overview, deliverables. */
export function ProposalSections({ details, onChange, hideProject }: Props) {
  const set = <K extends keyof DetailedFields>(k: K, v: DetailedFields[K]) => onChange({ ...details, [k]: v });
  return (
    <div className="space-y-4">
      {!hideProject && (
        <Field label="Prepared for (project)" hint="Printed large on the cover, e.g. the fixture or part numbers.">
          {(id) => <Textarea id={id} rows={2} value={details.project_title} onChange={(e) => set("project_title", e.target.value)} />}
        </Field>
      )}
      <Field label="1. Introduction" hint={`${PLACEHOLDER_HINT} Leave a blank line between paragraphs.`}>
        {(id) => <Textarea id={id} rows={6} value={details.introduction} onChange={(e) => set("introduction", e.target.value)} />}
      </Field>
      <Field label="2. Overview of the proposal">
        {(id) => <Textarea id={id} rows={4} value={details.overview} onChange={(e) => set("overview", e.target.value)} />}
      </Field>
      <div>
        <p className="mb-2 text-sm font-medium text-muted">4. List of deliverables</p>
        <ListEditor items={details.deliverables} onChange={(v) => set("deliverables", v)} noun="deliverable" marker={() => "•"} />
      </div>
    </div>
  );
}

function ContactFields({ label, contact, onChange }: { label: string; contact: Contact; onChange: (c: Contact) => void }) {
  return (
    <fieldset className="rounded-md border border-line p-3">
      <legend className="px-1 text-sm font-medium text-muted">Point of contact for {label}</legend>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Name">
          {(id) => <Input id={id} value={contact.name} onChange={(e) => onChange({ ...contact, name: e.target.value })} />}
        </Field>
        <Field label="Mobile">
          {(id) => <Input id={id} type="tel" value={contact.mobile} onChange={(e) => onChange({ ...contact, mobile: e.target.value })} />}
        </Field>
        <Field label="Email">
          {(id) => <Input id={id} type="email" value={contact.email} onChange={(e) => onChange({ ...contact, email: e.target.value })} />}
        </Field>
      </div>
    </fieldset>
  );
}

/** Section 5 of a Detailed quotation: numbered terms, order address, contacts, bank details, more terms, closing. */
export function PaymentSection({ details, onChange, terms, onTermsChange, onResetTerms }: Props & {
  terms: string[]; onTermsChange: (t: string[]) => void; onResetTerms?: () => void;
}) {
  const set = <K extends keyof DetailedFields>(k: K, v: DetailedFields[K]) => onChange({ ...details, [k]: v });
  return (
    <div className="space-y-4">
      <TermsEditor terms={terms} onChange={onTermsChange} onReset={onResetTerms} hint={PLACEHOLDER_HINT} />
      <Field label="Order to be placed on (address)">
        {(id) => <Textarea id={id} rows={2} value={details.order_address} onChange={(e) => set("order_address", e.target.value)} />}
      </Field>
      <ContactFields label="Sales" contact={details.sales_contact} onChange={(c) => set("sales_contact", c)} />
      <ContactFields label="Technical" contact={details.technical_contact} onChange={(c) => set("technical_contact", c)} />
      <div>
        <p className="mb-2 text-sm font-medium text-muted">Our bank details</p>
        <ListEditor items={details.bank_details} onChange={(v) => set("bank_details", v)} noun="bank line"
          marker={(i) => `${String.fromCharCode(97 + i)}.`} />
      </div>
      <div>
        <p className="mb-2 text-sm font-medium text-muted">More terms (printed after the bank details)</p>
        <TermsEditor terms={details.terms_after} onChange={(v) => set("terms_after", v)} startAt={terms.length + 1}
          hint={PLACEHOLDER_HINT} />
      </div>
      <Field label="Closing line">
        {(id) => <Textarea id={id} rows={2} value={details.closing} onChange={(e) => set("closing", e.target.value)} />}
      </Field>
    </div>
  );
}
