import { useState } from "react";
import { Button, Field, Input, Modal, useToast } from "../../components/ui";
import { api } from "../../lib/api";
import { stepOf, type Pursuit, type PursuitStatus } from "./pursuitLogic";

type Pick = "open" | "given" | "lost" | "dropped";
const LABELS: Record<Pick, string> = { open: "Quotation in progress", given: "Quotation given", lost: "Lost", dropped: "Not pursued" };
/** Quotation in progress light orange, Quotation given (and Won) green, Lost light blue, Not pursued red. */
const STYLE: Record<PursuitStatus | "given", string> = {
  open: "border-orange-300 bg-orange-50 text-orange-800",
  given: "border-sent/40 bg-sent-soft text-sent",
  won: "border-sent/40 bg-sent-soft text-sent",
  lost: "border-sky-300 bg-sky-50 text-sky-800",
  dropped: "border-danger/40 bg-danger-soft text-danger",
};

/** The list's Status dropdown: saves at once; Lost / Not pursued first ask why. Won is set only from the enquiry page. */
export default function StatusSelect({ p, onSaved }: { p: Pursuit; onSaved: (p: Pursuit) => void }) {
  const toast = useToast();
  const [asking, setAsking] = useState<Pick | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  /** An open enquiry is "Quotation given" once its quotation step is done, else "Quotation in progress". */
  const value: PursuitStatus | "given" = p.status === "open" && stepOf(p, "quote")?.status === "done" ? "given" : p.status;
  /** Quotation still in progress after its "Quote due by" date: the status shows solid red. */
  const overdue = value === "open" && !!p.quote_overdue;

  async function save(status: Pick, outcome_note = "") {
    setBusy(true);
    try {
      const saved = await api<Pursuit>(`/api/v1/pursuits/${p.id}/status`, { method: "PATCH", body: JSON.stringify({ status, outcome_note }) });
      toast(`${p.enq_no}: ${LABELS[status]}` + (saved.quotes && saved.quotes.id !== p.quotes?.id ? ` · draft quotation ${saved.quotes.ref_no} added` : ""));
      setAsking(null);
      onSaved(saved);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <span onClick={(e) => e.stopPropagation()}>
      <select aria-label={`Status of ${p.enq_no}`} title={p.status === "won" ? "Won is changed from the enquiry page" : overdue ? "The quote due date has passed" : "Change the status"}
        value={value} disabled={p.status === "won" || busy}
        className={`cursor-pointer appearance-none whitespace-nowrap rounded-full border py-1 pl-3 pr-7 text-xs font-semibold outline-offset-2 disabled:cursor-default disabled:opacity-80 ${overdue ? "border-danger bg-danger text-white" : STYLE[value]}`}
        style={{ backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12'%3E%3Cpath d='M3 4.5l3 3 3-3' fill='none' stroke='%23${overdue ? "ffffff" : "475569"}' stroke-width='1.5'/%3E%3C/svg%3E")`, backgroundRepeat: "no-repeat", backgroundPosition: "right 0.5rem center", backgroundSize: "0.75rem" }}
        onChange={(e) => {
          const v = e.target.value as Pick;
          if (v === "open" || v === "given") save(v);
          else { setNote(""); setAsking(v); }
        }}>
        {p.status === "won" && <option value="won">Won</option>}
        {(Object.keys(LABELS) as Pick[]).map((k) => (
          <option key={k} value={k} className="bg-white text-ink">{k === "open" && overdue ? "Quotation overdue" : LABELS[k]}</option>
        ))}
      </select>
      {asking && (
        <Modal open onClose={() => setAsking(null)} title={`${p.enq_no}: ${LABELS[asking]}`} footer={<>
          <Button variant="secondary" onClick={() => setAsking(null)}>Cancel</Button>
          <Button busy={busy} disabled={!note.trim()} onClick={() => save(asking, note)}>Save</Button>
        </>}>
          <Field label={asking === "lost" ? "Why was it lost?" : "Why not pursued?"}>{(fid) => (
            <Input id={fid} autoFocus value={note} onChange={(e) => setNote(e.target.value)}
              placeholder={asking === "lost" ? "Price, delivery, went to a competitor…" : "Not our kind of work, too small…"}
              onKeyDown={(e) => { if (e.key === "Enter" && note.trim()) save(asking, note); }} />
          )}</Field>
        </Modal>
      )}
    </span>
  );
}
