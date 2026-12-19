import { useEffect, useState } from "react";
import { Button, Modal, Textarea, useToast } from "../../components/ui";
import { api, put } from "../../lib/api";
import type { PursuitOptions } from "./pursuitLogic";

/** Admins: extra names offered under "Handled from ETS", besides the People list, one per line. */
export default function HandlersDialog({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [text, setText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<PursuitOptions>("/api/v1/pursuits/options").then((o) => setText((o.handlers ?? []).join("\n")), (e) => toast(e.message));
  }, [toast]);

  async function save() {
    setBusy(true);
    try {
      await put("/api/v1/pursuits/handlers", { names: (text ?? "").split("\n") });
      toast("Names saved");
      onClose();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title="Handled from ETS names" footer={<>
      <Button variant="secondary" onClick={onClose}>Cancel</Button>
      <Button busy={busy} disabled={text === null} onClick={save}>Save</Button>
    </>}>
      <p className="mb-2 text-sm text-muted">One name per line. These show under Handled from ETS along with everyone in the People list.</p>
      <Textarea aria-label="Names, one per line" rows={8} value={text ?? "Loading…"} disabled={text === null}
        onChange={(e) => setText(e.target.value)} />
    </Modal>
  );
}
