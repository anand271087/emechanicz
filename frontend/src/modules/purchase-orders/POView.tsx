import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Button, ErrorNote, Field, Input, Panel, Select, Spinner, useToast } from "../../components/ui";
import { api, apiFetch, del, downloadFile, post } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { formatDate, formatMoney } from "../../lib/inr";
import DocumentFrame from "../quotations/DocumentFrame";
import SendEmailDialog from "../quotations/SendEmailDialog";
import { canOpen, MODULES } from "../registry";
import { num, type PurchaseOrder } from "./poLogic";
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
                {open && (<>
                  <dt className="text-muted">Paid</dt><dd>{formatMoney(po.paid_total)}</dd>
                  <dt className="text-muted">Balance</dt><dd className={po.balance > 0 ? "font-semibold text-draft" : "text-sent"}>{formatMoney(po.balance)}</dd>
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
              {open && <Button className="col-span-2 lg:col-span-1" onClick={() => setEmailing(true)}>Email to vendor</Button>}
              {po.status === "approved" && (
                <Button variant="secondary" busy={busy === "sent"}
                  onClick={() => act("sent", () => post(`/api/v1/purchase-orders/${po.id}/mark-sent`), "Marked as sent")}>Mark as sent</Button>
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
        open={emailing} onClose={() => setEmailing(false)} onSent={load} />
    </div>
  );
}

function Receiving({ po, onChange }: { po: PurchaseOrder; onChange: () => void }) {
  const toast = useToast();
  const [qty, setQty] = useState<Record<string, string>>({});
  const [on, setOn] = useState(todayIso());
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const canRecord = po.status === "approved" || po.status === "sent";
  const lines = Object.entries(qty).map(([item_id, q]) => ({ item_id, qty: num(q) })).filter((l) => l.qty !== null && l.qty > 0);

  async function record() {
    setBusy(true);
    setError("");
    try {
      await post(`/api/v1/purchase-orders/${po.id}/receipts`, { received_on: on, note, lines });
      setQty({});
      setNote("");
      toast("Goods received recorded");
      onChange();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function undo(rid: string) {
    if (!window.confirm("Remove this receipt entry?")) return;
    try {
      await del(`/api/v1/purchase-orders/${po.id}/receipts/${rid}`);
      onChange();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <Panel title="Goods received">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[34rem] text-left text-[15px]">
          <thead className="text-sm text-navy">
            <tr className="border-b border-line">
              <th className="py-2 font-semibold">Item</th>
              <th className="py-2 text-right font-semibold">Ordered</th>
              <th className="py-2 text-right font-semibold">Received</th>
              <th className="py-2 text-right font-semibold">Pending</th>
              {canRecord && <th className="w-28 py-2 pl-3 font-semibold">Receive now</th>}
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
                  {canRecord && (
                    <td className="py-1 pl-3">
                      {pending > 0 && <Input aria-label={`Receive line ${it.sl_no}`} inputMode="decimal" placeholder="0" className="!py-1 text-right"
                        value={qty[it.id] ?? ""} onChange={(e) => setQty({ ...qty, [it.id]: e.target.value })} />}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {canRecord && po.receipt_status !== "full" && (
        <div className="mt-3 grid gap-2 sm:grid-cols-[10rem_1fr_auto] sm:items-end">
          <Field label="Received on">{(fid) => <Input id={fid} type="date" value={on} onChange={(e) => setOn(e.target.value)} />}</Field>
          <Field label="Note (optional)">{(fid) => <Input id={fid} placeholder="e.g. vendor DC no" value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
          <Button busy={busy} disabled={!lines.length} onClick={record}>Record receipt</Button>
        </div>
      )}
      {error && <div className="mt-2"><ErrorNote message={error} /></div>}
      {po.receipts.length > 0 && (
        <ul className="mt-4 divide-y divide-line border-t border-line text-sm">
          {po.receipts.map((r) => (
            <li key={r.id} className="flex justify-between gap-3 py-1.5">
              <span>{formatDate(r.received_on)}: {r.qty} × {r.item}{r.note && <span className="text-muted">, {r.note}</span>}</span>
              <button onClick={() => undo(r.id)} className="text-danger hover:underline">Remove</button>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Payments({ po, onChange }: { po: PurchaseOrder; onChange: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState({ paid_on: todayIso(), amount: "", mode: "NEFT", reference: "", note: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const canRecord = (po.status === "approved" || po.status === "sent") && po.balance > 0;
  const amount = num(form.amount);

  async function record() {
    setBusy(true);
    setError("");
    try {
      await post(`/api/v1/purchase-orders/${po.id}/payments`, { ...form, amount });
      setForm({ ...form, amount: "", reference: "", note: "" });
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
    <Panel title="Payments" actions={<span className="text-sm text-muted">Paid {formatMoney(po.paid_total)} of {formatMoney(po.grand_total)}</span>}>
      {po.payments.length > 0 ? (
        <ul className="mb-3 divide-y divide-line text-sm">
          {po.payments.map((p) => (
            <li key={p.id} className="flex justify-between gap-3 py-1.5">
              <span>{formatDate(p.paid_on)}: <b>{formatMoney(p.amount)}</b>{[p.mode, p.reference, p.note].filter(Boolean).length > 0 &&
                <span className="text-muted"> ({[p.mode, p.reference, p.note].filter(Boolean).join(", ")})</span>}</span>
              <button onClick={() => undo(p.id)} className="text-danger hover:underline">Remove</button>
            </li>
          ))}
        </ul>
      ) : <p className="mb-3 text-sm text-muted">No payments yet.</p>}
      {canRecord && (
        <div className="grid gap-2 sm:grid-cols-[9.5rem_8rem_7rem_1fr_auto] sm:items-end">
          <Field label="Paid on">{(fid) => <Input id={fid} type="date" value={form.paid_on} onChange={(e) => setForm({ ...form, paid_on: e.target.value })} />}</Field>
          <Field label="Amount (₹)">{(fid) => <Input id={fid} inputMode="decimal" className="text-right" value={form.amount}
            placeholder={String(po.balance)} onChange={(e) => setForm({ ...form, amount: e.target.value })} />}</Field>
          <Field label="Mode">{(fid) => (
            <Select id={fid} value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value })}>
              {["NEFT", "RTGS", "IMPS", "UPI", "Cheque", "Cash", "Other"].map((m) => <option key={m}>{m}</option>)}
            </Select>)}</Field>
          <Field label="UTR / cheque no">{(fid) => <Input id={fid} value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} />}</Field>
          <Button busy={busy} disabled={!amount || amount <= 0} onClick={record}>Record payment</Button>
        </div>
      )}
      {error && <div className="mt-2"><ErrorNote message={error} /></div>}
    </Panel>
  );
}
