import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Button, EmptyState, ErrorNote, Field, Input, Modal, PageHeader, Select, Spinner, Textarea, useToast } from "../../components/ui";
import { api, downloadFile, post, put, uploadFile } from "../../lib/api";
import { useLoad } from "../../lib/useLoad";
import { dmy } from "../people/peopleLogic";
import { PhotoCell } from "./ItemPhotos";
import { listQuery, qtyText, STATE_LABELS, STATE_STYLES, type StockItem } from "./invLogic";
import MoveDialog, { type InvOptions } from "./MoveDialog";

const STATES: [string, string][] = [["", "All items"], ["attention", "Needs buying"], ["low", "Running low"], ["out", "Out of stock"], ["inactive", "Inactive"]];

export default function Inventory() {
  const navigate = useNavigate();
  const toast = useToast();
  const [state, setState] = useState("");
  const [category, setCategory] = useState("");
  const [search, setSearch] = useState("");
  const [version, setVersion] = useState(0);
  const [editing, setEditing] = useState<StockItem | "new" | null>(null);
  const [moving, setMoving] = useState<StockItem | null>(null);
  const [importing, setImporting] = useState(false);
  const { data: opts } = useLoad(() => api<InvOptions>("/api/v1/inventory/options"), [version]);
  const { data: all, error } = useLoad(() => api<StockItem[]>("/api/v1/inventory/items"), [version]);
  const query = listQuery(state, category, search);
  const { data, error: listError } = useLoad(() => api<StockItem[]>(`/api/v1/inventory/items?${query}`), [query, version]);
  const box = useFitToScreen(!!data?.length);
  const [downloading, setDownloading] = useState(false);
  const filtered = !!(state || category || search.trim());
  const changed = () => setVersion((v) => v + 1);
  if (error || listError) return <ErrorNote message={error || listError} />;
  const low = (all ?? []).filter((i) => i.state === "low").length;
  const out = (all ?? []).filter((i) => i.state === "out").length;

  return (
    <>
      <PageHeader title="Inventory" actions={<>
        <Button variant="secondary" onClick={() => setImporting(true)}>Upload from Excel</Button>
        <Button onClick={() => setEditing("new")}>New item</Button>
      </>}>
        <p className="text-muted">
          {all ? <><b className="text-ink">{all.length}</b> items · <b className={low ? "text-draft" : "text-ink"}>{low}</b> running low ·{" "}
            <b className={out ? "text-danger" : "text-ink"}>{out}</b> out of stock</> : "Stock on hand"}.
          {" "}Goods received on vendor POs add stock; outward delivery challans take it out.
        </p>
      </PageHeader>

      <div className="mb-3 flex flex-wrap items-end gap-2">
        <div className="w-44"><Select aria-label="Show" value={state} onChange={(e) => setState(e.target.value)}>
          {STATES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></div>
        <div className="w-48"><Select aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">All categories</option>{(opts?.categories ?? []).map((c) => <option key={c} value={c}>{c}</option>)}</Select></div>
        <div className="w-64"><Input type="search" placeholder="Search code, name, part no…" aria-label="Search" value={search}
          onChange={(e) => setSearch(e.target.value)} /></div>
        <div className="ml-auto flex items-center gap-3">
          {data && <span className="text-sm text-muted">{data.length} {data.length === 1 ? "item" : "items"} shown</span>}
          <Button variant="secondary" busy={downloading} disabled={!data?.length} title="Download the items shown, as chosen above, as Excel"
            onClick={async () => {
              setDownloading(true);
              try { await downloadFile(`/api/v1/inventory/export.xlsx?${query}`); } catch (e) { toast((e as Error).message, "error"); } finally { setDownloading(false); }
            }}>{filtered ? "Download these items" : "Download stock"} (Excel)</Button>
        </div>
      </div>

      {!data ? <Spinner /> : data.length === 0 ? (
        <EmptyState title={all?.length ? "No items match" : "No stock items yet"}
          body={all?.length ? "Change the filters above." : "Add items one by one, or upload your stock list from Excel (download the template from the upload window)."}
          action={all?.length ? undefined : <Button onClick={() => setImporting(true)}>Upload from Excel</Button>} />
      ) : (
        <div ref={box} className="overflow-auto rounded-lg border border-line bg-white">
          <table className="w-full min-w-[68rem] text-left text-sm">
            <thead className="sticky top-0 z-10 bg-paper text-muted shadow-[0_1px_0_var(--color-line)]"><tr className="whitespace-nowrap">
              <th className="w-14 px-3 py-2 font-medium"><span className="sr-only">Photo</span></th>
              <th className="px-3 py-2 font-medium">Item code</th><th className="px-3 py-2 font-medium">Item</th>
              <th className="px-3 py-2 font-medium">Part no</th><th className="px-3 py-2 font-medium">Category</th>
              <th className="px-3 py-2 font-medium">Location</th><th className="px-3 py-2 text-right font-medium">In stock</th>
              <th className="px-3 py-2 text-right font-medium">Minimum</th><th className="px-3 py-2 font-medium">State</th>
              <th className="px-3 py-2 font-medium">Last movement</th><th className="px-3 py-2" />
            </tr></thead>
            <tbody>
              {data.map((i) => (
                <tr key={i.id} className="cursor-pointer border-b border-line last:border-0 hover:bg-paper/60" onClick={() => navigate(`/inventory/${i.id}`)}>
                  <td className="px-3 py-1.5" onClick={(e) => e.stopPropagation()}><PhotoCell item={i} onChanged={changed} /></td>
                  <td className="whitespace-nowrap px-3 py-2 font-mono text-xs text-muted">{i.code || "—"}</td>
                  <td className="px-3 py-2">
                    <Link to={`/inventory/${i.id}`} className="font-medium text-ink hover:underline" onClick={(e) => e.stopPropagation()}>{i.name}</Link>
                  </td>
                  <td className="px-3 py-2">{i.part_no || <span className="text-muted">—</span>}</td>
                  <td className="px-3 py-2">{i.category || <span className="text-muted">—</span>}</td>
                  <td className="px-3 py-2">{i.location || <span className="text-muted">—</span>}</td>
                  <td className="px-3 py-2 text-right font-semibold tabular-nums">{qtyText(i.on_hand)} <span className="font-normal text-muted">{i.unit}</span></td>
                  <td className="px-3 py-2 text-right tabular-nums text-muted">{i.min_qty ? qtyText(i.min_qty) : "—"}</td>
                  <td className="whitespace-nowrap px-3 py-2">{i.active ? <span className={`rounded px-2 py-0.5 text-xs font-semibold ${STATE_STYLES[i.state]}`}>{STATE_LABELS[i.state]}</span>
                    : <span className="rounded bg-paper px-2 py-0.5 text-xs font-semibold text-muted">Inactive</span>}</td>
                  <td className="px-3 py-2 text-muted">{i.last_move ? dmy(i.last_move) : "—"}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right" onClick={(e) => e.stopPropagation()}>
                    <Button variant="secondary" onClick={() => setMoving(i)}>Stock in / out</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && <ItemDialog item={editing === "new" ? null : editing} categories={opts?.categories ?? []}
        onClose={() => setEditing(null)} onSaved={(id) => { setEditing(null); if (editing === "new") navigate(`/inventory/${id}`); else changed(); }} />}
      {moving && opts && <MoveDialog item={moving} options={opts} onClose={() => setMoving(null)} onSaved={() => { setMoving(null); changed(); }} />}
      {importing && <ImportDialog onClose={() => setImporting(false)} onDone={() => { setImporting(false); changed(); }} />}
    </>
  );
}

/** Size the list to the window: it scrolls inside, under a fixed heading, instead of running down the page. */
function useFitToScreen(ready: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      const top = el.getBoundingClientRect().top + window.scrollY;
      const below = window.innerWidth < 768 ? 88 : 24;  // phone tabs at the foot of the screen
      el.style.maxHeight = `${Math.max(320, window.innerHeight - top - below)}px`;
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [ready]);
  return ref;
}

export function ItemDialog({ item, categories, onClose, onSaved }:
  { item: StockItem | null; categories: string[]; onClose: () => void; onSaved: (id: string) => void }) {
  const toast = useToast();
  const [f, setF] = useState({ code: item?.code ?? "", name: item?.name ?? "", part_no: item?.part_no ?? "", unit: item?.unit ?? "Nos", category: item?.category ?? "",
    location: item?.location ?? "", min_qty: item?.min_qty ? String(item.min_qty) : "", notes: item?.notes ?? "", active: item?.active ?? true });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<typeof f>) => setF({ ...f, ...patch });

  async function save() {
    setBusy(true);
    setError("");
    try {
      const body = { ...f, min_qty: f.min_qty.trim() ? Number(f.min_qty) : 0 };
      const saved = item ? await put<StockItem>(`/api/v1/inventory/items/${item.id}`, body) : await post<StockItem>("/api/v1/inventory/items", body);
      toast(item ? "Item saved" : "Item added");
      onSaved(saved.id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={item ? `Edit ${item.name}` : "New stock item"}>
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
          <Field label="Code (optional)">{(fid) => <Input id={fid} value={f.code} onChange={(e) => set({ code: e.target.value })} />}</Field>
          <Field label="Item name">{(fid) => <Input id={fid} value={f.name} autoFocus={!item} placeholder="e.g. M6×20 SS hex bolt" onChange={(e) => set({ name: e.target.value })} />}</Field>
        </div>
        <Field label="Part no / make (optional)">{(fid) => <Input id={fid} value={f.part_no} placeholder="e.g. 912-M6x20 / Unbrako" onChange={(e) => set({ part_no: e.target.value })} />}</Field>
        <div className="grid gap-3 sm:grid-cols-4">
          <Field label="Unit">{(fid) => <Input id={fid} value={f.unit} list="inv-units" onChange={(e) => set({ unit: e.target.value })} />}</Field>
          <Field label="Category">{(fid) => <Input id={fid} value={f.category} list="inv-cats" onChange={(e) => set({ category: e.target.value })} />}</Field>
          <Field label="Location">{(fid) => <Input id={fid} value={f.location} placeholder="Rack / bin" onChange={(e) => set({ location: e.target.value })} />}</Field>
          <Field label="Minimum qty" hint="Flagged when stock falls below">{(fid) => <Input id={fid} inputMode="decimal" value={f.min_qty} placeholder="0" onChange={(e) => set({ min_qty: e.target.value })} />}</Field>
        </div>
        <datalist id="inv-units">{["Nos", "Set", "Box", "Pack", "Kg", "Mtr", "Sheet", "Roll", "Ltr", "Pair"].map((u) => <option key={u} value={u} />)}</datalist>
        <datalist id="inv-cats">{categories.map((c) => <option key={c} value={c} />)}</datalist>
        <Field label="Notes (optional)">{(fid) => <Textarea id={fid} rows={2} value={f.notes} onChange={(e) => set({ notes: e.target.value })} />}</Field>
        {item && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.active} onChange={(e) => set({ active: e.target.checked })} />
          Active (untick to hide an item no longer stocked)</label>}
        {error && <ErrorNote message={error} />}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button busy={busy} disabled={!f.name.trim()} onClick={save}>{item ? "Save" : "Add item"}</Button>
        </div>
      </div>
    </Modal>
  );
}

interface ReadRow { row: number; name: string; code?: string; part_no?: string; unit?: string; category?: string; location?: string; min_qty?: number; stock?: number; notes?: string; problems: string[] }

function ImportDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<ReadRow[] | null>(null);
  const [setStock, setSetStock] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function read(file: File) {
    setError("");
    setBusy(true);
    try {
      setRows(await uploadFile<ReadRow[]>("/api/v1/inventory/import/read", file));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    if (!rows) return;
    setBusy(true);
    try {
      const r = await post<{ added: number; updated: number; adjusted: number; skipped: string[] }>("/api/v1/inventory/import/save", { rows, set_stock: setStock });
      toast(`${r.added} added, ${r.updated} updated${r.adjusted ? `, ${r.adjusted} stock counts set` : ""}${r.skipped.length ? `, ${r.skipped.length} skipped` : ""}`);
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const bad = rows?.filter((r) => r.problems.length) ?? [];

  return (
    <Modal open onClose={onClose} title="Upload stock items from Excel">
      <div className="space-y-3 text-sm">
        <p className="text-muted">Any sheet with an <b>Item name</b> column works; Code, Unit, Category, Location, Minimum qty and Stock are read when present.
          Items are matched by code, then by name. <button type="button" className="font-medium text-navy hover:underline"
            onClick={() => downloadFile("/api/v1/inventory/template.xlsx")}>Download the template</button></p>
        <input ref={fileRef} type="file" accept=".xlsx,.xlsm,.csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) read(f); e.target.value = ""; }} />
        <Button variant="secondary" busy={busy && !rows} onClick={() => fileRef.current?.click()}>{rows ? "Choose another file" : "Choose file"}</Button>
        {rows && (
          <>
            <p><b>{rows.length}</b> items read{bad.length ? <>, <b className="text-danger">{bad.length}</b> with problems (skipped)</> : ""}.</p>
            <div className="max-h-64 overflow-y-auto rounded border border-line">
              <table className="w-full text-left">
                <thead className="sticky top-0 bg-paper text-muted"><tr><th className="px-2 py-1 font-medium">Row</th><th className="px-2 py-1 font-medium">Item</th>
                  <th className="px-2 py-1 font-medium">Unit</th><th className="px-2 py-1 text-right font-medium">Min</th><th className="px-2 py-1 text-right font-medium">Stock</th></tr></thead>
                <tbody>{rows.map((r) => (
                  <tr key={r.row} className="border-t border-line">
                    <td className="px-2 py-1 text-muted">{r.row}</td>
                    <td className="px-2 py-1">{r.code ? <span className="text-muted">{r.code} · </span> : null}{r.name}{r.part_no ? <span className="text-muted"> · {r.part_no}</span> : null}
                      {r.problems.length > 0 && <span className="block text-xs text-danger">{r.problems.join("; ")}</span>}</td>
                    <td className="px-2 py-1">{r.unit || "—"}</td>
                    <td className="px-2 py-1 text-right tabular-nums">{r.min_qty ?? "—"}</td>
                    <td className="px-2 py-1 text-right tabular-nums">{r.stock ?? "—"}</td>
                  </tr>))}</tbody>
              </table>
            </div>
            <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5" checked={setStock} onChange={(e) => setSetStock(e.target.checked)} />
              <span>Set saved items' stock to the Stock column (a stock-take). New items always start with it as opening stock.</span></label>
          </>
        )}
        {error && <ErrorNote message={error} />}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button busy={busy && !!rows} disabled={!rows || rows.length === bad.length} onClick={save}>Save items</Button>
        </div>
      </div>
    </Modal>
  );
}
