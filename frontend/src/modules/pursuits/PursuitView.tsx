import { useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Button, ErrorNote, Field, Input, Modal, Panel, Select, Spinner, Textarea, useToast } from "../../components/ui";
import { api, del, downloadFile, post, put, uploadFiles } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { formatDate, formatMoney } from "../../lib/inr";
import { useLoad } from "../../lib/useLoad";
import { formatSize } from "../customer-pos/cpoLogic";
import { DOWNLOAD_ICON } from "../customer-pos/FileDrop";
import { PursuitBadge } from "./PursuitList";
import {
  ENQUIRY_TYPE_LABELS, FILE_KIND_LABELS, openPursuitFile, SOURCE_LABELS, standing, statusText, STEP_HINT, stepOf, tooBig,
  type FileKind, type Pursuit, type PursuitOptions, type Step, type StepKey,
} from "./pursuitLogic";

const todayIso = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const KIND_CHIP: Record<FileKind, string> = { requirement: "Customer", drawing: "Drawing", bom: "BOM", other: "Other" };
const MANUAL: StepKey[] = ["requirements", "go_no_go", "concept", "bom", "approval", "quote", "follow_up"];

function StepIcon({ s, current }: { s: Step; current: boolean }) {
  const cls = s.status === "done" ? "bg-sent text-white" : s.status === "skipped" ? "bg-line text-muted"
    : current ? "bg-navy text-white ring-4 ring-fixture-soft" : "border-2 border-line bg-white text-muted";
  return (
    <span className={`grid size-6 shrink-0 place-items-center rounded-full text-xs font-bold ${cls}`} aria-hidden="true">
      {s.status === "done" ? "✓" : s.status === "skipped" ? "–" : ""}
    </span>
  );
}

export default function PursuitView() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { isAdmin } = useAuth();
  const { data: p, error, reload } = useLoad(() => api<Pursuit>(`/api/v1/pursuits/${id}`), [id]);
  const { data: opts } = useLoad(() => api<PursuitOptions>("/api/v1/pursuits/options"), []);
  const [busy, setBusy] = useState("");
  const [answers, setAnswers] = useState<{ q: string; a: string }[] | null>(null);
  const [newQ, setNewQ] = useState("");
  const [note, setNote] = useState({ noted_on: todayIso(), text: "", next_on: "" });
  const [kind, setKind] = useState<FileKind>("requirement");
  const [goDialog, setGoDialog] = useState(false);
  const [outcome, setOutcome] = useState<"won" | "lost" | null>(null);
  const [priceQ, setPriceQ] = useState("");
  const [prices, setPrices] = useState<PriceCheck | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  if (error) return <ErrorNote message={error} />;
  if (!p) return <Spinner />;

  const reqs = answers ?? p.requirements ?? [];
  const reqChanged = answers !== null;
  const open = p.status === "open";
  const cur = p.current_step;

  async function run(key: string, fn: () => Promise<unknown>, done?: string) {
    setBusy(key);
    try {
      await fn();
      if (done) toast(done);
      return true;
    } catch (e) {
      toast((e as Error).message);
      return false;
    } finally {
      setBusy("");
    }
  }

  const step = (key: StepKey, action: "done" | "skip" | "reopen", extra: Record<string, unknown> = {}, msg?: string) =>
    run(`step-${key}-${action}`, async () => { await put(`/api/v1/pursuits/${p.id}/steps/${key}`, { action, ...extra }); await reload(); }, msg);

  const saveReqs = (done: boolean) => run(done ? "req-done" : "req", async () => {
    await put(`/api/v1/pursuits/${p.id}/requirements`, { items: reqs, done });
    setAnswers(null);
    await reload();
  }, done ? "Requirements gathered" : "Checklist saved");

  const upload = (files: File[], k: FileKind = kind) => {
    const big = tooBig(files);
    if (big) return toast(big);
    run("upload", async () => { await uploadFiles(`/api/v1/pursuits/${p.id}/files?kind=${k}`, files); await reload(); },
      `Uploaded ${files.length} file${files.length === 1 ? "" : "s"}`);
  };

  const linkQuote = (quote_id: string | null) => run("quote", async () => {
    await put(`/api/v1/pursuits/${p.id}/quote`, { quote_id });
    await reload();
  }, quote_id ? "Quotation linked" : "Quotation unlinked");

  const checkPrices = (e: React.FormEvent) => {
    e.preventDefault();
    if (!priceQ.trim()) return;
    run("price", async () => setPrices(await api<PriceCheck>(`/api/v1/pursuits/price-check?q=${encodeURIComponent(priceQ)}`)));
  };

  const quotes = (opts?.quotes ?? []).filter((q) => !p.customer_id || q.customer_id === p.customer_id);
  const drawings = (p.files ?? []).filter((f) => f.kind === "drawing").length;

  /** The buttons for the step the enquiry is on now. */
  const nowActions = (key: StepKey) => {
    switch (key) {
      case "requirements":
        return <Button busy={busy === "req-done"} onClick={() => saveReqs(true)}>Mark requirements gathered</Button>;
      case "go_no_go":
        return <Button onClick={() => setGoDialog(true)}>Decide go / no-go</Button>;
      case "concept":
        return <>
          <Button variant="secondary" busy={busy === "upload"} onClick={() => { setKind("drawing"); fileInput.current?.click(); }}>Upload concept drawing</Button>
          <Button busy={busy === "step-concept-done"} disabled={!drawings}
            title={drawings ? undefined : "Upload the drawing first"} onClick={() => step("concept", "done", {}, "Concept drawing done")}>Mark done</Button>
          <Button variant="secondary" busy={busy === "step-concept-skip"} onClick={() => step("concept", "skip", { note: "Not needed" }, "Skipped")}>Not needed</Button>
        </>;
      case "bom":
        return <>
          {p.quotes
            ? <Button variant="secondary" onClick={() => navigate(`/quotes/${p.quotes!.id}/pricing`)}>Open cost sheet</Button>
            : <Button variant="secondary" onClick={() => navigate("/quotes/new")}>New quotation</Button>}
          <Button busy={busy === "step-bom-done"} onClick={() => step("bom", "done", {}, "BOM and pricing done")}>Mark done</Button>
        </>;
      case "approval":
        return isAdmin
          ? <Button busy={busy === "step-approval-done"} onClick={() => step("approval", "done", {}, "Price approved")}>Approve price</Button>
          : <p className="text-sm font-medium text-draft">Waiting for an admin to approve the price.</p>;
      case "quote":
        return <>
          {p.quotes && <Button variant="secondary" onClick={() => navigate(`/quotes/${p.quotes!.id}`)}>Open quotation</Button>}
          <Button busy={busy === "step-quote-done"} onClick={() => step("quote", "done", {}, "Quote submitted")}>Mark submitted</Button>
        </>;
      case "follow_up":
        return <>
          <Button variant="secondary" onClick={() => document.getElementById("followup-text")?.focus()}>Add a follow-up</Button>
          <Button busy={busy === "step-follow_up-done"} onClick={() => step("follow_up", "done", {}, "Follow-up done")}>Customer has decided</Button>
        </>;
      case "result":
        return <>
          <Button onClick={() => setOutcome("won")}>We won it</Button>
          <Button variant="secondary" onClick={() => setOutcome("lost")}>We lost it</Button>
        </>;
      default:
        return null;
    }
  };

  return (
    <div>
      <Link to="/pursuits" className="text-sm font-medium text-navy hover:underline">← New Requirement</Link>
      <div className="mt-2 mb-5 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-navy">{p.title}</h1>
          <p className="mt-0.5 font-medium">{p.party}{!p.customer_id && <span className="font-normal text-muted"> · new company</span>}</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-sm">
            <PursuitBadge status={p.status} label={statusText(p)} />
            <span className="text-muted">{p.enq_no}</span>
            {open && <span className="font-medium">{standing(p)}</span>}
            {p.quote_overdue && <span className="font-semibold text-danger">Quote overdue</span>}
            {p.follow_up_due && <span className="font-semibold text-danger">Follow-up due</span>}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {open && cur !== "result" && <Button variant="secondary" onClick={() => setOutcome("won")}>Record won / lost</Button>}
          {!open && <Button variant="secondary" busy={busy === "reopen"} onClick={() => run("reopen", async () => {
            await post(`/api/v1/pursuits/${p.id}/reopen`); await reload(); }, "Reopened")}>Reopen</Button>}
          <Button variant="secondary" onClick={() => navigate(`/pursuits/${p.id}/edit`)}>Edit</Button>
          <Button variant="secondary" busy={busy === "delete"} onClick={() => {
            if (!confirm(`Delete enquiry ${p.enq_no} with its files and follow-ups?`)) return;
            run("delete", async () => { await del(`/api/v1/pursuits/${p.id}`); navigate("/pursuits"); }, "Deleted");
          }}>Delete</Button>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
        <div className="space-y-4">
          {open && cur && (
            <section className="rounded-lg border-2 border-navy bg-fixture-soft/40 p-4" aria-label="Next step">
              <p className="text-xs font-semibold tracking-wide text-muted uppercase">Now</p>
              <h2 className="text-lg font-bold text-navy">{stepOf(p, cur)?.name}</h2>
              <p className="mt-1 text-sm">{STEP_HINT[cur]}</p>
              <div className="mt-3 flex flex-wrap items-center gap-2">{nowActions(cur)}</div>
            </section>
          )}
          {!open && (
            <section className={`rounded-lg border p-4 ${p.status === "won" ? "border-sent bg-sent-soft" : "border-line bg-paper"}`}>
              <p className="font-semibold">{p.status === "won" ? "Won" : p.status === "lost" ? "Lost" : "Not pursued"}
                {p.closed_on && <span className="font-normal text-muted"> on {formatDate(p.closed_on)}</span>}</p>
              {p.outcome_note && <p className="mt-1 text-sm whitespace-pre-line">{p.outcome_note}</p>}
              {p.customer_pos && (
                <p className="mt-1 text-sm">Customer PO <Link to={`/customer-pos/${p.customer_pos.id}`} className="font-semibold text-navy hover:underline">{p.customer_pos.po_no}</Link></p>
              )}
            </section>
          )}

          <Panel title="Requirements" actions={stepOf(p, "requirements")?.status === "done" ? <span className="text-xs font-semibold text-sent">✓ Gathered</span> : undefined}>
            {reqs.length === 0 && <p className="text-sm text-muted">No questions. Add one below.</p>}
            <ol className="space-y-3">
              {reqs.map((r, i) => (
                <li key={i}>
                  <label htmlFor={`req-${i}`} className="mb-1 flex items-start justify-between gap-2 text-sm font-medium">
                    <span><span className="text-muted">{i + 1}.</span> {r.q}</span>
                    <button type="button" className="text-xs font-normal text-muted hover:text-danger" aria-label={`Remove question ${i + 1}`}
                      onClick={() => setAnswers(reqs.filter((_, j) => j !== i))}>Remove</button>
                  </label>
                  <Textarea id={`req-${i}`} rows={1} value={r.a} placeholder="Answer"
                    onChange={(e) => setAnswers(reqs.map((x, j) => (j === i ? { ...x, a: e.target.value } : x)))} />
                </li>
              ))}
            </ol>
            <div className="mt-3 flex flex-wrap gap-2">
              <Input aria-label="Add a question" placeholder="Add a question for this enquiry" value={newQ} className="sm:max-w-sm"
                onChange={(e) => setNewQ(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && newQ.trim()) { e.preventDefault(); setAnswers([...reqs, { q: newQ.trim(), a: "" }]); setNewQ(""); } }} />
              <Button variant="secondary" disabled={!newQ.trim()} onClick={() => { setAnswers([...reqs, { q: newQ.trim(), a: "" }]); setNewQ(""); }}>Add</Button>
              <span className="flex-1" />
              {reqChanged && <Button variant="secondary" onClick={() => setAnswers(null)}>Undo</Button>}
              <Button busy={busy === "req"} disabled={!reqChanged} onClick={() => saveReqs(false)}>Save answers</Button>
            </div>
          </Panel>

          <Panel title="Quotation and pricing">
            {p.quotes ? (
              <div className="flex flex-wrap items-center gap-3">
                <div className="min-w-0 flex-1">
                  <Link to={`/quotes/${p.quotes.id}`} className="font-semibold text-navy hover:underline">{p.quotes.ref_no}</Link>
                  <p className="text-sm text-muted">{formatDate(p.quotes.quote_date)} · {p.quotes.status === "sent" ? "Sent" : "Draft"} · {formatMoney(p.quotes.subtotal, p.quotes.currency)}</p>
                </div>
                <Button variant="secondary" onClick={() => navigate(`/quotes/${p.quotes!.id}/pricing`)}>Cost sheet</Button>
                <Button variant="secondary" busy={busy === "quote"} onClick={() => linkQuote(null)}>Unlink</Button>
              </div>
            ) : (
              <div className="flex flex-wrap items-end gap-2">
                <Field label="Link the quotation for this enquiry" className="min-w-64 flex-1">{(fid) => (
                  <Select id={fid} value="" onChange={(e) => e.target.value && linkQuote(e.target.value)}>
                    <option value="">{quotes.length ? "Pick a quotation…" : p.customer_id ? "No quotations for this customer yet" : "Pick a quotation…"}</option>
                    {quotes.map((q) => <option key={q.id} value={q.id}>{q.ref_no} · {q.customer} · {formatDate(q.quote_date)} · {q.status === "sent" ? "sent" : "draft"}</option>)}
                  </Select>
                )}</Field>
                <Button variant="secondary" onClick={() => navigate("/quotes/new")}>New quotation</Button>
              </div>
            )}
            <p className="mt-2 text-xs text-muted">BOM and pricing completes itself once the quotation has a cost sheet; Quote submitted once it is marked sent.</p>

            <form onSubmit={checkPrices} className="mt-4 border-t border-line pt-4">
              <p className="mb-1 text-sm font-medium text-muted">Check our prices: what we paid on vendor POs and what is in stock</p>
              <div className="flex flex-wrap gap-2">
                <Input type="search" aria-label="Part name or part no" placeholder="Part name or part no, e.g. proximity sensor" className="sm:max-w-sm"
                  value={priceQ} onChange={(e) => setPriceQ(e.target.value)} />
                <Button type="submit" variant="secondary" busy={busy === "price"}>Check</Button>
              </div>
              {prices && <PriceResults r={prices} />}
            </form>
          </Panel>

          <Panel title={`Documents (${p.files?.length ?? 0})`}>
            {(p.files ?? []).length > 0 && (
              <ul className="mb-3 divide-y divide-line">
                {p.files!.map((f) => (
                  <li key={f.id} className="flex flex-wrap items-center gap-3 py-2.5">
                    <span className="w-16 rounded-md bg-paper px-1 py-1 text-center text-[11px] font-semibold text-navy">{KIND_CHIP[f.kind]}</span>
                    <div className="min-w-0 flex-1">
                      <button type="button" className="block max-w-full truncate text-left font-medium text-navy hover:underline"
                        onClick={() => openPursuitFile(p.id, f).catch((e) => toast(e.message))}>{f.name}</button>
                      <p className="text-xs text-muted">{FILE_KIND_LABELS[f.kind]} · {formatSize(f.size)} · added {formatDate(f.created_at.slice(0, 10))}</p>
                    </div>
                    <Button variant="secondary" busy={busy === `dl-${f.id}`} onClick={() => run(`dl-${f.id}`, () => downloadFile(`/api/v1/pursuits/${p.id}/files/${f.id}`))}>
                      <span className="inline-flex items-center gap-1.5">{DOWNLOAD_ICON}Download</span>
                    </Button>
                    <button type="button" aria-label={`Delete ${f.name}`} title="Delete file"
                      className="grid size-9 place-items-center rounded-md border border-line text-danger hover:bg-danger-soft"
                      onClick={() => {
                        if (!confirm(`Delete ${f.name}?`)) return;
                        run(`rm-${f.id}`, async () => { await del(`/api/v1/pursuits/${p.id}/files/${f.id}`); await reload(); }, "File deleted");
                      }}>✕</button>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <Select aria-label="Kind of file" value={kind} onChange={(e) => setKind(e.target.value as FileKind)} className="sm:w-60">
                {(Object.entries(FILE_KIND_LABELS) as [FileKind, string][]).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </Select>
              <Button variant="secondary" busy={busy === "upload"} onClick={() => fileInput.current?.click()}>Upload documents</Button>
              <span className="text-xs text-muted">Any type, up to 50 MB each</span>
              <input ref={fileInput} type="file" multiple hidden onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                e.target.value = "";
                if (files.length) upload(files);
              }} />
            </div>
          </Panel>

          <Panel title="Follow-ups">
            <form className="mb-3 grid gap-2 sm:grid-cols-[9.5rem_1fr]" onSubmit={(e) => {
              e.preventDefault();
              if (!note.text.trim()) return toast("Write what happened first");
              run("note", async () => {
                await post(`/api/v1/pursuits/${p.id}/notes`, { ...note, next_on: note.next_on || null });
                setNote({ noted_on: todayIso(), text: "", next_on: "" });
                await reload();
              }, "Follow-up added");
            }}>
              <Input type="date" aria-label="Date" value={note.noted_on} onChange={(e) => setNote({ ...note, noted_on: e.target.value })} />
              <Textarea id="followup-text" aria-label="What happened" rows={2} placeholder="e.g. Called Mr. Rao, they are comparing with one more vendor"
                value={note.text} onChange={(e) => setNote({ ...note, text: e.target.value })} />
              <label className="flex flex-wrap items-center gap-2 text-sm text-muted sm:col-start-2">
                <span className="whitespace-nowrap">Next follow-up</span>
                <Input type="date" aria-label="Next follow-up" className="w-44" value={note.next_on} onChange={(e) => setNote({ ...note, next_on: e.target.value })} />
                <span className="flex-1" />
                <Button type="submit" busy={busy === "note"} className="whitespace-nowrap">Add follow-up</Button>
              </label>
            </form>
            {(p.notes ?? []).length === 0 ? <p className="text-sm text-muted">No follow-ups yet.</p> : (
              <ol className="space-y-2 border-l-2 border-line pl-4">
                {p.notes!.map((n) => (
                  <li key={n.id} className="relative text-sm">
                    <span className="absolute top-1.5 -left-[1.3rem] size-2 rounded-full bg-navy" aria-hidden="true" />
                    <span className="font-semibold text-navy">{formatDate(n.noted_on)}</span>
                    <span className="text-muted"> · {n.author_name}</span>
                    <p className="whitespace-pre-line">{n.text}</p>
                    {n.next_on && <p className="text-xs text-muted">Next follow-up {formatDate(n.next_on)}</p>}
                    <button type="button" className="text-xs text-danger hover:underline" onClick={() => {
                      if (!confirm("Delete this follow-up?")) return;
                      run(`rmn-${n.id}`, async () => { await del(`/api/v1/pursuits/${p.id}/notes/${n.id}`); await reload(); });
                    }}>Delete</button>
                  </li>
                ))}
              </ol>
            )}
          </Panel>
        </div>

        <div className="space-y-4 self-start">
          <Panel title="Steps">
            <ol className="space-y-2.5">
              {p.steps.map((s) => {
                const isCur = open && cur === s.key;
                return (
                  <li key={s.key} className="flex gap-2.5">
                    <StepIcon s={s} current={isCur} />
                    <div className="min-w-0 flex-1 text-sm">
                      <p className={`font-medium ${isCur ? "text-navy" : s.status === "pending" ? "text-muted" : ""}`}>
                        {s.name}{s.optional && <span className="font-normal text-muted"> (optional)</span>}
                      </p>
                      {s.status !== "pending" && (
                        <p className="text-xs text-muted">
                          {s.status === "skipped" ? "Skipped" : "Done"}{s.on ? ` ${formatDate(s.on)}` : ""}{s.by ? ` · ${s.by}` : ""}{s.auto ? " · automatic" : ""}
                        </p>
                      )}
                      {s.note && s.status !== "pending" && <p className="text-xs whitespace-pre-line">{s.note}</p>}
                      {open && s.status !== "pending" && !s.auto && MANUAL.includes(s.key) && (s.key !== "approval" || isAdmin) && (
                        <button type="button" className="text-xs text-navy hover:underline" onClick={() => step(s.key, "reopen", {}, "Step reopened")}>Undo</button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          </Panel>

          <Panel title="Details">
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
              <dt className="text-muted">Customer</dt><dd className="font-medium">{p.party}</dd>
              {(p.region || p.customers?.state) && (<><dt className="text-muted">Region</dt><dd>{p.region || p.customers?.state}</dd></>)}
              {p.address && (<><dt className="text-muted">Address</dt><dd className="whitespace-pre-line">{p.address}</dd></>)}
              <dt className="text-muted">What they want</dt><dd>{p.enquiry_type ? ENQUIRY_TYPE_LABELS[p.enquiry_type] : "—"}</dd>
              {p.contact_name && (<><dt className="text-muted">Contact</dt><dd>{p.contact_name}</dd></>)}
              {p.contact_phone && (<><dt className="text-muted">Phone</dt><dd><a href={`tel:${p.contact_phone}`} className="text-navy hover:underline">{p.contact_phone}</a></dd></>)}
              {p.contact_email && (<><dt className="text-muted">Email</dt><dd className="break-all"><a href={`mailto:${p.contact_email}`} className="text-navy hover:underline">{p.contact_email}</a></dd></>)}
              <dt className="text-muted">Came by</dt><dd>{SOURCE_LABELS[p.source]}</dd>
              <dt className="text-muted">Received</dt><dd>{formatDate(p.received_on)}</dd>
              <dt className="text-muted">Quote due</dt><dd className={p.quote_overdue ? "font-semibold text-danger" : ""}>{p.quote_due_on ? formatDate(p.quote_due_on) : "—"}</dd>
              <dt className="text-muted">Handled from ETS</dt><dd>{p.owner_name || "—"}</dd>
              <dt className="text-muted">Target value</dt><dd>{p.est_value != null ? formatMoney(p.est_value, p.currency) : "—"}</dd>
            </dl>
            {p.description && <p className="mt-3 border-t border-line pt-3 text-sm whitespace-pre-line">{p.description}</p>}
          </Panel>
        </div>
      </div>

      {goDialog && <GoDialog onClose={() => setGoDialog(false)} onDecide={async (go, why) => {
        if (await step("go_no_go", "done", { go, note: why }, go ? "Going ahead" : "Marked not pursued")) setGoDialog(false);
      }} />}
      {outcome && <OutcomeDialog p={p} initial={outcome} onClose={() => setOutcome(null)} onSaved={async () => { setOutcome(null); await reload(); }} />}
    </div>
  );
}

interface PriceCheck {
  po_lines: { description: string; part_no: string; unit: string; qty: number; unit_price: number; po_no: string; po_date: string | null; vendor: string }[];
  stock: { code: string; name: string; part_no: string; unit: string; on_hand: number }[];
}

function PriceResults({ r }: { r: PriceCheck }) {
  if (!r.po_lines.length && !r.stock.length) return <p className="mt-2 text-sm text-muted">Not bought before and not in stock. Check the price online.</p>;
  return (
    <div className="mt-3 space-y-3">
      {r.po_lines.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[34rem] text-sm">
            <thead className="text-left text-navy"><tr className="border-b border-line">
              <th className="py-1.5 pr-2">Bought</th><th className="py-1.5 pr-2">Vendor</th><th className="py-1.5 pr-2">PO</th><th className="py-1.5 text-right">Rate</th>
            </tr></thead>
            <tbody className="divide-y divide-line">
              {r.po_lines.map((l, i) => (
                <tr key={i}>
                  <td className="py-1.5 pr-2">{l.description}{l.part_no && <span className="block text-xs text-muted">{l.part_no}</span>}</td>
                  <td className="py-1.5 pr-2">{l.vendor}</td>
                  <td className="py-1.5 pr-2 whitespace-nowrap">{l.po_no}<span className="block text-xs text-muted">{l.po_date ? formatDate(l.po_date) : ""} · {l.qty} {l.unit}</span></td>
                  <td className="py-1.5 text-right font-semibold whitespace-nowrap tabular-nums">{formatMoney(l.unit_price)}/{l.unit}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {r.stock.length > 0 && (
        <ul className="space-y-1 text-sm">
          {r.stock.map((s) => (
            <li key={s.code}><span className="font-medium">In stock:</span> {s.code} · {s.name}{s.part_no ? ` · ${s.part_no}` : ""} ·{" "}
              <span className={s.on_hand > 0 ? "font-semibold" : "font-semibold text-danger"}>{s.on_hand} {s.unit}</span></li>
          ))}
        </ul>
      )}
    </div>
  );
}

function GoDialog({ onClose, onDecide }: { onClose: () => void; onDecide: (go: boolean, why: string) => Promise<void> }) {
  const [go, setGo] = useState<boolean | null>(null);
  const [why, setWhy] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Modal open onClose={onClose} title="Go / no-go" footer={<>
      <Button variant="secondary" onClick={onClose}>Cancel</Button>
      <Button busy={busy} disabled={go === null || (go === false && !why.trim())}
        onClick={async () => { setBusy(true); await onDecide(go!, why); setBusy(false); }}>Save decision</Button>
    </>}>
      <fieldset className="space-y-2">
        <legend className="mb-2 text-sm text-muted">Do we quote for this enquiry?</legend>
        <label className="flex items-center gap-2"><input type="radio" name="go" checked={go === true} onChange={() => setGo(true)} /> Yes, go ahead</label>
        <label className="flex items-center gap-2"><input type="radio" name="go" checked={go === false} onChange={() => setGo(false)} /> No, don't pursue it</label>
      </fieldset>
      <Field label={go === false ? "Why not? (needed)" : "Note (optional)"} className="mt-3">{(fid) => (
        <Textarea id={fid} rows={3} value={why} onChange={(e) => setWhy(e.target.value)}
          placeholder={go === false ? "e.g. Outside our field, budget too low, delivery not possible" : ""} />
      )}</Field>
    </Modal>
  );
}

function OutcomeDialog({ p, initial, onClose, onSaved }: { p: Pursuit; initial: "won" | "lost"; onClose: () => void; onSaved: () => Promise<void> }) {
  const toast = useToast();
  const [result, setResult] = useState(initial);
  const [form, setForm] = useState({ note: "", po_no: "", po_date: todayIso(), amount: p.quotes?.subtotal ? String(p.quotes.subtotal) : p.est_value != null ? String(p.est_value) : "" });
  const [busy, setBusy] = useState(false);
  async function save() {
    if (result === "lost" && !form.note.trim()) return toast("Write why it was lost");
    const amount = form.amount.trim() ? Number(form.amount.replace(/,/g, "")) : null;
    if (amount !== null && Number.isNaN(amount)) return toast("The PO value must be a number");
    setBusy(true);
    try {
      await post(`/api/v1/pursuits/${p.id}/outcome`, { result, note: form.note, po_no: result === "won" ? form.po_no : "",
        po_date: result === "won" && form.po_no ? form.po_date : null, amount: result === "won" ? amount : null });
      toast(result === "won" ? (form.po_no ? `Won · customer PO ${form.po_no} added` : "Marked won") : "Marked lost");
      await onSaved();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open onClose={onClose} title="Won or lost" footer={<>
      <Button variant="secondary" onClick={onClose}>Cancel</Button>
      <Button busy={busy} onClick={save}>Save</Button>
    </>}>
      <div className="mb-3 flex gap-4">
        <label className="flex items-center gap-2"><input type="radio" name="result" checked={result === "won"} onChange={() => setResult("won")} /> We won it</label>
        <label className="flex items-center gap-2"><input type="radio" name="result" checked={result === "lost"} onChange={() => setResult("lost")} /> We lost it</label>
      </div>
      {result === "won" && (
        <div className="mb-3 grid gap-3 sm:grid-cols-2">
          <Field label="Customer PO no (optional)" hint={p.customer_id ? "Adds it to Customer POs" : "Pick a saved customer on the enquiry first"}>{(fid) => (
            <Input id={fid} value={form.po_no} disabled={!p.customer_id} onChange={(e) => setForm({ ...form, po_no: e.target.value })} />
          )}</Field>
          <Field label="PO date">{(fid) => <Input id={fid} type="date" value={form.po_date} disabled={!form.po_no} onChange={(e) => setForm({ ...form, po_date: e.target.value })} />}</Field>
          <Field label={`PO value (${p.currency})`}>{(fid) => <Input id={fid} inputMode="decimal" value={form.amount} disabled={!form.po_no} onChange={(e) => setForm({ ...form, amount: e.target.value })} />}</Field>
        </div>
      )}
      <Field label={result === "lost" ? "Why was it lost? (needed)" : "Note (optional)"}>{(fid) => (
        <Textarea id={fid} rows={3} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })}
          placeholder={result === "lost" ? "e.g. Price higher than competitor, delivery time, project dropped" : ""} />
      )}</Field>
    </Modal>
  );
}
