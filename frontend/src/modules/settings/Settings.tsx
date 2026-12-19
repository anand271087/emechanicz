import { useState, type FormEvent, type ReactNode } from "react";
import { Button, ErrorNote, Field, Input, Modal, PageHeader, Panel, Select, Spinner, Textarea, useToast } from "../../components/ui";
import { api, post, put } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { supabase } from "../../lib/supabase";
import type { AppSettings, AppUser, CompanySettings, DetailedDefaults, QuoteSeq, RolePreset } from "../../lib/types";
import { useLoad } from "../../lib/useLoad";
import { PaymentSection, ProposalSections } from "../quotations/DetailedSections";
import { emptyDetails } from "../quotations/formatLogic";
import TermsEditor from "../quotations/TermsEditor";
import { ACCESS_LABELS, type ModuleKey } from "../registry";

export default function Settings() {
  const { isAdmin, email } = useAuth();
  const { data, error, reload } = useLoad(() => api<AppSettings>("/api/v1/settings"), []);

  return (
    <>
      <PageHeader title="Settings"><p className="text-muted">Signed in as {email}</p></PageHeader>
      <div className="space-y-5">
        <ChangePassword />
        {isAdmin && (error ? <ErrorNote message={error} /> : !data ? <Spinner /> : (
          <>
            <CompanyForm initial={data.company} onSaved={reload} />
            <NumberingForm initial={data.quote_seq} onSaved={reload} />
            <DefaultsForm intro={data.default_intro} terms={data.default_terms} onSaved={reload} />
            <DetailedDefaultsForm initial={data.detailed_defaults} onSaved={reload} />
            {data.po_seq && data.po_defaults && <PoDefaultsForm seq={data.po_seq} defaults={data.po_defaults} onSaved={reload} />}
            {data.dc_seq && data.dc_defaults && <DcSettingsForm seq={data.dc_seq} defaults={data.dc_defaults} onSaved={reload} />}
            <RolesForm initial={data.roles ?? []} onSaved={reload} />
            <Users roles={data.roles ?? []} />
          </>
        ))}
      </div>
    </>
  );
}

function useSave(label: string, onSaved: () => void) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
      toast(`${label} saved`);
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, save };
}

function FormPanel({ title, onSubmit, busy, error, children, submitLabel }:
  { title: string; onSubmit: () => void; busy: boolean; error: string; children: ReactNode; submitLabel: string }) {
  return (
    <Panel title={title}>
      <form onSubmit={(e: FormEvent) => { e.preventDefault(); onSubmit(); }} className="space-y-3">
        {children}
        {error && <ErrorNote message={error} />}
        <div className="flex justify-end"><Button type="submit" busy={busy}>{submitLabel}</Button></div>
      </form>
    </Panel>
  );
}

function ChangePassword() {
  const toast = useToast();
  const [pw, setPw] = useState("");
  const [confirmPw, setConfirmPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit() {
    if (pw.length < 8) return setError("Use at least 8 characters.");
    if (pw !== confirmPw) return setError("The two passwords don't match.");
    setBusy(true);
    setError("");
    const { error } = await supabase.auth.updateUser({ password: pw });
    setBusy(false);
    if (error) return setError(error.message);
    setPw("");
    setConfirmPw("");
    toast("Password changed");
  }

  return (
    <FormPanel title="Your password" onSubmit={submit} busy={busy} error={error} submitLabel="Change password">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="New password">
          {(id) => <Input id={id} type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />}
        </Field>
        <Field label="Repeat new password">
          {(id) => <Input id={id} type="password" autoComplete="new-password" value={confirmPw}
            onChange={(e) => setConfirmPw(e.target.value)} />}
        </Field>
      </div>
    </FormPanel>
  );
}

const COMPANY_FIELDS: { key: keyof CompanySettings; label: string; wide?: boolean }[] = [
  { key: "name", label: "Company name" },
  { key: "signatory_name", label: "Signature line (For …)" },
  { key: "footer_address", label: "Footer address", wide: true },
  { key: "phone", label: "Phone numbers" },
  { key: "emails", label: "Emails" },
  { key: "gst_no", label: "GST no" },
  { key: "closing_line", label: "Closing line", wide: true },
  { key: "system_generated_note", label: "Signature note", wide: true },
];

function CompanyForm({ initial, onSaved }: { initial: CompanySettings; onSaved: () => void }) {
  const [form, setForm] = useState(initial);
  const { busy, error, save } = useSave("Company details", onSaved);
  return (
    <FormPanel title="Company details on quotations" busy={busy} error={error} submitLabel="Save company details"
      onSubmit={() => save(() => put("/api/v1/settings/company", { value: form }))}>
      <div className="grid gap-3 sm:grid-cols-2">
        {COMPANY_FIELDS.map((f) => (
          <Field key={f.key} label={f.label} className={f.wide ? "sm:col-span-2" : ""}>
            {(id) => <Input id={id} value={form[f.key]} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} />}
          </Field>
        ))}
      </div>
    </FormPanel>
  );
}

function NumberingForm({ initial, onSaved }: { initial: QuoteSeq; onSaved: () => void }) {
  // Enquiries and quotations share one series: ETS/ENQ/0001/26-27 (a quotation takes its enquiry's number).
  const [form, setForm] = useState(initial.prefix === "ENQ" ? initial : { ...initial, prefix: "ENQ", seq: 0 });
  const { busy, error, save } = useSave("Numbering", onSaved);
  return (
    <FormPanel title="Enquiry and quotation numbering" busy={busy} error={error} submitLabel="Save numbering"
      onSubmit={() => save(() => put("/api/v1/settings/quote_seq", { value: { ...form, prefix: "ENQ" } }))}>
      <p className="text-sm text-muted">
        Next number: <strong className="text-navy">ETS/ENQ/{String(form.seq + 1).padStart(4, "0")}/{form.fy}</strong>.
        Enquiries and quotations share it (a quotation takes its enquiry's number); a number already used is skipped.
        Numbering restarts at 1 each April.
      </p>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Last number used">
          {(id) => <Input id={id} inputMode="numeric" value={form.seq}
            onChange={(e) => setForm({ ...form, seq: Number(e.target.value.replace(/\D/g, "")) || 0 })} />}
        </Field>
        <Field label="Financial year">
          {(id) => <Input id={id} value={form.fy} onChange={(e) => setForm({ ...form, fy: e.target.value })} />}
        </Field>
      </div>
    </FormPanel>
  );
}

function PoDefaultsForm({ seq, defaults, onSaved }:
  { seq: QuoteSeq; defaults: NonNullable<AppSettings["po_defaults"]>; onSaved: () => void }) {
  const [numbering, setNumbering] = useState(seq);
  const [form, setForm] = useState({ billing_address: "", billing_contact: "", tin_line: "", location: "Bangalore", ...defaults,
    gst_percent: String(defaults.gst_percent) });
  const { busy, error, save } = useSave("Purchase order defaults", onSaved);
  return (
    <FormPanel title="Purchase order defaults" busy={busy} error={error} submitLabel="Save PO defaults"
      onSubmit={() => save(async () => {
        await put("/api/v1/settings/po_seq", { value: numbering });
        await put("/api/v1/settings/po_defaults", { value: { ...form, gst_percent: Number(form.gst_percent) || 0 } });
      })}>
      <p className="text-sm text-muted">
        Next suggested PO no: <strong className="text-navy">ETS/{numbering.prefix}/{String(numbering.seq + 1).padStart(3, "0")}/{numbering.fy}</strong>.
        Numbering restarts at 001 each April. If you've already issued POs this year, set the last number used.
      </p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Field label="Prefix">
          {(id) => <Input id={id} value={numbering.prefix} onChange={(e) => setNumbering({ ...numbering, prefix: e.target.value })} />}
        </Field>
        <Field label="Last number used">
          {(id) => <Input id={id} inputMode="numeric" value={numbering.seq}
            onChange={(e) => setNumbering({ ...numbering, seq: Number(e.target.value.replace(/\D/g, "")) || 0 })} />}
        </Field>
        <Field label="Financial year">
          {(id) => <Input id={id} value={numbering.fy} onChange={(e) => setNumbering({ ...numbering, fy: e.target.value })} />}
        </Field>
        <Field label="Default GST %">
          {(id) => <Input id={id} inputMode="decimal" value={form.gst_percent} onChange={(e) => setForm({ ...form, gst_percent: e.target.value })} />}
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Billing address" hint="Printed in the BILLING ADDRESS box.">
          {(id) => <Textarea id={id} rows={4} value={form.billing_address} onChange={(e) => setForm({ ...form, billing_address: e.target.value })} />}
        </Field>
        <div className="space-y-3">
          <Field label="Billing contact" hint="Printed under the billing address, e.g. Email: … / phone.">
            {(id) => <Input id={id} value={form.billing_contact} onChange={(e) => setForm({ ...form, billing_contact: e.target.value })} />}
          </Field>
          <Field label="TIN line" hint="Printed under the PO date.">
            {(id) => <Input id={id} value={form.tin_line} onChange={(e) => setForm({ ...form, tin_line: e.target.value })} />}
          </Field>
          <Field label="Default location" hint="Place of supply on new POs.">
            {(id) => <Input id={id} value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} />}
          </Field>
        </div>
      </div>
      <Field label="Our delivery address (optional)" hint={'Used when a PO says "Deliver to: Emechanicz". Leave empty to use the billing address.'}>
        {(id) => <Textarea id={id} rows={2} value={form.delivery_address} onChange={(e) => setForm({ ...form, delivery_address: e.target.value })} />}
      </Field>
      <p className="text-sm font-medium text-muted">Default terms on new POs</p>
      <TermsEditor terms={form.terms} onChange={(terms) => setForm({ ...form, terms })} hint="Emechanicz standard terms: filled into every new PO, where extra terms can be added." />
    </FormPanel>
  );
}

function DcSettingsForm({ seq, defaults, onSaved }:
  { seq: NonNullable<AppSettings["dc_seq"]>; defaults: NonNullable<AppSettings["dc_defaults"]>; onSaved: () => void }) {
  const [numbering, setNumbering] = useState(seq);
  const [form, setForm] = useState(defaults);
  const { busy, error, save } = useSave("Delivery challan settings", onSaved);
  const pad = (n: number) => String(n + 1).padStart(3, "0");
  return (
    <FormPanel title="Delivery challans" busy={busy} error={error} submitLabel="Save challan settings"
      onSubmit={() => save(async () => {
        await put("/api/v1/settings/dc_seq", { value: numbering });
        await put("/api/v1/settings/dc_defaults", { value: { ...form, header_lines: form.header_lines.filter((l) => l.trim()) } });
      })}>
      <p className="text-sm text-muted">
        Next numbers: <strong className="text-navy">ETS-DC-{pad(numbering.outward)}/{numbering.fy}</strong> (outward) and{" "}
        <strong className="text-navy">ETS-IN-{pad(numbering.inward)}/{numbering.fy}</strong> (inward). They restart at 001 each April.
        If challans were already issued this year, set the last number used.
      </p>
      <div className="grid grid-cols-3 gap-3">
        <Field label="Financial year">{(id) => <Input id={id} value={numbering.fy} onChange={(e) => setNumbering({ ...numbering, fy: e.target.value })} />}</Field>
        <Field label="Last outward no">{(id) => <Input id={id} inputMode="numeric" value={numbering.outward}
          onChange={(e) => setNumbering({ ...numbering, outward: Number(e.target.value.replace(/\D/g, "")) || 0 })} />}</Field>
        <Field label="Last inward no">{(id) => <Input id={id} inputMode="numeric" value={numbering.inward}
          onChange={(e) => setNumbering({ ...numbering, inward: Number(e.target.value.replace(/\D/g, "")) || 0 })} />}</Field>
      </div>
      <Field label="Header lines under the company name" hint="One per line: address, Tel, Email, Website.">
        {(id) => <Textarea id={id} rows={6} value={form.header_lines.join("\n")} onChange={(e) => setForm({ ...form, header_lines: e.target.value.split("\n") })} />}
      </Field>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="VAT / TIN line">{(id) => <Input id={id} value={form.vat_line} onChange={(e) => setForm({ ...form, vat_line: e.target.value })} />}</Field>
        <Field label="Outward remarks line">{(id) => <Input id={id} value={form.outward_remarks} onChange={(e) => setForm({ ...form, outward_remarks: e.target.value })} />}</Field>
        <Field label="Inward remarks line">{(id) => <Input id={id} value={form.inward_remarks} onChange={(e) => setForm({ ...form, inward_remarks: e.target.value })} />}</Field>
      </div>
    </FormPanel>
  );
}

function DefaultsForm({ intro, terms, onSaved }: { intro: string; terms: string[]; onSaved: () => void }) {
  const [introText, setIntroText] = useState(intro);
  const [termList, setTermList] = useState(terms);
  const { busy, error, save } = useSave("Defaults", onSaved);
  return (
    <FormPanel title="Defaults for new quotations" busy={busy} error={error} submitLabel="Save defaults"
      onSubmit={() => save(async () => {
        await put("/api/v1/settings/default_intro", { value: introText });
        await put("/api/v1/settings/default_terms", { value: termList.filter((t) => t.trim()) });
      })}>
      <Field label="Opening lines">
        {(id) => <Textarea id={id} rows={2} value={introText} onChange={(e) => setIntroText(e.target.value)} />}
      </Field>
      <p className="text-sm font-medium text-muted">Terms and conditions</p>
      <TermsEditor terms={termList} onChange={setTermList} onReset={() => setTermList(terms)} />
    </FormPanel>
  );
}

function DetailedDefaultsForm({ initial, onSaved }: { initial?: DetailedDefaults; onSaved: () => void }) {
  const [form, setForm] = useState<DetailedDefaults>({
    ...emptyDetails(), cover_address: "", terms: [], ...(initial ?? {}),
  });
  const { busy, error, save } = useSave("Detailed defaults", onSaved);
  const { cover_address, terms, ...details } = form;
  return (
    <FormPanel title="Defaults for Detailed (proposal) quotations" busy={busy} error={error}
      submitLabel="Save Detailed defaults"
      onSubmit={() => save(() => put("/api/v1/settings/detailed_defaults", { value: form }))}>
      <p className="text-sm text-muted">
        Copied into each new Detailed quotation, where they can still be changed. {"{customer}"}, {"{project}"} and
        {" {currency}"} are filled in automatically.
      </p>
      <Field label="Company address on the cover">
        {(id) => <Textarea id={id} rows={4} value={cover_address} onChange={(e) => setForm({ ...form, cover_address: e.target.value })} />}
      </Field>
      <ProposalSections hideProject details={details} onChange={(d) => setForm({ ...form, ...d })} />
      <p className="text-sm font-medium text-muted">5. Payment terms and conditions</p>
      <PaymentSection details={details} onChange={(d) => setForm({ ...form, ...d })} terms={terms}
        onTermsChange={(t) => setForm({ ...form, terms: t })} />
    </FormPanel>
  );
}

const MODULE_KEYS = Object.keys(ACCESS_LABELS) as ModuleKey[];

/** Module checkboxes plus the "Can assign tasks" tick, shared by roles and by each member. */
function AccessPicker({ picked, setPicked, assigns, setAssigns, idPrefix }:
  { picked: string[]; setPicked: (v: string[]) => void; assigns: boolean; setAssigns: (v: boolean) => void; idPrefix: string }) {
  return (
    <>
      <fieldset className="grid gap-2 sm:grid-cols-2">
        <legend className="sr-only">Modules</legend>
        {MODULE_KEYS.map((k) => (
          <label key={k} htmlFor={`${idPrefix}-${k}`} className="flex items-center gap-2 rounded-md border border-line px-3 py-2">
            <input id={`${idPrefix}-${k}`} type="checkbox" className="size-4 accent-navy" checked={picked.includes(k)}
              onChange={(e) => setPicked(e.target.checked ? [...picked, k] : picked.filter((p) => p !== k))} />
            {ACCESS_LABELS[k]}
          </label>
        ))}
      </fieldset>
      <label className="flex items-start gap-2 rounded-md border border-line bg-paper px-3 py-2">
        <input type="checkbox" className="mt-1 size-4 accent-navy" checked={assigns} onChange={(e) => setAssigns(e.target.checked)} />
        <span><span className="font-medium">Can assign tasks</span>
          <span className="block text-sm text-muted">Gives daily and weekly tasks to others and sees who has filled in their day.</span></span>
      </label>
    </>
  );
}

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

/** Roles: named presets of modules. Picking one for a member ticks its modules; it can then be tweaked per person. */
function RolesForm({ initial, onSaved }: { initial: RolePreset[]; onSaved: () => void }) {
  const toast = useToast();
  const [roles, setRoles] = useState<RolePreset[]>(initial);
  const [open, setOpen] = useState<number | null>(null);
  const { busy, error, save } = useSave("Roles", onSaved);
  const set = (i: number, patch: Partial<RolePreset>) => setRoles(roles.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const dirty = JSON.stringify(roles) !== JSON.stringify(initial);

  async function apply(name: string) {
    if (!window.confirm(`Give everyone with the role "${name}" exactly its modules again? Personal changes for them are undone.`)) return;
    try {
      const r = await post<{ updated: number }>("/api/v1/roles/apply", { name });
      toast(r.updated === 1 ? "1 member updated" : `${r.updated} members updated`);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }

  return (
    <FormPanel title="Roles" submitLabel="Save roles" busy={busy} error={error}
      onSubmit={() => save(() => put("/api/v1/settings/roles", { value: roles.filter((r) => r.name.trim()) }))}>
      <p className="text-sm text-muted">A role is a set of modules. Pick a role for a team member under Team members → Access,
        then add or remove modules for that person if needed.</p>
      <ul className="divide-y divide-line rounded-md border border-line">
        {roles.map((r, i) => (
          <li key={i} className="px-3 py-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="w-56"><Input aria-label={`Role ${i + 1} name`} value={r.name} placeholder="e.g. Engineer"
                onChange={(e) => set(i, { name: e.target.value })} /></div>
              <span className="flex-1 text-sm text-muted">
                {r.modules.length ? MODULE_KEYS.filter((k) => r.modules.includes(k)).map((k) => ACCESS_LABELS[k]).join(", ") : "No modules"}
                {r.can_assign_tasks ? " · assigns tasks" : ""}
              </span>
              <button type="button" className="text-sm font-medium text-navy hover:underline" onClick={() => setOpen(open === i ? null : i)}>
                {open === i ? "Done" : "Modules"}</button>
              {initial.some((x) => x.name === r.name) && !dirty && (
                <button type="button" className="text-sm font-medium text-navy hover:underline" onClick={() => apply(r.name)}>Re-apply to members</button>)}
              <button type="button" aria-label={`Remove role ${r.name || i + 1}`} className="px-1 text-lg text-muted hover:text-danger"
                onClick={() => { setRoles(roles.filter((_, j) => j !== i)); setOpen(null); }}>×</button>
            </div>
            {open === i && (
              <div className="mt-3 space-y-3">
                <AccessPicker idPrefix={`role${i}`} picked={r.modules} setPicked={(m) => set(i, { modules: m })}
                  assigns={r.can_assign_tasks} setAssigns={(v) => set(i, { can_assign_tasks: v })} />
              </div>
            )}
          </li>
        ))}
      </ul>
      <Button type="button" variant="secondary" onClick={() => { setRoles([...roles, { name: "", modules: ["leave", "tasks"], can_assign_tasks: false }]); setOpen(roles.length); }}>
        Add a role</Button>
    </FormPanel>
  );
}

function Users({ roles }: { roles: RolePreset[] }) {
  const toast = useToast();
  const { data, error, reload } = useLoad(() => api<AppUser[]>("/api/v1/users"), []);
  const empty = { name: "", email: "", password: "", role: "user" };
  const [form, setForm] = useState(empty);
  const [renaming, setRenaming] = useState<AppUser | null>(null);
  const [granting, setGranting] = useState<AppUser | null>(null);
  const { busy, error: saveError, save } = useSave("Team member", () => {
    setForm(empty);
    reload();
  });

  return (
    <Panel title="Team members">
      {error && <ErrorNote message={error} />}
      {!data ? <Spinner /> : (
        <ul className="mb-5 divide-y divide-line rounded-md border border-line">
          {data.map((u) => (
            <li key={u.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
              <span className="min-w-0">
                <span className="block font-medium">{u.name || <span className="text-muted">No name yet</span>}</span>
                <span className="block text-sm text-muted">{u.email}</span>
              </span>
              <span className="flex items-center gap-4 text-sm text-muted">
                <span>
                  {u.role === "admin" ? "Admin, all modules"
                    : `${u.job_role ? `${u.job_role}, ` : ""}${u.modules.length} module${u.modules.length === 1 ? "" : "s"}`}
                  {u.last_sign_in_at ? `, last signed in ${new Date(u.last_sign_in_at).toLocaleDateString("en-IN")}`
                    : ", hasn't signed in yet"}
                </span>
                {u.role !== "admin" && (
                  <button onClick={() => setGranting(u)} className="font-medium text-navy hover:underline">
                    Access
                  </button>
                )}
                <button onClick={() => setRenaming(u)} className="font-medium text-navy hover:underline">
                  {u.name ? "Edit name" : "Add name"}
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_8rem_auto] lg:items-end"
        onSubmit={(e) => { e.preventDefault(); save(() => post("/api/v1/users", form)); }}>
        <Field label="Name">
          {(id) => <Input id={id} required value={form.name} autoComplete="off"
            onChange={(e) => setForm({ ...form, name: e.target.value })} />}
        </Field>
        <Field label="Email">
          {(id) => <Input id={id} type="email" required value={form.email} autoComplete="off"
            onChange={(e) => setForm({ ...form, email: e.target.value })} />}
        </Field>
        <Field label="Starting password">
          {(id) => <Input id={id} type="text" required minLength={8} value={form.password} autoComplete="off"
            onChange={(e) => setForm({ ...form, password: e.target.value })} />}
        </Field>
        <Field label="Role">
          {(id) => (
            <Select id={id} value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
              <option value="user">Team member</option>
              <option value="admin">Admin</option>
            </Select>
          )}
        </Field>
        <Button type="submit" busy={busy}>Add member</Button>
      </form>
      {saveError && <div className="mt-3"><ErrorNote message={saveError} /></div>}
      <p className="mt-2 text-sm text-muted">Share the starting password with them; they can change it here after signing in.
        New members get Quotations, Leave and Daily Tasks; use Access to give them a role or other modules.</p>

      <Modal open={renaming !== null} onClose={() => setRenaming(null)} title={`Name for ${renaming?.email ?? ""}`}>
        {renaming && <RenameForm key={renaming.id} user={renaming} onCancel={() => setRenaming(null)}
          onSaved={(name) => { toast(`Saved name "${name}"`); setRenaming(null); reload(); }} />}
      </Modal>

      <Modal open={granting !== null} onClose={() => setGranting(null)}
        title={`Access for ${granting?.name || granting?.email || ""}`}>
        {granting && <ModulesForm key={granting.id} user={granting} roles={roles} onCancel={() => setGranting(null)}
          onSaved={() => { toast("Saved module access"); setGranting(null); reload(); }} />}
      </Modal>
    </Panel>
  );
}

function ModulesForm({ user, roles, onSaved, onCancel }: { user: AppUser; roles: RolePreset[]; onSaved: () => void; onCancel: () => void }) {
  const [picked, setPicked] = useState<string[]>(user.modules);
  const [assigns, setAssigns] = useState(!!user.can_assign_tasks);
  const [role, setRole] = useState(user.job_role ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const preset = roles.find((r) => r.name.toLowerCase() === role.toLowerCase());
  const tweaked = preset && (!sameSet(preset.modules, picked) || preset.can_assign_tasks !== assigns);

  function pickRole(name: string) {
    setRole(name);
    const r = roles.find((x) => x.name === name);
    if (r) { setPicked(r.modules); setAssigns(r.can_assign_tasks); }
  }

  async function submit() {
    setBusy(true);
    setError("");
    try {
      await put<AppUser>(`/api/v1/users/${user.id}/modules`, { modules: picked, can_assign_tasks: assigns, job_role: preset ? preset.name : "" });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); submit(); }} className="space-y-3">
      <Field label="Role" hint={tweaked ? "Changed for this person from the role's modules" : undefined}>
        {(fid) => <Select id={fid} value={preset?.name ?? ""} onChange={(e) => pickRole(e.target.value)}>
          <option value="">No role (pick modules below)</option>
          {roles.map((r) => <option key={r.name} value={r.name}>{r.name}</option>)}
        </Select>}
      </Field>
      <AccessPicker idPrefix={`u-${user.id}`} picked={picked} setPicked={setPicked} assigns={assigns} setAssigns={setAssigns} />
      <p className="text-sm text-muted">Changes apply the next time they sign in, or within an hour.</p>
      {error && <ErrorNote message={error} />}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onCancel}>Cancel</Button>
        <Button type="submit" busy={busy}>Save access</Button>
      </div>
    </form>
  );
}

function RenameForm({ user, onSaved, onCancel }: { user: AppUser; onSaved: (name: string) => void; onCancel: () => void }) {
  const [name, setName] = useState(user.name);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    setError("");
    try {
      const saved = await put<AppUser>(`/api/v1/users/${user.id}`, { name });
      onSaved(saved.name);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); submit(); }} className="space-y-3">
      <Field label="Name" hint="Shown on the dashboard and next to the quotations they create.">
        {(id) => <Input id={id} required value={name} onChange={(e) => setName(e.target.value)} autoFocus />}
      </Field>
      {error && <ErrorNote message={error} />}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onCancel}>Cancel</Button>
        <Button type="submit" busy={busy}>Save name</Button>
      </div>
    </form>
  );
}
