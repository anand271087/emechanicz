import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Button, ErrorNote, Input, PageHeader, Panel, Select, Spinner, useToast } from "../../components/ui";
import { api, put } from "../../lib/api";
import { useLoad } from "../../lib/useLoad";
import { dmy } from "../people/peopleLogic";
import { MFG } from "./Jobs";
import { COUNT_EVERY_DAYS, countDue, forMachine, MACHINES, stockText, type Machine, type MfgMaterial, type MfgMe } from "./mfgLogic";

type Mode = "view" | "edit" | "count";

/** The boards and bars people pick when they raise a CNC or lathe job, with the quantity on hand. The manufacturing
 * team keeps the list; the inventory lead counts the stock every week. */
export default function Materials() {
  const { data: me, error, setData } = useLoad(() => api<MfgMe>(`${MFG}/me`), []);
  const [mode, setMode] = useState<Mode>("view");
  const [params, setParams] = useSearchParams();
  const tab: Machine = params.get("machine") === "lathe" ? "lathe" : "cnc";
  if (error) return <ErrorNote message={error} />;
  if (!me) return <Spinner />;
  const saved = (materials: MfgMaterial[]) => { setData({ ...me, materials }); setMode("view"); };
  const list = forMachine(me.materials, tab);
  const due = list.filter((m) => countDue(m, me.today)).length;

  return (
    <>
      <PageHeader title="Materials" actions={mode === "view" && <>
        {me.can_count && list.length > 0 && <Button onClick={() => setMode("count")}>Update stock count</Button>}
        {me.can_manage && <Button variant="secondary" onClick={() => setMode("edit")}>Edit list</Button>}
      </>}>
        <p className="text-muted">Boards for the CNC and bars for the Lathe: name, grade or part number, the stock size we keep and the
          quantity available. A new job suggests its own machine's list. The inventory lead updates the quantities every week.</p>
      </PageHeader>
      <div className="mb-4 flex border-b border-line" role="tablist" aria-label="Machine">
        {(["cnc", "lathe"] as const).map((k) => (
          <button key={k} role="tab" aria-selected={tab === k} type="button" disabled={mode !== "view"}
            onClick={() => setParams(k === "cnc" ? {} : { machine: k }, { replace: true })}
            className={`-mb-px border-b-2 px-5 py-2 text-sm font-semibold disabled:opacity-50 ${tab === k ? "border-navy text-navy" : "border-transparent text-muted hover:text-navy"}`}>
            {MACHINES[k]} <span className="font-normal text-muted">({forMachine(me.materials, k).length})</span>
          </button>
        ))}
      </div>
      {mode === "edit" && <Editor all={me.materials} tab={tab} onSaved={saved} onCancel={() => setMode("view")} />}
      {mode === "count" && <Count list={list} onSaved={saved} onCancel={() => setMode("view")} />}
      {mode === "view" && (
        <Panel title={`${list.length} ${MACHINES[tab]} materials`} actions={list.length > 0 && (due > 0
          ? <span className="text-sm font-semibold text-draft">⚠ {due} {due === 1 ? "count is" : "counts are"} more than a week old</span>
          : <span className="text-sm text-muted">All counted this week</span>)}>
          {list.length === 0 ? <p className="text-sm text-muted">No {MACHINES[tab]} materials listed yet.</p> : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-line text-xs text-muted">
                  <tr><th className="py-2 pr-3 font-medium">Name</th><th className="py-2 pr-3 font-medium">Grade / part no</th>
                    <th className="py-2 pr-3 font-medium">Size</th><th className="py-2 pr-3 text-right font-medium">Available qty</th>
                    <th className="py-2 font-medium">As of</th></tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {list.map((m) => (
                    <tr key={`${m.name}|${m.grade}`}>
                      <td className="py-2 pr-3 font-medium">{m.name}{!m.machine && <span className="ml-2 rounded bg-paper px-1.5 text-xs font-normal text-muted">both machines</span>}</td>
                      <td className="py-2 pr-3">{m.grade || <span className="text-muted">—</span>}</td>
                      <td className="whitespace-nowrap py-2 pr-3 tabular-nums">{m.size || <span className="text-muted">—</span>}</td>
                      <td className="whitespace-nowrap py-2 pr-3 text-right font-semibold tabular-nums text-navy">{stockText(m) || <span className="font-normal text-muted">—</span>}</td>
                      <td className="whitespace-nowrap py-2">
                        {m.counted_on ? <>{dmy(m.counted_on)}{m.counted_by && <span className="text-xs text-muted"> · {m.counted_by}</span>}</>
                          : <span className="text-muted">Not counted yet</span>}
                        {countDue(m, me.today) &&
                          <span className="ml-2 rounded bg-draft-soft px-1.5 py-0.5 text-xs font-semibold text-draft">Update due</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}
    </>
  );
}

/** The inventory lead's weekly count: the quantity on hand of each material. Rows left blank keep their last count. */
function Count({ list, onSaved, onCancel }: { list: MfgMaterial[]; onSaved: (l: MfgMaterial[]) => void; onCancel: () => void }) {
  const toast = useToast();
  const [rows, setRows] = useState(list.map((m) => ({ qty: m.qty == null ? "" : String(m.qty), unit: m.unit || "Nos" })));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const setRow = (i: number, p: Partial<(typeof rows)[number]>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));

  async function save() {
    const counts = list.flatMap((m, i) => rows[i].qty.trim() === "" ? [] : [{ name: m.name, grade: m.grade, qty: Number(rows[i].qty), unit: rows[i].unit }]);
    if (counts.length === 0) { setError("Enter the quantity available for at least one material."); return; }
    if (counts.some((c) => !(c.qty >= 0))) { setError("Quantities must be numbers, 0 or more."); return; }
    setBusy(true);
    setError("");
    try {
      const saved = await put<MfgMaterial[]>(`${MFG}/materials/stock`, { counts });
      toast(`Stock count saved for ${counts.length} ${counts.length === 1 ? "material" : "materials"}`);
      onSaved(saved);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title="Update stock count" actions={<div className="flex gap-2">
      <Button variant="secondary" onClick={onCancel}>Cancel</Button>
      <Button busy={busy} onClick={save}>Save count</Button></div>}>
      <p className="mb-3 text-sm text-muted">Count what's on the rack and enter the quantity available. Saving dates every filled row today
        (counts are due every {COUNT_EVERY_DAYS} days); a row left blank keeps its last count.</p>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-line text-xs text-muted">
            <tr><th className="py-2 pr-3 font-medium">Material</th><th className="py-2 pr-3 font-medium">Size</th>
              <th className="py-2 pr-3 font-medium">Last count</th><th className="w-32 py-2 pr-3 font-medium">Available qty</th>
              <th className="w-28 py-2 font-medium">Unit</th></tr>
          </thead>
          <tbody className="divide-y divide-line">
            {list.map((m, i) => (
              <tr key={`${m.name}|${m.grade}`}>
                <td className="py-1.5 pr-3"><span className="font-medium">{m.name}</span>
                  {m.grade && <span className="block text-xs text-muted">{m.grade}</span>}</td>
                <td className="whitespace-nowrap py-1.5 pr-3 text-muted">{m.size || "—"}</td>
                <td className="whitespace-nowrap py-1.5 pr-3 text-muted">{m.counted_on ? `${stockText(m)} on ${dmy(m.counted_on)}` : "Never"}</td>
                <td className="py-1.5 pr-3"><Input aria-label={`Available quantity of ${m.name} ${m.grade}`.trim()} inputMode="decimal"
                  value={rows[i].qty} onChange={(e) => setRow(i, { qty: e.target.value })} /></td>
                <td className="py-1.5"><Input aria-label={`Unit for ${m.name} ${m.grade}`.trim()} value={rows[i].unit} list="mfg-units"
                  onChange={(e) => setRow(i, { unit: e.target.value })} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <datalist id="mfg-units">{["Nos", "Sheets", "Bars", "Kg", "Metres"].map((u) => <option key={u} value={u} />)}</datalist>
      {error && <div className="mt-3"><ErrorNote message={error} /></div>}
    </Panel>
  );
}

type Row = MfgMaterial & { qtyText: string };
const blank = (machine: Machine): Row => ({ name: "", grade: "", size: "", qtyText: "", unit: "Nos", machine });

/** The manufacturing team's list: name, grade / part no, stock size and quantity. A new or changed quantity is dated
 * today; an unchanged one keeps its last count. */
function Editor({ all, tab, onSaved, onCancel }: { all: MfgMaterial[]; tab: Machine; onSaved: (l: MfgMaterial[]) => void; onCancel: () => void }) {
  const list = forMachine(all, tab);
  const others = all.filter((m) => !list.includes(m));  // the other machine's list is saved back unchanged
  const toast = useToast();
  const [rows, setRows] = useState<Row[]>(list.length
    ? list.map((m) => ({ ...blank(tab), ...m, machine: m.machine ?? null, unit: m.unit || "Nos", qtyText: m.qty == null ? "" : String(m.qty) })) : [blank(tab)]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const setRow = (i: number, p: Partial<Row>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));

  async function save() {
    const named = rows.filter((r) => r.name.trim());
    const bad = named.find((r) => r.qtyText.trim() !== "" && !(Number(r.qtyText) >= 0));
    if (bad) { setError(`The quantity of ${bad.name} must be a number, 0 or more.`); return; }
    setBusy(true);
    setError("");
    try {
      const materials = [...others.map((m) => ({ name: m.name, grade: m.grade, size: m.size, ...(m.shape ? { shape: m.shape } : {}),
        machine: m.machine ?? null, qty: null, unit: m.unit ?? "" })),
      ...named.map((r) => ({ name: r.name, grade: r.grade, size: r.size, ...(r.shape ? { shape: r.shape } : {}), machine: r.machine ?? null,
        qty: r.qtyText.trim() === "" ? null : Number(r.qtyText), unit: r.unit ?? "" }))];
      const saved = await put<MfgMaterial[]>(`${MFG}/materials`, { materials });
      toast("Materials list saved");
      onSaved(saved);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title={`Edit the ${MACHINES[tab]} list`} actions={<div className="flex gap-2">
      <Button variant="secondary" onClick={onCancel}>Cancel</Button>
      <Button busy={busy} onClick={save}>Save list</Button></div>}>
      <p className="mb-3 text-sm text-muted">A quantity you enter or change here is saved as a count made today; leave it blank if it hasn't been counted.</p>
      <div className="max-w-5xl space-y-1.5">
        <div className="flex gap-2 text-xs font-medium text-muted"><span className="flex-[3]">Name</span><span className="flex-[2]">Grade / part no</span>
          <span className="flex-[2]">Size</span><span className="w-24">Qty</span><span className="w-24">Unit</span><span className="w-28">Machine</span><span className="w-8" /></div>
        {rows.map((r, i) => (
          <div key={i} className="flex gap-2">
            <div className="min-w-0 flex-[3]">
              <Input aria-label={`Material ${i + 1}`} value={r.name} placeholder="e.g. Bakelite board" onChange={(e) => setRow(i, { name: e.target.value })} />
            </div>
            <div className="min-w-0 flex-[2]">
              <Input aria-label={`Grade or part no of material ${i + 1}`} value={r.grade} placeholder="e.g. 6061-T6" onChange={(e) => setRow(i, { grade: e.target.value })} />
            </div>
            <div className="min-w-0 flex-[2]">
              <Input aria-label={`Size of material ${i + 1}`} value={r.size} placeholder="e.g. 1220 × 2440 × 10 mm" onChange={(e) => setRow(i, { size: e.target.value })} />
            </div>
            <div className="w-24 shrink-0">
              <Input aria-label={`Quantity of material ${i + 1}`} inputMode="decimal" value={r.qtyText} placeholder="—" onChange={(e) => setRow(i, { qtyText: e.target.value })} />
            </div>
            <div className="w-24 shrink-0">
              <Input aria-label={`Unit of material ${i + 1}`} value={r.unit ?? ""} list="mfg-units" onChange={(e) => setRow(i, { unit: e.target.value })} />
            </div>
            <div className="w-28 shrink-0">
              <Select aria-label={`Machine for material ${i + 1}`} value={r.machine ?? ""} onChange={(e) => setRow(i, { machine: (e.target.value || null) as Machine | null })}>
                <option value="cnc">CNC</option><option value="lathe">Lathe</option><option value="">Both</option>
              </Select>
            </div>
            <button type="button" aria-label={`Remove ${r.name || `material ${i + 1}`}`} className="w-8 text-lg text-muted hover:text-danger"
              onClick={() => setRows(rows.filter((_, j) => j !== i))}>×</button>
          </div>
        ))}
        <Button variant="secondary" onClick={() => setRows([...rows, blank(tab)])}>Add material</Button>
        <datalist id="mfg-units">{["Nos", "Sheets", "Bars", "Kg", "Metres"].map((u) => <option key={u} value={u} />)}</datalist>
        {error && <ErrorNote message={error} />}
      </div>
    </Panel>
  );
}
