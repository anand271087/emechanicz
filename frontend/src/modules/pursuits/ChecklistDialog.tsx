import { useEffect, useState } from "react";
import { Button, Input, Modal, useToast } from "../../components/ui";
import { api, put } from "../../lib/api";
import {
  GROUP_LABELS, type ChecklistGroup, type PursuitOptions, type Question,
} from "./pursuitLogic";

const blank = (): Question => ({ key: "", q: "", hint: "", kind: "text", options: [], upload_kind: "" });

const cell = "py-1! text-sm!";
const iconBtn = "grid size-7 place-items-center rounded border border-line text-sm hover:bg-paper disabled:opacity-30";
const GROUPS = Object.keys(GROUP_LABELS) as ChecklistGroup[];

/** Admins: the requirement questions new enquiries start with, one list per kind of work, in one table:
 * each kind has a +/− to show or hide its questions; each question is one row (drag its grip to move it) with add-below and delete.
 * Only the question is edited here (a reference for what to ask); a question's saved example, answer type and upload stay as they are. */
export default function ChecklistDialog({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [lists, setLists] = useState<Record<ChecklistGroup, Question[]> | null>(null);
  // One kind of work open at a time: opening one closes the other two.
  const [openG, setOpenG] = useState<ChecklistGroup | null>("fixture");
  const [busy, setBusy] = useState(false);
  // The row being dragged, the row it is over, and the row whose grip is held (only that row is draggable,
  // so text in the question boxes can still be selected).
  const [drag, setDrag] = useState<{ g: ChecklistGroup; i: number } | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const [grip, setGrip] = useState<string | null>(null);

  useEffect(() => {
    api<PursuitOptions>("/api/v1/pursuits/options").then((o) => setLists(o.checklist), (e) => toast(e.message));
  }, [toast]);

  const setRows = (g: ChecklistGroup, next: Question[]) => lists && setLists({ ...lists, [g]: next });
  const edit = (g: ChecklistGroup, i: number, patch: Partial<Question>) =>
    lists && setRows(g, lists[g].map((r, j) => (j === i ? { ...r, ...patch } : r)));
  /** Moves row `from` to position `to` within one kind of work (drag and drop, or arrow keys on the grip). */
  const move = (g: ChecklistGroup, from: number, to: number) => {
    if (!lists || from === to || to < 0 || to >= lists[g].length) return;
    const next = [...lists[g]];
    next.splice(to, 0, ...next.splice(from, 1));
    setRows(g, next);
  };
  /** A blank question after row `at` (-1 = at the end), showing that kind's list. */
  const add = (g: ChecklistGroup, at = -1) => {
    if (!lists) return;
    const next = [...lists[g]];
    next.splice(at < 0 ? next.length : at + 1, 0, blank());
    setRows(g, next);
    setOpenG(g);
  };

  async function save() {
    setBusy(true);
    try {
      await put("/api/v1/pursuits/checklist", { groups: lists });
      toast("Requirement questions saved");
      onClose();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title="Requirement questions" footer={<>
      <Button variant="secondary" onClick={onClose}>Cancel</Button>
      <Button busy={busy} disabled={!lists} onClick={save}>Save</Button>
    </>}>
      <p className="mb-3 text-sm text-muted">
        New enquiries get the list for what the customer wants: fixtures, ATE, or custom solutions (racks, buy and sell, rework, others).
        Enquiries already added keep their questions.
      </p>
      {!lists ? <p className="text-sm text-muted">Loading…</p> : (
        <div className="max-h-[60vh] overflow-auto rounded-md border border-line">
          <table className="w-full min-w-[36rem] text-left text-sm">
            <thead className="sticky top-0 z-10 bg-fixture-soft text-navy">
              <tr>
                <th className="w-14 px-2 py-2 font-semibold">#</th>
                <th className="px-2 py-2 font-semibold">Question to ask the customer</th>
                <th className="w-20 px-2 py-2 text-right font-semibold"><span className="sr-only">Add or delete</span></th>
              </tr>
            </thead>
            {GROUPS.map((g) => {
              const rows = lists[g];
              return (
                <tbody key={g} className="border-t border-line">
                  <tr className="bg-paper">
                    <td colSpan={3} className="px-2 py-1.5">
                      <div className="flex items-center gap-2">
                        <button type="button" aria-expanded={openG === g} onClick={() => setOpenG(openG === g ? null : g)}
                          aria-label={`${openG === g ? "Hide" : "Show"} ${GROUP_LABELS[g]} questions`} title={openG === g ? "Hide questions" : "Show questions"}
                          className="grid size-6 place-items-center rounded border border-line bg-white text-base leading-none font-semibold text-navy hover:bg-fixture-soft">
                          {openG === g ? "−" : "+"}
                        </button>
                        <span className="font-semibold text-navy">{GROUP_LABELS[g]}</span>
                        <span className="text-xs text-muted tabular-nums">{rows.length} question{rows.length === 1 ? "" : "s"}</span>
                        {/* Questions are added with each row's +; an empty list needs a first one. */}
                        {rows.length === 0 && (
                          <button type="button" onClick={() => add(g)} className="ml-auto rounded border border-line bg-white px-2 py-0.5 text-xs font-semibold text-navy hover:bg-fixture-soft">
                            + Add the first question
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                  {openG === g && rows.map((r, i) => (
                    <tr key={i} draggable={grip === `${g}-${i}`}
                      className={`border-t align-top ${drag?.g === g && drag.i === i ? "opacity-40" : ""} ${
                        drag?.g === g && over === i && drag.i !== i ? (drag.i < i ? "border-b-2 border-b-navy" : "border-t-2 border-t-navy") : "border-line"}`}
                      onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", String(i)); setDrag({ g, i }); }}
                      onDragOver={(e) => { if (drag?.g === g) { e.preventDefault(); setOver(i); } }}
                      onDrop={(e) => { e.preventDefault(); if (drag?.g === g) move(g, drag.i, i); }}
                      onDragEnd={() => { setDrag(null); setOver(null); setGrip(null); }}>
                      <td className="px-1 py-1.5">
                        <span className="flex items-center gap-1 pt-1">
                          <button type="button" title="Drag to move (or use the arrow keys)" aria-label={`Move ${GROUP_LABELS[g]} question ${i + 1}: drag, or press up / down`}
                            className="cursor-grab rounded px-0.5 text-muted hover:bg-paper hover:text-navy active:cursor-grabbing"
                            onMouseDown={() => setGrip(`${g}-${i}`)} onMouseUp={() => setGrip(null)}
                            onKeyDown={(e) => {
                              if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); move(g, i, i + (e.key === "ArrowUp" ? -1 : 1)); }
                            }}>
                            <svg viewBox="0 0 24 24" className="size-4" fill="currentColor" aria-hidden="true">
                              <circle cx="9" cy="6" r="1.6" /><circle cx="15" cy="6" r="1.6" /><circle cx="9" cy="12" r="1.6" />
                              <circle cx="15" cy="12" r="1.6" /><circle cx="9" cy="18" r="1.6" /><circle cx="15" cy="18" r="1.6" />
                            </svg>
                          </button>
                          <span className="text-muted tabular-nums">{i + 1}</span>
                        </span>
                      </td>
                      <td className="px-2 py-1.5">
                        <Input aria-label={`${GROUP_LABELS[g]} question ${i + 1}`} className={cell} value={r.q} placeholder="Question"
                          onChange={(e) => edit(g, i, { q: e.target.value })} />
                      </td>
                      <td className="px-2 py-1.5">
                        <div className="flex justify-end gap-1">
                          <button type="button" aria-label={`Add a question below ${GROUP_LABELS[g]} question ${i + 1}`} title="Add a question below"
                            className={`${iconBtn} font-semibold text-navy`} onClick={() => add(g, i)}>+</button>
                          <button type="button" aria-label={`Delete ${GROUP_LABELS[g]} question ${i + 1}`} title="Delete this question"
                            className={`${iconBtn} text-danger hover:bg-danger-soft`} onClick={() => setRows(g, rows.filter((_, j) => j !== i))}>✕</button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              );
            })}
          </table>
        </div>
      )}
    </Modal>
  );
}
