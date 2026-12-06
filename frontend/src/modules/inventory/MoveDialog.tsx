import { useState } from "react";
import { Button, ErrorNote, Field, Input, Modal, Select, useToast } from "../../components/ui";
import { post } from "../../lib/api";
import { MANUAL_KINDS, preview, qtyText, signed, type ManualKind, type StockItem } from "./invLogic";

export interface InvOptions {
  projects: { id: string; title: string; customer: string }[];
  people: { id: string; name: string }[];
  categories: string[];
  today: string;
}

/** Record stock in, an issue to a project, a return, a stock-take count or opening stock for one item. */
export default function MoveDialog({ item, options, onClose, onSaved, initialKind = "issue" }:
  { item: StockItem; options: InvOptions; onClose: () => void; onSaved: () => void; initialKind?: ManualKind }) {
  const toast = useToast();
  const [kind, setKind] = useState<ManualKind>(initialKind);
  const [qty, setQty] = useState("");
  const [on, setOn] = useState(options.today);
  const [projectId, setProjectId] = useState("");
  const [personId, setPersonId] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const q = qty.trim() === "" ? null : Number(qty);
  const p = preview(kind, q, item.on_hand);
  const forProject = kind === "issue" || kind === "return";

  async function save() {
    setBusy(true);
    setError("");
    try {
      await post("/api/v1/inventory/moves", { item_id: item.id, kind, qty: q, on_date: on, note,
        project_id: forProject ? projectId || null : null, person_id: forProject ? personId || null : null });
      toast(`${MANUAL_KINDS.find((k) => k.kind === kind)!.label}: ${signed(p.change)} ${item.unit}`);
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={`${item.name} · ${qtyText(item.on_hand)} ${item.unit} in stock`}>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5" role="group" aria-label="What happened">
          {MANUAL_KINDS.map((k) => (
            <button key={k.kind} type="button" aria-pressed={kind === k.kind} title={k.hint} onClick={() => setKind(k.kind)}
              className={`rounded-md border px-2 py-2 text-sm font-semibold ${kind === k.kind ? "border-navy bg-navy text-white" : "border-line"}`}>{k.label}</button>
          ))}
        </div>
        <p className="text-sm text-muted">{MANUAL_KINDS.find((k) => k.kind === kind)!.hint}.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={kind === "adjust" ? `Counted (${item.unit})` : `Quantity (${item.unit})`}>
            {(fid) => <Input id={fid} inputMode="decimal" autoFocus value={qty} onChange={(e) => setQty(e.target.value)} />}
          </Field>
          <Field label="Date">{(fid) => <Input id={fid} type="date" value={on} max={options.today} onChange={(e) => setOn(e.target.value)} />}</Field>
        </div>
        {forProject && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Project">
              {(fid) => <Select id={fid} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                <option value="">Not for a project</option>
                {options.projects.map((pr) => <option key={pr.id} value={pr.id}>{pr.title}{pr.customer ? ` · ${pr.customer}` : ""}</option>)}
              </Select>}
            </Field>
            <Field label={kind === "issue" ? "Taken by" : "Returned by"}>
              {(fid) => <Select id={fid} value={personId} onChange={(e) => setPersonId(e.target.value)}>
                <option value="">—</option>
                {options.people.map((pp) => <option key={pp.id} value={pp.id}>{pp.name}</option>)}
              </Select>}
            </Field>
          </div>
        )}
        <Field label={kind === "issue" && !projectId ? "What it was used for" : "Note (optional)"}>
          {(fid) => <Input id={fid} value={note} onChange={(e) => setNote(e.target.value)} />}
        </Field>
        <p className={`rounded-md px-3 py-2 text-sm ${p.problem ? "bg-paper text-muted" : "bg-fixture-soft text-navy"}`}>
          {p.problem && q !== null ? p.problem : p.problem ? "Enter a quantity to see the new stock."
            : <>Stock goes from <b>{qtyText(item.on_hand)}</b> to <b>{qtyText(p.after)}</b> {item.unit} ({signed(p.change)}).</>}
        </p>
        {error && <ErrorNote message={error} />}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button busy={busy} disabled={!!p.problem || !on || (kind === "issue" && !projectId && !note.trim())} onClick={save}>Save</Button>
        </div>
      </div>
    </Modal>
  );
}
