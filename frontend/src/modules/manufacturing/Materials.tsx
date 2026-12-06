import { useState } from "react";
import { Button, ErrorNote, Input, PageHeader, Panel, Select, Spinner, useToast } from "../../components/ui";
import { api, put } from "../../lib/api";
import { useLoad } from "../../lib/useLoad";
import { MFG } from "./Jobs";
import { SHAPES, type MfgMaterial, type MfgMe } from "./mfgLogic";

/** The boards and bars people pick when they raise a CNC or lathe job; the manufacturing team keeps the list. */
export default function Materials() {
  const { data: me, error, setData } = useLoad(() => api<MfgMe>(`${MFG}/me`), []);
  if (error) return <ErrorNote message={error} />;
  if (!me) return <Spinner />;
  return (
    <>
      <PageHeader title="Materials">
        <p className="text-muted">Boards and bars used on the CNC and Lathe, with their grade or part number and the stock size we keep. People pick from this list when they raise a job, then give the size to cut in mm:
          a plate / board is length × width × thickness, a rod / bar is diameter × length.</p>
      </PageHeader>
      {me.can_manage
        ? <Editor key={JSON.stringify(me.materials)} list={me.materials} onSaved={(materials) => setData({ ...me, materials })} />
        : <ReadOnly list={me.materials} />}
    </>
  );
}

function ReadOnly({ list }: { list: MfgMaterial[] }) {
  return (
    <Panel title={`${list.length} materials`}>
      {list.length === 0 ? <p className="text-sm text-muted">No materials listed yet.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-line text-xs text-muted">
              <tr><th className="py-2 pr-3 font-medium">Name</th><th className="py-2 pr-3 font-medium">Grade / part no</th>
                <th className="py-2 pr-3 font-medium">Size</th><th className="py-2 font-medium">Shape</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {list.map((m) => (
                <tr key={`${m.name}|${m.grade}`}>
                  <td className="py-2 pr-3 font-medium">{m.name}</td><td className="py-2 pr-3">{m.grade || "—"}</td>
                  <td className="py-2 pr-3 tabular-nums">{m.size || "—"}</td><td className="py-2 text-muted">{SHAPES[m.shape]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

const BLANK: MfgMaterial = { name: "", grade: "", size: "", shape: "plate" };

function Editor({ list, onSaved }: { list: MfgMaterial[]; onSaved: (l: MfgMaterial[]) => void }) {
  const toast = useToast();
  const [rows, setRows] = useState<MfgMaterial[]>(list.length ? list.map((m) => ({ ...BLANK, ...m })) : [BLANK]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const setRow = (i: number, p: Partial<MfgMaterial>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const changed = JSON.stringify(rows.filter((r) => r.name.trim())) !== JSON.stringify(list.map((m) => ({ ...BLANK, ...m })));

  async function save() {
    setBusy(true);
    setError("");
    try {
      const saved = await put<MfgMaterial[]>(`${MFG}/materials`, { materials: rows.filter((r) => r.name.trim()) });
      toast("Materials list saved");
      onSaved(saved);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title={`${rows.filter((r) => r.name.trim()).length} materials`} actions={
      <Button busy={busy} disabled={!changed} onClick={save}>{changed ? "Save list" : "Saved"}</Button>}>
      <div className="max-w-5xl space-y-1.5">
        <div className="flex gap-2 text-xs font-medium text-muted"><span className="flex-[3]">Name</span><span className="flex-[2]">Grade / part no</span>
          <span className="flex-[2]">Size</span><span className="w-40">Shape</span><span className="w-8" /></div>
        {rows.map((r, i) => (
          <div key={i} className="flex gap-2">
            <div className="min-w-0 flex-[3]">
              <Input aria-label={`Material ${i + 1}`} value={r.name} placeholder="e.g. Bakelite board" onChange={(e) => setRow(i, { name: e.target.value })} />
            </div>
            <div className="min-w-0 flex-[2]">
              <Input aria-label={`Grade or part no of material ${i + 1}`} value={r.grade} placeholder="e.g. 6061-T6" onChange={(e) => setRow(i, { grade: e.target.value })} />
            </div>
            <div className="min-w-0 flex-[2]">
              <Input aria-label={`Size of material ${i + 1}`} value={r.size} placeholder={r.shape === "rod" ? "e.g. Ø50 × 3000 mm" : "e.g. 1220 × 2440 × 10 mm"}
                onChange={(e) => setRow(i, { size: e.target.value })} />
            </div>
            <div className="w-40 shrink-0">
              <Select aria-label={`Shape of material ${i + 1}`} value={r.shape} onChange={(e) => setRow(i, { shape: e.target.value as MfgMaterial["shape"] })}>
                <option value="plate">Plate / board</option><option value="rod">Rod / bar</option>
              </Select>
            </div>
            <button type="button" aria-label={`Remove ${r.name || `material ${i + 1}`}`} className="w-8 text-lg text-muted hover:text-danger"
              onClick={() => setRows(rows.filter((_, j) => j !== i))}>×</button>
          </div>
        ))}
        <Button variant="secondary" onClick={() => setRows([...rows, BLANK])}>Add material</Button>
        {error && <ErrorNote message={error} />}
      </div>
    </Panel>
  );
}
