import { useEffect, useState } from "react";
import { Button, Modal, Textarea, useToast } from "../../components/ui";
import { api, put } from "../../lib/api";
import type { PursuitOptions } from "./pursuitLogic";

/** Admins: the questions every new enquiry's requirement checklist starts with, one per line. */
export default function ChecklistDialog({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [text, setText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<PursuitOptions>("/api/v1/pursuits/options").then((o) => setText(o.checklist.join("\n")), (e) => toast(e.message));
  }, [toast]);

  async function save() {
    setBusy(true);
    try {
      await put("/api/v1/pursuits/checklist", { questions: (text ?? "").split("\n") });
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
      <Button busy={busy} disabled={text === null} onClick={save}>Save</Button>
    </>}>
      <p className="mb-2 text-sm text-muted">One question per line. New enquiries start with these; enquiries already added keep theirs.</p>
      <Textarea aria-label="Questions, one per line" rows={14} value={text ?? "Loading…"} disabled={text === null}
        onChange={(e) => setText(e.target.value)} />
    </Modal>
  );
}
