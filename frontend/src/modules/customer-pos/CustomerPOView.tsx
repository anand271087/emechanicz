import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Button, ErrorNote, Panel, Spinner, useToast } from "../../components/ui";
import { api, del, downloadFile, uploadFiles } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { formatDate, formatMoney } from "../../lib/inr";
import { useLoad } from "../../lib/useLoad";
import { canOpen, MODULES } from "../registry";
import { PoStatusBadge } from "../purchase-orders/POList";
import type { PurchaseOrder } from "../purchase-orders/poLogic";
import { CustomerPODialog } from "./CustomerPODialog";
import { CpoStatusBadge } from "./CustomerPOList";
import { formatQty, fileKind, formatSize, KIND_STYLES, openFile, tooBig, type CustomerPo } from "./cpoLogic";
import { DOWNLOAD_ICON, FileDrop } from "./FileDrop";

export default function CustomerPOView() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { isAdmin, modules } = useAuth();
  const canBuy = canOpen(MODULES.find((m) => m.path === "/purchase-orders")!, isAdmin, modules);
  const { data: cpo, error, reload } = useLoad(() => api<CustomerPo>(`/api/v1/customer-pos/${id}`), [id]);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState("");

  if (error) return <ErrorNote message={error} />;
  if (!cpo) return <Spinner />;

  async function run(key: string, fn: () => Promise<unknown>, done?: string) {
    setBusy(key);
    try {
      await fn();
      if (done) toast(done);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  const addFiles = (files: File[]) => {
    const big = tooBig(files);
    if (big) return toast(big);
    run("upload", async () => { await uploadFiles(`/api/v1/customer-pos/${cpo.id}/files`, files); await reload(); },
      `Uploaded ${files.length} file${files.length === 1 ? "" : "s"}`);
  };

  return (
    <div>
      <Link to="/customer-pos" className="text-sm font-medium text-navy hover:underline">← Customer POs</Link>
      <div className="mt-2 mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-navy">PO {cpo.po_no}</h1>
          <p className="mt-0.5 font-medium">{cpo.customers?.company_name}</p>
          <div className="mt-1.5"><CpoStatusBadge status={cpo.status} /></div>
        </div>
        <div className="flex flex-wrap gap-2">
          {canBuy && <Button onClick={() => navigate(`/purchase-orders/new?customer_po_id=${cpo.id}`)}>Raise vendor PO for this</Button>}
          <Button variant="secondary" onClick={() => setEditing(true)}>Edit</Button>
          <Button variant="secondary" busy={busy === "delete"} onClick={() => {
            if (!confirm(`Delete customer PO ${cpo.po_no} and its ${cpo.files.length} file(s)? Vendor POs linked to it stay, unlinked.`)) return;
            run("delete", async () => { await del(`/api/v1/customer-pos/${cpo.id}`); navigate("/customer-pos"); }, "Deleted");
          }}>Delete</Button>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
        <div className="space-y-4">
          <Panel title={`Files (${cpo.files.length})`}>
            {cpo.files.length > 0 && (
              <ul className="mb-3 divide-y divide-line">
                {cpo.files.map((f) => (
                  <li key={f.id} className="flex flex-wrap items-center gap-3 py-2.5">
                    <span className={`w-12 rounded-md px-1 py-1.5 text-center text-[11px] font-bold ${KIND_STYLES[fileKind(f.name)] ?? "bg-paper text-muted"}`}>
                      {fileKind(f.name)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <button type="button" className="block max-w-full truncate text-left font-medium text-navy hover:underline"
                        onClick={() => openFile(cpo.id, f).catch((e) => toast(e.message))}>{f.name}</button>
                      <p className="text-xs text-muted">{formatSize(f.size)} · added {formatDate(f.created_at.slice(0, 10))}</p>
                    </div>
                    <Button variant="secondary" busy={busy === `dl-${f.id}`}
                      onClick={() => run(`dl-${f.id}`, () => downloadFile(`/api/v1/customer-pos/${cpo.id}/files/${f.id}`))}>
                      <span className="inline-flex items-center gap-1.5">{DOWNLOAD_ICON}Download</span>
                    </Button>
                    <button type="button" aria-label={`Delete ${f.name}`} title="Delete file"
                      className="grid size-9 place-items-center rounded-md border border-line text-danger hover:bg-danger-soft"
                      onClick={() => {
                        if (!confirm(`Delete ${f.name}?`)) return;
                        run(`rm-${f.id}`, async () => { await del(`/api/v1/customer-pos/${cpo.id}/files/${f.id}`); await reload(); }, "File deleted");
                      }}>✕</button>
                  </li>
                ))}
              </ul>
            )}
            <FileDrop compact onFiles={addFiles}>
              <p className="font-semibold text-navy">{busy === "upload" ? "Uploading…" : "Add files: drop here or click"}</p>
              <p className="text-xs text-muted">Any type · up to 25 MB each</p>
            </FileDrop>
          </Panel>

          {canBuy && <Purchases cpo={cpo} />}
        </div>

        <Panel title="Details" className="self-start">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
            <dt className="text-muted">Customer</dt><dd className="font-medium">{cpo.customers?.company_name}</dd>
            <dt className="text-muted">PO no</dt><dd>{cpo.po_no}</dd>
            <dt className="text-muted">PO date</dt><dd>{cpo.po_date ? formatDate(cpo.po_date) : "—"}</dd>
            <dt className="text-muted">Project</dt><dd>{cpo.project_name || "—"}</dd>
            <dt className="text-muted">Quantity</dt><dd>{cpo.quantity == null ? "—" : formatQty(cpo.quantity)}</dd>
            <dt className="text-muted">PO value</dt><dd>{cpo.amount == null ? "—" : formatMoney(cpo.amount, cpo.currency)}</dd>
            {cpo.purchase_count > 0 && (<>
              <dt className="text-muted">Bought</dt>
              <dd>{formatMoney(cpo.purchase_subtotal)} <span className="text-muted">before GST</span></dd>
            </>)}
          </dl>
          {cpo.description && <p className="mt-3 whitespace-pre-line text-sm">{cpo.description}</p>}
          {cpo.notes && <p className="mt-3 whitespace-pre-line text-sm text-muted">{cpo.notes}</p>}
        </Panel>
      </div>

      {editing && (
        <CustomerPODialog cpo={cpo} onClose={() => setEditing(false)}
          onSaved={() => { setEditing(false); toast("Saved"); reload(); }} />
      )}
    </div>
  );
}

/** Our POs to vendors raised against this customer PO. */
function Purchases({ cpo }: { cpo: CustomerPo }) {
  const { data } = useLoad(() => api<PurchaseOrder[]>(`/api/v1/purchase-orders?customer_po_id=${cpo.id}`), [cpo.id]);
  return (
    <Panel title="What we bought for this PO" actions={cpo.purchase_count > 0
      ? <span className="text-sm text-muted">{formatMoney(cpo.purchase_subtotal)} before GST</span> : undefined}>
      {!data ? <Spinner /> : data.length === 0 ? (
        <p className="text-sm text-muted">No vendor POs linked yet. Use "Raise vendor PO for this", or pick this customer PO on a vendor PO.</p>
      ) : (
        <ul className="divide-y divide-line text-sm">
          {data.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>
                <Link to={`/purchase-orders/${p.id}`} className={`font-semibold text-navy hover:underline ${p.status === "cancelled" ? "line-through" : ""}`}>{p.po_no}</Link>
                <span className="text-muted"> · {p.vendors?.name}</span>
              </span>
              <span className="flex items-center gap-3">
                <span className="tabular-nums">{formatMoney(p.subtotal)}</span>
                <PoStatusBadge status={p.display_status} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
