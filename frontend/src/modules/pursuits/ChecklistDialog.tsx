import { useEffect, useState } from "react";
import { Button, Input, Modal, Select, useToast } from "../../components/ui";
import { api, put } from "../../lib/api";
import {
  FILE_KIND_LABELS, GROUP_LABELS, type ChecklistGroup, type FileKind, type PursuitOptions, type Question, type QuestionKind,
} from "./pursuitLogic";

const KIND_LABELS: Record<QuestionKind, string> = { text: "Text", date: "Date", yesno: "Yes / No", choice: "Dropdown" };
const blank = (): Question => ({ key: "", q: "", hint: "", kind: "text", options: [], upload_kind: "" });

/** Admins: the requirement questions new enquiries start with, one list per kind of work. */
export default function ChecklistDialog({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [lists, setLists] = useState<Record<ChecklistGroup, Question[]> | null>(null);
  const [group, setGroup] = useState<ChecklistGroup>("fixture");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<PursuitOptions>("/api/v1/pursuits/options").then((o) => setLists(o.checklist), (e) => toast(e.message));
  }, [toast]);

  const rows = lists?.[group] ?? [];
  const setRows = (next: Question[]) => lists && setLists({ ...lists, [group]: next });
  const edit = (i: number, patch: Partial<Question>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const move = (i: number, by: number) => {
    const j = i + by;
    if (j < 0 || j >= rows.length) return;
    const next = [...rows];
    [next[i], next[j]] = [next[j], next[i]];
    setRows(next);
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
      <div className="mb-3 flex gap-1.5" role="tablist">
        {(Object.keys(GROUP_LABELS) as ChecklistGroup[]).map((g) => (
          <button key={g} type="button" role="tab" aria-selected={group === g} onClick={() => setGroup(g)}
            className={`rounded-full border px-3 py-1 text-sm font-medium ${group === g ? "border-navy bg-navy text-white" : "border-line bg-white text-navy hover:bg-paper"}`}>
            {GROUP_LABELS[g]} <span className="tabular-nums">{lists?.[g].length ?? ""}</span>
          </button>
        ))}
      </div>
      {!lists ? <p className="text-sm text-muted">Loading…</p> : (
        <ol className="max-h-[55vh] space-y-2 overflow-y-auto pr-1">
          {rows.map((r, i) => (
            <li key={i} className="rounded-md border border-line p-2">
              <div className="flex gap-2">
                <span className="pt-2 text-sm text-muted tabular-nums">{i + 1}.</span>
                <div className="grid min-w-0 flex-1 gap-1.5">
                  <Input aria-label={`Question ${i + 1}`} value={r.q} placeholder="Question" onChange={(e) => edit(i, { q: e.target.value })} />
                  <Input aria-label={`Example for question ${i + 1}`} value={r.hint} placeholder="Example shown in the answer box, e.g. Manual"
                    onChange={(e) => edit(i, { hint: e.target.value })} />
                  <div className="flex flex-wrap gap-1.5">
                    <Select aria-label={`Answer type for question ${i + 1}`} className="sm:w-36" value={r.kind}
                      onChange={(e) => edit(i, { kind: e.target.value as QuestionKind })}>
                      {(Object.keys(KIND_LABELS) as QuestionKind[]).map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}
                    </Select>
                    <Select aria-label={`Upload for question ${i + 1}`} className="sm:w-56" value={r.upload_kind}
                      onChange={(e) => edit(i, { upload_kind: e.target.value as "" | FileKind })}>
                      <option value="">No upload</option>
                      {(Object.entries(FILE_KIND_LABELS) as [FileKind, string][]).map(([k, l]) => <option key={k} value={k}>Upload: {l}</option>)}
                    </Select>
                    {r.kind === "choice" && (
                      <Input aria-label={`Choices for question ${i + 1}`} className="min-w-48 flex-1" placeholder="Choices, separated by commas"
                        value={r.options.join(", ")} onChange={(e) => edit(i, { options: e.target.value.split(",").map((x) => x.trimStart()) })} />
                    )}
                  </div>
                </div>
                <div className="flex flex-col gap-1">
                  <button type="button" aria-label={`Move question ${i + 1} up`} className="rounded border border-line px-1.5 text-sm hover:bg-paper" onClick={() => move(i, -1)}>↑</button>
                  <button type="button" aria-label={`Move question ${i + 1} down`} className="rounded border border-line px-1.5 text-sm hover:bg-paper" onClick={() => move(i, 1)}>↓</button>
                  <button type="button" aria-label={`Remove question ${i + 1}`} className="rounded border border-line px-1.5 text-sm text-danger hover:bg-danger-soft"
                    onClick={() => setRows(rows.filter((_, j) => j !== i))}>✕</button>
                </div>
              </div>
            </li>
          ))}
        </ol>
      )}
      {lists && <Button variant="secondary" className="mt-2" onClick={() => setRows([...rows, blank()])}>+ Add a question</Button>}
    </Modal>
  );
}
