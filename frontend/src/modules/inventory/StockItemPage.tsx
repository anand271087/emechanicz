import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Button, ErrorNote, PageHeader, Panel, Spinner, useToast } from "../../components/ui";
import { api, del } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useLoad } from "../../lib/useLoad";
import { dmy } from "../people/peopleLogic";
import { canOpen, MODULES } from "../registry";
import { ItemDialog } from "./Inventory";
import { PhotosPanel } from "./ItemPhotos";
import { qtyText, signed, STATE_LABELS, STATE_STYLES, type ManualKind, type StockItemDetail, type StockMove } from "./invLogic";
import MoveDialog, { type InvOptions } from "./MoveDialog";

export default function StockItemPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { isAdmin, modules, session } = useAuth();
  const [version, setVersion] = useState(0);
  const [moving, setMoving] = useState<ManualKind | null>(null);
  const [editing, setEditing] = useState(false);
  const { data: item, error } = useLoad(() => api<StockItemDetail>(`/api/v1/inventory/items/${id}`), [id, version]);
  const { data: opts } = useLoad(() => api<InvOptions>("/api/v1/inventory/options"), []);
  const can = (path: string) => { const m = MODULES.find((x) => x.path === path); return !!m && canOpen(m, isAdmin, modules); };
  if (error) return <ErrorNote message={error} />;
  if (!item) return <Spinner />;
  const changed = () => setVersion((v) => v + 1);
  const me = session?.user.id;

  async function removeMove(m: StockMove) {
    if (!window.confirm(`Delete this ${m.kind_label.toLowerCase()} of ${qtyText(Math.abs(m.qty))} ${item!.unit}?`)) return;
    try {
      await del(`/api/v1/inventory/moves/${m.id}`);
      toast("Movement deleted");
      changed();
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }
  async function removeItem() {
    if (!window.confirm(`Delete ${item!.name}?`)) return;
    try {
      await del(`/api/v1/inventory/items/${item!.id}`);
      toast("Item deleted");
      navigate("/inventory");
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }

  return (
    <>
      <Link to="/inventory" className="text-sm font-medium text-navy hover:underline">← Inventory</Link>
      <PageHeader title={item.name} actions={<>
        <Button variant="secondary" onClick={() => setEditing(true)}>Edit item</Button>
        {item.moves.length === 0 && <Button variant="secondary" onClick={removeItem}>Delete</Button>}
        <Button variant="secondary" onClick={() => setMoving("in")}>Stock in</Button>
        <Button onClick={() => setMoving("issue")}>Issue</Button>
      </>}>
        <p className="text-muted">{[item.code, item.part_no && `Part no ${item.part_no}`, item.category, item.location && `Location ${item.location}`].filter(Boolean).join(" · ") || "No code or location yet"}</p>
      </PageHeader>

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-lg border border-line bg-white px-4 py-3">
          <p className="text-sm font-medium text-muted">In stock</p>
          <p className="text-3xl font-bold text-navy tabular-nums">{qtyText(item.on_hand)} <span className="text-base font-medium text-muted">{item.unit}</span></p>
          {item.active ? <span className={`rounded px-2 py-0.5 text-xs font-semibold ${STATE_STYLES[item.state]}`}>{STATE_LABELS[item.state]}</span>
            : <span className="rounded bg-paper px-2 py-0.5 text-xs font-semibold text-muted">Inactive</span>}
        </div>
        <div className="rounded-lg border border-line bg-white px-4 py-3">
          <p className="text-sm font-medium text-muted">Minimum</p>
          <p className="text-3xl font-bold text-navy tabular-nums">{item.min_qty ? qtyText(item.min_qty) : "—"}</p>
          <p className="text-xs text-muted">{item.min_qty ? "Flagged below this" : "No minimum set"}</p>
        </div>
        <div className="col-span-2 flex flex-wrap items-center gap-2 rounded-lg border border-line bg-white px-4 py-3">
          <span className="text-sm text-muted">Also:</span>
          <Button variant="secondary" onClick={() => setMoving("return")}>Return from project</Button>
          <Button variant="secondary" onClick={() => setMoving("adjust")}>Stock-take count</Button>
          {item.notes && <p className="w-full text-sm text-muted">{item.notes}</p>}
        </div>
      </div>

      <Panel title={`Photos${item.images.length ? ` (${item.images.length})` : ""}`} className="mb-5">
        <PhotosPanel item={item} mayRemove={(img) => isAdmin || img.uploaded_by === me} onChanged={changed} />
      </Panel>

      <Panel title="Movements">
        {item.moves.length === 0 ? <p className="text-sm text-muted">Nothing yet. Use Stock in for what's on the shelf today (or Opening stock).</p> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[50rem] text-left text-sm">
              <thead className="text-muted"><tr>
                <th className="py-1.5 font-medium">Date</th><th className="py-1.5 font-medium">What</th>
                <th className="py-1.5 text-right font-medium">Qty</th><th className="py-1.5 text-right font-medium">Balance</th>
                <th className="py-1.5 pl-4 font-medium">For / from</th><th className="py-1.5 font-medium">Note</th><th />
              </tr></thead>
              <tbody>
                {item.moves.map((m) => (
                  <tr key={m.id} className="border-t border-line align-top">
                    <td className="py-1.5 whitespace-nowrap">{dmy(m.on_date)}</td>
                    <td className="py-1.5">{m.kind_label}{m.by && <span className="block text-xs text-muted">{m.by}</span>}</td>
                    <td className={`py-1.5 text-right font-semibold tabular-nums ${m.qty < 0 ? "text-ink" : "text-sent"}`}>{signed(m.qty)}</td>
                    <td className="py-1.5 text-right tabular-nums">{m.balance !== undefined ? qtyText(m.balance) : ""}</td>
                    <td className="py-1.5 pl-4">
                      {m.project_title && (can("/projects") && m.project_id ? <Link className="text-navy hover:underline" to={`/projects/${m.project_id}`}>{m.project_title}</Link> : m.project_title)}
                      {m.person_name && <span className="text-muted">{m.project_title ? " · " : ""}{m.person_name}</span>}
                      {m.po_no && (can("/purchase-orders") && m.po_id ? <Link className="text-navy hover:underline" to={`/purchase-orders/${m.po_id}`}>{m.po_no}</Link> : m.po_no)}
                      {m.dc_no && (can("/delivery-challans") && m.dc_id ? <Link className="text-navy hover:underline" to={`/delivery-challans/${m.dc_id}`}>{m.dc_no}</Link> : m.dc_no)}
                    </td>
                    <td className="py-1.5 text-muted">{m.note}</td>
                    <td className="py-1.5 text-right">
                      {m.manual && (isAdmin || m.created_by === me) && (
                        <button type="button" className="text-sm text-danger hover:underline" onClick={() => removeMove(m)}>Delete</button>)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      {moving && opts && <MoveDialog item={item} options={opts} initialKind={moving} onClose={() => setMoving(null)} onSaved={() => { setMoving(null); changed(); }} />}
      {editing && <ItemDialog item={item} categories={opts?.categories ?? []} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); changed(); }} />}
    </>
  );
}
