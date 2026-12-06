import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Button, ErrorNote, Field, Input, Modal, Panel, Spinner, useToast } from "../../components/ui";
import { api, apiFetch, del, downloadFile, post, uploadFiles } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { formatDate, formatMoney } from "../../lib/inr";
import DocumentFrame from "../quotations/DocumentFrame";
import SendEmailDialog from "../quotations/SendEmailDialog";
import { canOpen, MODULES } from "../registry";
import { formatSize, tooBig } from "../customer-pos/cpoLogic";
import { FileDrop } from "../customer-pos/FileDrop";
import { guessItem, type StockOption } from "../inventory/invLogic";
import StockPicker from "../inventory/StockPicker";
import { num, type PoGrn, type PurchaseOrder } from "./poLogic";
import { PoStatusBadge } from "./POList";

const fetchPo = (id: string) => Promise.all([
  api<PurchaseOrder>(`/api/v1/purchase-orders/${id}`),
  apiFetch(`/api/v1/purchase-orders/${id}/html`).then((r) => r.text()),
]);

const todayIso = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

export default function POView() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { isAdmin, modules } = useAuth();
  const [po, setPo] = useState<PurchaseOrder | null>(null);
  const [html, setHtml] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [emailing, setEmailing] = useState(false);
  const canSeeQuotes = canOpen(MODULES.find((m) => m.path === "/quotes")!, isAdmin, modules);
  const canSeeCustomerPos = canOpen(MODULES.find((m) => m.path === "/customer-pos")!, isAdmin, modules);

  const load = useCallback(() => fetchPo(id!)
    .then(([p, page]) => { setPo(p); setHtml(page); })
    .catch((e) => setError((e as Error).message)), [id]);

  useEffect(() => {
    let alive = true;
    fetchPo(id!).then(([p, page]) => { if (alive) { setPo(p); setHtml(page); } })
      .catch((e) => alive && setError((e as Error).message));
    return () => { alive = false; };
  }, [id]);

  if (error && !po) return <ErrorNote message={error} />;
  if (!po) return <Spinner />;

  /** Run an action that returns the updated PO, then refresh the preview. */
  async function act(name: string, fn: () => Promise<unknown>, done: string) {
    setBusy(name);
    setError("");
    try {
      await fn();
      toast(done);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function remove() {
    if (!po || !window.confirm(`Delete draft ${po.po_no}? This can't be undone.`)) return;
    try {
      await del(`/api/v1/purchase-orders/${po.id}`);
      toast(`Deleted ${po.po_no}`);
      navigate("/purchase-orders");
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function duplicate() {
    try {
      const copy = await post<PurchaseOrder>(`/api/v1/purchase-orders/${po!.id}/duplicate`);
      toast(`Duplicated as ${copy.po_no}`);
      navigate(`/purchase-orders/${copy.id}/edit`);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const open = po.status === "approved" || po.status === "sent";
  const editable = (po.status === "draft" || po.status === "approved") && po.receipts.length === 0;
  const v = po.vendors;

  return (
    <div>
      <div className="lg:grid lg:grid-cols-[1fr_17rem] lg:gap-6">
        <div className="mb-4 lg:order-2 lg:mb-0">
          <div className="space-y-4 lg:sticky lg:top-8">
            <div>
              <Link to="/purchase-orders" className="text-sm font-medium text-navy hover:underline">← Vendor purchase orders</Link>
              <p className="mt-2 text-lg font-bold text-navy">{po.po_no}</p>
              <div className="mt-1"><PoStatusBadge status={po.display_status} /></div>
              <p className="mt-2 font-semibold">{v?.name}</p>
              <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 text-sm">
                <dt className="text-muted">Date</dt><dd>{formatDate(po.po_date)}</dd>
                {po.delivery_date && (<><dt className="text-muted">Deliver by</dt><dd>{formatDate(po.delivery_date)}</dd></>)}
                {po.location && (<><dt className="text-muted">Location</dt><dd>{po.location}</dd></>)}
                <dt className="text-muted">Total</dt><dd className="font-semibold">{formatMoney(po.grand_total)}</dd>
                {po.sent_at && (<><dt className="text-muted">Sent</dt><dd>{formatDate(po.sent_at.slice(0, 10))}</dd></>)}
                {open && (<>
                  <dt className="text-muted">Payment made</dt><dd>{formatMoney(po.paid_total)}</dd>
                  <dt className="text-muted">Pending</dt><dd className={po.balance > 0 ? "font-semibold text-draft" : "text-sent"}>{po.balance > 0 ? formatMoney(po.balance) : "Nil, fully paid"}</dd>
                </>)}
                {po.customers && (<><dt className="text-muted">Customer</dt><dd>{po.customers.company_name}</dd></>)}
                {po.customer_pos ? (<>
                  <dt className="text-muted">Cust. PO</dt>
                  <dd>{canSeeCustomerPos ? <Link to={`/customer-pos/${po.customer_pos.id}`} className="text-navy hover:underline">{po.customer_pos.po_no}</Link> : po.customer_pos.po_no}</dd>
                </>) : po.customer_po_no && (<><dt className="text-muted">Cust. PO</dt><dd>{po.customer_po_no}</dd></>)}
                {po.project_name && (<><dt className="text-muted">Project</dt><dd>{po.project_name}</dd></>)}
                {po.quotes && (<>
                  <dt className="text-muted">Quote</dt>
                  <dd>{canSeeQuotes ? <Link to={`/quotes/${po.quotes.id}`} className="text-navy hover:underline">{po.quotes.ref_no}</Link> : po.quotes.ref_no}</dd>
                </>)}
                {po.reference && (<><dt className="text-muted">Vendor quote</dt><dd>{po.reference}</dd></>)}
              </dl>
              {po.files.length > 0 && (
                <ul className="mt-2 space-y-1 text-sm">
                  {po.files.map((f) => (
                    <li key={f.id}>
                      <button type="button" className="inline-flex max-w-full items-center gap-1.5 text-left text-navy hover:underline"
                        onClick={() => downloadFile(`/api/v1/purchase-orders/${po.id}/files/${f.id}`).catch((e) => toast(e.message))}>
                        <span aria-hidden="true">📎</span><span className="truncate">{f.name}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2 lg:grid-cols-1">
              {po.status === "draft" && (isAdmin
                ? <Button className="col-span-2 lg:col-span-1" busy={busy === "approve"}
                    onClick={() => act("approve", () => post(`/api/v1/purchase-orders/${po.id}/approve`), `Approved ${po.po_no}`)}>Approve</Button>
                : <p className="col-span-2 rounded-md bg-draft-soft px-3 py-2 text-sm text-draft lg:col-span-1">Waiting for an admin to approve.</p>)}
              {open && (
                <Button className="col-span-2 lg:col-span-1" onClick={() => setEmailing(true)}
                  title={po.status === "approved" ? "Once the email goes out, the PO is marked as sent" : undefined}>
                  {po.status === "sent" ? "Email to vendor again" : "Email to vendor"}
                </Button>
              )}
              {po.status === "approved" && (
                <Button variant="secondary" busy={busy === "sent"} title="Sent by hand, WhatsApp or another way"
                  onClick={() => act("sent", () => post(`/api/v1/purchase-orders/${po.id}/mark-sent`), "Marked as sent")}>Sent another way</Button>
              )}
              <Button variant="secondary" busy={busy === "pdf"}
                onClick={() => act("pdf", () => downloadFile(`/api/v1/purchase-orders/${po.id}/pdf`), "Downloaded")}>
                Download PDF{po.status === "draft" ? " (draft)" : ""}
              </Button>
              {editable && <Button variant="secondary" onClick={() => navigate(`/purchase-orders/${po.id}/edit`)}>Edit</Button>}
              <Button variant="secondary" onClick={duplicate}>Duplicate</Button>
              {isAdmin && po.status !== "cancelled" && (
                <Button variant="danger" busy={busy === "cancel"}
                  onClick={() => window.confirm(`Cancel ${po.po_no}? Receipts and payments stay on record.`)
                    && act("cancel", () => post(`/api/v1/purchase-orders/${po.id}/cancel`), `Cancelled ${po.po_no}`)}>Cancel PO</Button>
              )}
              {po.status === "draft" && !po.payments.length && <Button variant="danger" onClick={remove}>Delete</Button>}
            </div>
            {error && <ErrorNote message={error} />}
          </div>
        </div>

        <div className="min-w-0 space-y-4">
          <DocumentFrame html={html} />
          {(open || po.receipts.length > 0) && <Receiving po={po} onChange={load} />}
          {(open || po.payments.length > 0) && <Payments po={po} onChange={load} />}
        </div>
      </div>

      <SendEmailDialog apiBase={`/api/v1/purchase-orders/${po.id}`} title={po.po_no} noun="purchase order"
        open={emailing} onClose={() => setEmailing(false)}
        onSent={() => { if (po.status === "approved") toast(`${po.po_no} marked as sent`); load(); }} />
    </div>
  );
}

function Receiving({ po, onChange }: { po: PurchaseOrder; onChange: () => void }) {
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  const canRecord = po.status === "approved" || po.status === "sent";
  const older = po.receipts.filter((r) => !r.grn_id);  // recorded before receipt entries existed

  const removeEntry = async (g: PoGrn) => {
    if (!window.confirm(`Remove the goods received on ${formatDate(g.received_on)}${g.dc_no ? ` (DC ${g.dc_no})` : ""}${g.files.length ? " and its uploaded DC" : ""}?`)) return;
    try { await del(`/api/v1/purchase-orders/${po.id}/receipt-entries/${g.id}`); onChange(); }
    catch (e) { setError((e as Error).message); }
  };
  const removeLine = async (rid: string) => {
    if (!window.confirm("Remove this receipt entry?")) return;
    try { await del(`/api/v1/purchase-orders/${po.id}/receipts/${rid}`); onChange(); }
    catch (e) { setError((e as Error).message); }
  };
  const addDc = async (g: PoGrn, files: File[]) => {
    const big = tooBig(files);
    if (big) return setError(big);
    try { await uploadFiles(`/api/v1/purchase-orders/${po.id}/receipt-entries/${g.id}/files`, files); toast("DC uploaded"); onChange(); }
    catch (e) { setError((e as Error).message); }
  };

  return (
    <Panel title="Goods received" actions={canRecord && po.receipt_status !== "full" && (
      <Button onClick={() => setAdding(true)}>+ Add goods received</Button>
    )}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[30rem] text-left text-[15px]">
          <thead className="text-sm text-navy">
            <tr className="border-b border-line">
              <th className="py-2 font-semibold">Item</th>
              <th className="py-2 text-right font-semibold">Ordered</th>
              <th className="py-2 text-right font-semibold">Received</th>
              <th className="py-2 text-right font-semibold">Pending</th>
            </tr>
          </thead>
          <tbody>
            {po.items.map((it) => {
              const pending = Math.round((it.qty - it.received_qty) * 100) / 100;
              return (
                <tr key={it.id} className="border-b border-line/60">
                  <td className="py-1.5">{it.sl_no}. {it.description}</td>
                  <td className="py-1.5 text-right tabular-nums">{it.qty} {it.unit}</td>
                  <td className="py-1.5 text-right tabular-nums">{it.received_qty}</td>
                  <td className={`py-1.5 text-right tabular-nums ${pending > 0 ? "font-semibold text-draft" : "text-sent"}`}>{pending > 0 ? pending : "✓"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {error && <div className="mt-2"><ErrorNote message={error} /></div>}
      {po.grns.length === 0 && older.length === 0 && (
        <p className="mt-3 text-sm text-muted">Nothing received yet.{canRecord && " Use Add goods received when material arrives, with the vendor's DC."}</p>
      )}
      {po.grns.length > 0 && (
        <ol className="mt-4 space-y-3">
          {po.grns.map((g, n) => (
            <li key={g.id} className="rounded-lg border border-line p-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="font-semibold">
                  <span className="mr-2 text-muted">#{n + 1}</span>{formatDate(g.received_on)}
                  {g.dc_no && <span className="font-normal"> · Vendor DC <b>{g.dc_no}</b>{g.dc_date && ` dated ${formatDate(g.dc_date)}`}</span>}
                </p>
                <button type="button" onClick={() => removeEntry(g)} className="text-sm text-danger hover:underline">Remove</button>
              </div>
              <ul className="mt-1 text-sm">
                {g.lines.map((r) => <li key={r.id}>{r.qty} × {r.item}</li>)}
              </ul>
              {g.note && <p className="mt-1 text-sm text-muted">{g.note}</p>}
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                {g.files.map((f) => (
                  <button key={f.id} type="button" className="inline-flex max-w-full items-center gap-1.5 text-navy hover:underline"
                    onClick={() => downloadFile(`/api/v1/purchase-orders/${po.id}/files/${f.id}`).catch((e) => setError(e.message))}>
                    <span aria-hidden="true">📎</span><span className="truncate">{f.name}</span>
                  </button>
                ))}
                <label className="cursor-pointer font-medium text-navy hover:underline">
                  {g.files.length ? "+ Add file" : "Upload vendor DC"}
                  <input type="file" multiple hidden onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ""; if (f.length) addDc(g, f); }} />
                </label>
              </div>
            </li>
          ))}
        </ol>
      )}
      {older.length > 0 && (
        <ul className="mt-4 divide-y divide-line border-t border-line text-sm">
          {older.map((r) => (
            <li key={r.id} className="flex justify-between gap-3 py-1.5">
              <span>{formatDate(r.received_on)}: {r.qty} × {r.item}{r.note && <span className="text-muted">, {r.note}</span>}</span>
              <button onClick={() => removeLine(r.id)} className="text-danger hover:underline">Remove</button>
            </li>
          ))}
        </ul>
      )}
      {adding && <ReceiveDialog po={po} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); onChange(); }} />}
    </Panel>
  );
}

/** Record one delivery: date, the vendor's DC no / date, qty received per line, and the DC scan or photos. */
function ReceiveDialog({ po, onClose, onSaved }: { po: PurchaseOrder; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [on, setOn] = useState(todayIso());
  const [dcNo, setDcNo] = useState("");
  const [dcDate, setDcDate] = useState("");
  const [note, setNote] = useState("");
  const [qty, setQty] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // Stock items to add the goods to (empty if there are none yet). A line remembers its item for the next delivery.
  const [stockOptions, setStockOptions] = useState<StockOption[]>([]);
  const [stock, setStock] = useState<Record<string, string>>({});
  useEffect(() => {
    api<StockOption[]>("/api/v1/stock-options").then((opts) => {
      setStockOptions(opts);
      setStock(Object.fromEntries(po.items.map((it) => [it.id, it.stock_item_id ?? guessItem(opts, it.description, it.part_no)?.id ?? ""])));
    }).catch(() => setStockOptions([]));
  }, [po.items]);
  const open = po.items.map((it) => ({ ...it, pending: Math.round((it.qty - it.received_qty) * 100) / 100 })).filter((it) => it.pending > 0);
  const lines = Object.entries(qty).map(([item_id, q]) => ({ item_id, qty: num(q), stock_item_id: stock[item_id] || null }))
    .filter((l) => l.qty !== null && l.qty > 0);

  async function save() {
    setBusy(true);
    setError("");
    try {
      const res = await post<PurchaseOrder & { grn_id: string }>(`/api/v1/purchase-orders/${po.id}/receipts`,
        { received_on: on, dc_no: dcNo, dc_date: dcDate || null, note, lines });
      if (files.length) {
        try {
          await uploadFiles(`/api/v1/purchase-orders/${po.id}/receipt-entries/${res.grn_id}/files`, files);
        } catch (e) {
          toast(`Goods received saved, but the DC didn't upload: ${(e as Error).message}. Use Upload vendor DC on the entry.`, "error");
          return onSaved();
        }
      }
      toast("Goods received recorded");
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={`Goods received against ${po.po_no}`} footer={<>
      <Button variant="secondary" onClick={onClose}>Cancel</Button>
      <Button busy={busy} disabled={!lines.length} onClick={save}>Save goods received</Button>
    </>}>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Received on">{(fid) => <Input id={fid} type="date" value={on} onChange={(e) => setOn(e.target.value)} />}</Field>
        <Field label="Vendor DC no">{(fid) => <Input id={fid} value={dcNo} onChange={(e) => setDcNo(e.target.value)} />}</Field>
        <Field label="DC date (optional)">{(fid) => <Input id={fid} type="date" value={dcDate} onChange={(e) => setDcDate(e.target.value)} />}</Field>
      </div>
      <div className="mt-4 flex items-baseline justify-between gap-2">
        <p className="font-semibold text-navy">What we received</p>
        <button type="button" className="text-sm font-medium text-navy hover:underline"
          onClick={() => setQty(Object.fromEntries(open.map((it) => [it.id, String(it.pending)])))}>Received everything pending</button>
      </div>
      <table className="mt-1 w-full text-left text-sm">
        <thead className="text-navy">
          <tr className="border-b border-line">
            <th className="py-1.5 font-semibold">Item</th>
            <th className="py-1.5 text-right font-semibold">Pending</th>
            <th className="w-28 py-1.5 pl-3 font-semibold">Received now</th>
            {stockOptions.length > 0 && <th className="w-56 py-1.5 pl-3 font-semibold">Add to stock as</th>}
          </tr>
        </thead>
        <tbody>
          {open.map((it) => (
            <tr key={it.id} className="border-b border-line/60">
              <td className="py-1.5">{it.sl_no}. {it.description}</td>
              <td className="py-1.5 text-right tabular-nums">{it.pending} {it.unit}</td>
              <td className="py-1 pl-3">
                <Input aria-label={`Received now, line ${it.sl_no}`} inputMode="decimal" placeholder="0" className="!py-1 text-right"
                  value={qty[it.id] ?? ""} onChange={(e) => setQty({ ...qty, [it.id]: e.target.value })} />
              </td>
              {stockOptions.length > 0 && (
                <td className="py-1 pl-3">
                  <StockPicker options={stockOptions} label={`Stock item, line ${it.sl_no}`} value={stock[it.id] ?? ""}
                    onChange={(v) => setStock({ ...stock, [it.id]: v })} />
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-4">
        <p className="mb-1 font-semibold text-navy">Vendor DC</p>
        <FileDrop compact onFiles={(f) => { const big = tooBig(f); if (big) setError(big); else setFiles([...files, ...f]); }}>
          <p className="font-semibold text-navy">Upload the DC: drop here or click</p>
          <p className="text-xs text-muted">Scan, photo or PDF · up to 25 MB each</p>
        </FileDrop>
        {files.length > 0 && (
          <ul className="mt-2 space-y-1 text-sm">
            {files.map((f, i) => (
              <li key={`${f.name}-${i}`} className="flex items-center gap-2">
                <span aria-hidden="true">📎</span><span className="min-w-0 truncate">{f.name}</span>
                <span className="text-muted">{formatSize(f.size)}</span>
                <button type="button" aria-label={`Remove ${f.name}`} className="px-1 text-danger" onClick={() => setFiles(files.filter((_, j) => j !== i))}>✕</button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="mt-3">
        <Field label="Note (optional)">{(fid) => <Input id={fid} placeholder="e.g. 2 pcs damaged, received by Ravi" value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
      </div>
      {error && <div className="mt-3"><ErrorNote message={error} /></div>}
    </Modal>
  );
}

function Payments({ po, onChange }: { po: PurchaseOrder; onChange: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState({ paid_on: todayIso(), amount: "", reference: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const canRecord = (po.status === "approved" || po.status === "sent") && po.balance > 0;
  const amount = num(form.amount);

  async function record() {
    setBusy(true);
    setError("");
    try {
      await post(`/api/v1/purchase-orders/${po.id}/payments`, { paid_on: form.paid_on, amount, reference: form.reference });
      setForm({ ...form, amount: "", reference: "" });
      toast("Payment recorded");
      onChange();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function undo(pid: string) {
    if (!window.confirm("Remove this payment entry?")) return;
    try {
      await del(`/api/v1/purchase-orders/${po.id}/payments/${pid}`);
      onChange();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <Panel title="Payment">
      <div className="grid grid-cols-2 gap-3 sm:max-w-md">
        <div className="rounded-lg bg-paper px-3 py-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">Payment made</p>
          <p className="text-lg font-bold text-sent">{formatMoney(po.paid_total)}</p>
        </div>
        <div className={`rounded-lg px-3 py-2 ${po.balance > 0 ? "bg-draft-soft" : "bg-paper"}`}>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">Pending</p>
          <p className={`text-lg font-bold ${po.balance > 0 ? "text-draft" : "text-sent"}`}>{po.balance > 0 ? formatMoney(po.balance) : "Nil"}</p>
        </div>
      </div>
      {po.payments.length > 0 && (
        <ul className="mt-3 divide-y divide-line text-sm">
          {po.payments.map((p) => (
            <li key={p.id} className="flex justify-between gap-3 py-1.5">
              <span>{formatDate(p.paid_on)}: <b>{formatMoney(p.amount)}</b>{[p.mode, p.reference, p.note].filter(Boolean).length > 0 &&
                <span className="text-muted"> ({[p.mode, p.reference, p.note].filter(Boolean).join(", ")})</span>}</span>
              <button onClick={() => undo(p.id)} className="text-danger hover:underline">Remove</button>
            </li>
          ))}
        </ul>
      )}
      {canRecord && (
        <div className="mt-3 grid gap-2 sm:grid-cols-[9.5rem_9rem_1fr_auto] sm:items-end">
          <Field label="Paid on">{(fid) => <Input id={fid} type="date" value={form.paid_on} onChange={(e) => setForm({ ...form, paid_on: e.target.value })} />}</Field>
          <Field label="Amount paid (₹)">{(fid) => <Input id={fid} inputMode="decimal" className="text-right" value={form.amount}
            placeholder={String(po.balance)} onChange={(e) => setForm({ ...form, amount: e.target.value })} />}</Field>
          <Field label="Reference (optional)">{(fid) => <Input id={fid} placeholder="UTR / cheque no" value={form.reference}
            onChange={(e) => setForm({ ...form, reference: e.target.value })} />}</Field>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => setForm({ ...form, amount: String(po.balance) })} title="Fill in the whole pending amount">Full pending</Button>
            <Button busy={busy} disabled={!amount || amount <= 0} onClick={record}>Record</Button>
          </div>
        </div>
      )}
      {error && <div className="mt-2"><ErrorNote message={error} /></div>}
    </Panel>
  );
}
