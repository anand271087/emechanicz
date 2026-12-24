import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Button, ErrorNote, Input, Panel, Select, Spinner, Textarea, useToast } from "../../components/ui";
import { api, del, downloadFile, post, put, uploadFiles } from "../../lib/api";
import { formatDate, formatMoney } from "../../lib/inr";
import { useLoad } from "../../lib/useLoad";
import { formatSize } from "../customer-pos/cpoLogic";
import { DOWNLOAD_ICON, UPLOAD_ICON } from "../customer-pos/FileDrop";
import {
  ENQUIRY_TYPE_LABELS, fileKindText, openPursuitFile, SOURCE_LABELS, stepOf, tooBig,
  type FileKind, type Pursuit, type PursuitFile, type PursuitOptions, type Requirement, type Step, type StepKey,
} from "./pursuitLogic";
import FollowUpLight from "./FollowUpLight";
import KindPicker from "./KindPicker";
import PursuitForm from "./PursuitForm";

const todayIso = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const KIND_CHIP: Record<FileKind, string> = { requirement: "Customer", drawing: "Drawing", bom: "BOM / spec", other: "Other" };

function StepIcon({ s, current }: { s: Step; current: boolean }) {
  const cls = s.status === "done" ? "bg-sent text-white" : s.status === "skipped" ? "bg-line text-muted"
    : current ? "bg-navy text-white ring-4 ring-fixture-soft" : "border-2 border-line bg-white text-muted";
  return (
    <span className={`grid size-6 shrink-0 place-items-center rounded-full text-xs font-bold ${cls}`} aria-hidden="true">
      {s.status === "done" ? "✓" : s.status === "skipped" ? "–" : ""}
    </span>
  );
}

/** The answer box for one requirement question, by its kind. */
function Answer({ r, id, onChange, flag = false }: { r: Requirement; id: string; onChange: (a: string) => void; flag?: boolean }) {
  // A missing answer (requirements marked gathered, nothing filled in) is outlined in red: ask the customer.
  const C = `py-1! text-sm! ${flag ? "border-danger! bg-danger-soft/40" : ""}`;
  switch (r.kind) {
    case "date":
      return <Input id={id} type="date" className={C} value={r.a} onChange={(e) => onChange(e.target.value)} />;
    case "yesno":
      return (
        <Select id={id} className={C} value={r.a} onChange={(e) => onChange(e.target.value)}>
          <option value="">Pick…</option><option>Yes</option><option>No</option>
        </Select>
      );
    case "choice":
      return (
        <Select id={id} className={C} value={r.a} onChange={(e) => onChange(e.target.value)}>
          <option value="">{r.hint || "Pick…"}</option>
          {[...(r.a && !(r.options ?? []).includes(r.a) ? [r.a] : []), ...(r.options ?? [])].map((o) => <option key={o}>{o}</option>)}
        </Select>
      );
    default:
      return <Input id={id} className={C} value={r.a} placeholder={r.hint || "Answer"} onChange={(e) => onChange(e.target.value)} />;
  }
}

export default function PursuitView() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { data: p, error, reload } = useLoad(() => api<Pursuit>(`/api/v1/pursuits/${id}`), [id]);
  const { data: opts } = useLoad(() => api<PursuitOptions>("/api/v1/pursuits/options"), []);
  const [busy, setBusy] = useState("");
  const [editing, setEditing] = useState(false);
  // On a wide screen the two columns reach the bottom of the window; a box that has more than fits scrolls inside.
  const cols = useRef<HTMLDivElement>(null);
  const [colsHeight, setColsHeight] = useState<number | null>(null);
  useEffect(() => {
    const fit = () => {
      const el = cols.current;
      if (!el || window.innerWidth < 1024) return setColsHeight(null);
      const top = el.getBoundingClientRect().top + window.scrollY;
      setColsHeight(Math.max(480, window.innerHeight - top - 40)); // 40 = the page's bottom padding
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  });
  const [answers, setAnswers] = useState<Requirement[] | null>(null);
  const [newQ, setNewQ] = useState("");
  const [note, setNote] = useState({ noted_on: todayIso(), text: "", next_on: "" });
  const [kinds, setKinds] = useState<FileKind[]>(["requirement"]);
  const [otherText, setOtherText] = useState("");
  const [docsOpen, setDocsOpen] = useState(true);
  const [dropping, setDropping] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [delivery, setDelivery] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const target = useRef<{ kinds: FileKind[]; question: string }>({ kinds: ["requirement"], question: "" });

  if (error) return <ErrorNote message={error} />;
  if (!p) return <Spinner />;

  const reqs = answers ?? p.requirements ?? [];
  const reqChanged = answers !== null;
  const open = p.status === "open";
  const cur = p.current_step;
  const files = p.files ?? [];
  const reqDone = stepOf(p, "requirements")?.status === "done";
  const quoteDone = stepOf(p, "quote")?.status === "done";
  /** "Delivery expected by" is shown under Follow-ups, not with the other questions. */
  const di = reqs.findIndex((r) => r.key === "delivery");
  const missing = reqs.filter((r) => !(r.a ?? "").trim()).length;
  /** Ticked documents (only ones still on the enquiry). */
  const sel = picked.filter((fid) => files.some((f) => f.id === fid));
  const togglePick = (fid: string) => setPicked(sel.includes(fid) ? sel.filter((x) => x !== fid) : [...sel, fid]);
  const questionOf = (f: PursuitFile) => (f.question ? reqs.find((r) => r.key === f.question)?.q : undefined);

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

  const step = (key: StepKey, action: "done" | "reopen", msg?: string) =>
    run(`step-${key}-${action}`, async () => { await put(`/api/v1/pursuits/${p.id}/steps/${key}`, { action }); await reload(); }, msg);

  const saveReqs = (done: boolean) => run(done ? "req-done" : "req", async () => {
    await put(`/api/v1/pursuits/${p.id}/requirements`, { items: reqs, done });
    setAnswers(null);
    await reload();
  }, done ? "Requirements gathered" : "Answers saved");

  const setGathered = (yes: boolean) => (yes ? saveReqs(true) : step("requirements", "reopen", "Requirements reopened"));

  const generate = () => run("gen", async () => {
    await post(`/api/v1/pursuits/${p.id}/generate-quote`, {});
    await reload();
  }, "Quotation generated");

  /** Saves the delivery date at once, with the saved answers (unsaved edits to other questions stay unsaved). */
  const saveDelivery = (v: string) => {
    setDelivery(v);
    if (v && !(/^\d{4}-\d{2}-\d{2}$/.test(v) && v >= "2000")) return;
    const withDate = (list: Requirement[]) => list.map((x) => (x.key === "delivery" ? { ...x, a: v } : x));
    run("delivery", async () => {
      await put(`/api/v1/pursuits/${p.id}/requirements`, { items: withDate(p.requirements ?? []), done: false });
      if (answers) setAnswers(withDate(answers));
      await reload();
      setDelivery(null);
    }, "Delivery date saved");
  };

  const downloadPicked = () => run("dl-picked", async () => {
    for (const fid of sel) await downloadFile(`/api/v1/pursuits/${p.id}/files/${fid}`);
  });
  const deletePicked = () => {
    if (!confirm(`Delete ${sel.length} selected file${sel.length === 1 ? "" : "s"}?`)) return;
    run("rm-picked", async () => {
      const failed: string[] = [];
      for (const fid of sel) {
        try { await del(`/api/v1/pursuits/${p.id}/files/${fid}`); } catch { failed.push(files.find((f) => f.id === fid)?.name ?? fid); }
      }
      setPicked([]);
      await reload();
      if (failed.length) throw new Error(`Not deleted (only who uploaded it or an admin can): ${failed.join(", ")}`);
    }, "Selected files deleted");
  };

  /** Why the panel's upload can't go yet: no kind ticked, or "Other" without saying what it is. */
  const kindsMissing = !kinds.length ? "Pick what the documents are first." : kinds.includes("other") && !otherText.trim() ? "Say what the other documents are." : "";
  /** Opens the file picker; the files go up as `ks`, attached to a question when one is given. */
  const pick = (ks: FileKind[], question = "") => {
    target.current = { kinds: ks, question };
    fileInput.current?.click();
  };
  const upload = (list: File[]) => {
    const big = tooBig(list);
    if (big) return toast(big);
    const { kinds: ks, question } = target.current;
    const other = !question && ks.includes("other") ? `&note=${encodeURIComponent(otherText.trim())}` : "";
    run(`upload-${question}`, async () => {
      await uploadFiles(`/api/v1/pursuits/${p.id}/files?kind=${ks[0]}&kinds=${ks.join(",")}&question=${encodeURIComponent(question)}${other}`, list);
      await reload();
    }, `Uploaded ${list.length} file${list.length === 1 ? "" : "s"}`);
  };

  const linkQuote = (quote_id: string | null) => run("quote", async () => {
    await put(`/api/v1/pursuits/${p.id}/quote`, { quote_id });
    await reload();
  }, quote_id ? "Quotation linked" : "Quotation unlinked");

  const quotes = (opts?.quotes ?? []).filter((q) => !p.customer_id || q.customer_id === p.customer_id);
  const setAnswer = (i: number, a: string) => setAnswers(reqs.map((x, j) => (j === i ? { ...x, a } : x)));
  const addQuestion = () => { setAnswers([...reqs, { q: newQ.trim(), a: "", kind: "text" }]); setNewQ(""); };

  const fileChip = (f: PursuitFile) => (
    <span key={f.id} className="inline-flex max-w-40 items-center gap-1 rounded-md border border-line bg-paper pr-1 pl-1.5 text-[11px] font-normal">
      <button type="button" className="truncate font-medium text-navy hover:underline" title={`Open ${f.name}`}
        onClick={() => openPursuitFile(p.id, f).catch((e) => toast(e.message))}>{f.name}</button>
      <button type="button" aria-label={`Delete ${f.name}`} className="px-1 text-danger hover:bg-danger-soft"
        onClick={() => {
          if (!confirm(`Delete ${f.name}?`)) return;
          run(`rm-${f.id}`, async () => { await del(`/api/v1/pursuits/${p.id}/files/${f.id}`); await reload(); }, "File deleted");
        }}>✕</button>
    </span>
  );

  /** The Details panel: every field is listed; an empty one shows a red "To fill" that opens the edit pop-up. */
  const region = p.region || p.customers?.state;
  const details: { label: string; value: ReactNode | null }[] = [
    { label: "Customer", value: p.party ? <span className="font-medium">{p.party}</span> : null },
    { label: "Region", value: region || null },
    { label: "Address", value: p.address ? <span className="whitespace-pre-line">{p.address}</span> : null },
    { label: "What they want", value: p.enquiry_type ? ENQUIRY_TYPE_LABELS[p.enquiry_type] : null },
    { label: "Contact", value: p.contact_name || null },
    { label: "Phone", value: p.contact_phone ? <a href={`tel:${p.contact_phone}`} className="text-navy hover:underline">{p.contact_phone}</a> : null },
    { label: "Email", value: p.contact_email ? <a href={`mailto:${p.contact_email}`} className="break-all text-navy hover:underline">{p.contact_email}</a> : null },
    { label: "Came by", value: SOURCE_LABELS[p.source] ?? null },
    { label: "Received", value: p.received_on ? formatDate(p.received_on) : null },
    { label: "Quote due", value: p.quote_due_on ? <span className={p.quote_overdue ? "font-semibold text-danger" : ""}>{formatDate(p.quote_due_on)}</span> : null },
    { label: "Handled from ETS", value: p.owner_name || null },
    { label: "Target value", value: p.est_value != null ? formatMoney(p.est_value, p.currency) : <span className="text-muted">Not given</span> },
  ];
  const toFill = details.filter((d) => d.value == null).length;

  return (
    <div>
      <Link to="/pursuits" className="text-sm font-medium text-navy hover:underline">← New Requirement</Link>
      <div className="mt-1 mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3">
          <h1 className="text-xl font-bold text-navy">{p.title}
            <span className="ml-2 text-base font-medium text-ink">· {p.party}{!p.customer_id && <span className="font-normal text-muted"> (new company)</span>}</span></h1>
          <div className="flex flex-wrap items-center gap-2 text-sm empty:hidden">
            {p.quote_overdue && <span className="font-semibold text-danger">Quote overdue</span>}
            {p.follow_up_due && <span className="inline-flex items-center gap-1.5 font-semibold text-danger"><FollowUpLight p={p} />Follow-up due</span>}
            {p.quote_overdue && <span className="rounded-full bg-danger px-2.5 py-0.5 text-xs font-semibold text-white">Quotation overdue</span>}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {open && (quoteDone && p.quotes
            ? <Button onClick={() => navigate(`/quotes/${p.quotes!.id}`)}>Open quotation</Button>
            : <Button busy={busy === "gen"} disabled={!reqDone} onClick={generate}
                title={reqDone ? "Make the draft quotation for this enquiry" : "Tick Requirements gathered first"}>Generate quotation</Button>)}
          <Button variant="secondary" busy={busy === "delete"} onClick={() => {
            if (!confirm(`Delete enquiry ${p.enq_no} with its files and follow-ups?`)) return;
            run("delete", async () => { await del(`/api/v1/pursuits/${p.id}`); navigate("/pursuits"); }, "Deleted");
          }}>Delete</Button>
        </div>
      </div>

      <ol className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-line bg-white px-4 py-2" aria-label="Steps">
        {p.steps.filter((s) => s.key !== "quote").map((s, idx) => {
          const done = s.status === "done";
          return (
            <li key={s.key} className="flex items-center gap-3">
              {idx > 0 && <span className={`h-0.5 w-6 sm:w-12 ${done ? "bg-sent" : "bg-line"}`} aria-hidden="true" />}
              {s.key === "requirements" ? (
                <span className="flex items-center gap-2" title="Set by the Requirements gathered Yes / No below">
                  {/* Shows the Yes / No in the Requirements header; it can't be ticked here. */}
                  <span role="img" aria-label={done ? "Done" : "Not yet"}
                    className={`grid size-5 place-items-center rounded border-2 text-xs font-bold ${done ? "border-sent bg-sent text-white" : "border-line bg-white"}`}>
                    {done ? "✓" : ""}
                  </span>
                  <span className={`text-sm font-medium ${done ? "text-sent" : "text-navy"}`}>{s.name}</span>
                </span>
              ) : (
                <span className="flex items-center gap-2">
                  <StepIcon s={s} current={open && cur === s.key} />
                  <span className={`text-sm font-medium ${done ? "text-sent" : "text-muted"}`}>{s.name}</span>
                </span>
              )}
              {done && (
                <span className="text-xs text-muted">
                  {s.on ? formatDate(s.on) : ""}{s.by ? ` · ${s.by}` : ""}
                </span>
              )}
            </li>
          );
        })}
      </ol>

      <div ref={cols} style={colsHeight ? { height: colsHeight } : undefined} className="grid gap-3 lg:grid-cols-[1fr_21rem]">
        <div className="flex min-h-0 min-w-0 flex-col gap-3 [&>*]:shrink-0">
          {!open && p.status !== "won" && (
            <section className="rounded-lg border border-line bg-paper p-4">
              <p className="font-semibold">{p.status === "lost" ? "Lost" : "Not pursued"}
                {p.closed_on && <span className="font-normal text-muted"> on {formatDate(p.closed_on)}</span>}</p>
              {p.outcome_note && <p className="mt-1 text-sm whitespace-pre-line">{p.outcome_note}</p>}
              <p className="mt-1 text-xs text-muted">To take it up again, set the status back to Quotation in progress.</p>
            </section>
          )}

          <Panel title="Requirements" className="flex min-h-0 flex-1 shrink! flex-col" bodyClassName="flex min-h-0 flex-1 flex-col overflow-y-auto" actions={
            <span className="flex items-center gap-3">
            {reqDone && missing > 0 && (
              <button type="button" title="These questions have no answer yet: ask the customer"
                onClick={() => {
                  const i = reqs.findIndex((x) => !(x.a ?? "").trim());
                  document.getElementById(i === di ? "delivery-input" : `req-${i}`)?.focus();
                }}
                className="inline-flex items-center gap-1.5 rounded-full bg-danger px-3 py-1 text-xs font-semibold text-white hover:bg-danger/90">
                <span className="size-1.5 rounded-full bg-white" aria-hidden="true" />
                {missing} answer{missing === 1 ? "" : "s"} missing: ask the customer
              </button>
            )}
            <label className="flex items-center gap-2 text-sm">
              <span className="text-muted">Requirements gathered</span>
              <select aria-label="Requirements gathered" disabled={!open || busy !== ""}
                value={stepOf(p, "requirements")?.status === "done" ? "yes" : "no"}
                onChange={(e) => setGathered(e.target.value === "yes")}
                className={`rounded-full border px-3 py-1 text-sm font-semibold ${stepOf(p, "requirements")?.status === "done" ? "border-sent/40 bg-sent/10 text-sent" : "border-line bg-paper text-ink"}`}>
                <option value="no">No</option>
                <option value="yes">Yes</option>
              </select>
            </label>
            </span>}>
            {reqs.length === 0 && <p className="text-sm text-muted">No questions. Add one below.</p>}
            <ol className="grid flex-1 content-evenly gap-x-4 gap-y-1 md:grid-cols-2">
              {reqs.map((r, i) => {
                if (i === di) return null;
                const n = di >= 0 && i > di ? i : i + 1;
                const attached = files.filter((f) => r.key && f.question === r.key);
                return (
                  <li key={r.key || i} className="flex flex-col justify-end">
                    <label htmlFor={`req-${i}`} className="mb-0.5 flex items-start justify-between gap-2 text-xs font-medium leading-snug">
                      <span className="min-w-0 flex-1"><span className="text-muted">{n}.</span> {r.q}</span>
                      {attached.length > 0 && <span className="flex min-w-0 max-w-[40%] shrink-0 gap-1 overflow-hidden">{attached.map(fileChip)}</span>}
                      <button type="button" className="shrink-0 text-xs font-normal text-muted hover:text-danger" title="Remove this question" aria-label={`Remove question ${i + 1}`}
                        onClick={() => setAnswers(reqs.filter((_, j) => j !== i))}>✕</button>
                    </label>
                    <div className="flex items-center gap-1.5">
                      <div className="min-w-0 flex-1"><Answer r={r} id={`req-${i}`} flag={reqDone && !r.a.trim()} onChange={(a) => setAnswer(i, a)} /></div>
                      {r.upload_kind && r.key && (
                        <button type="button" disabled={busy === `upload-${r.key}`} onClick={() => pick([r.upload_kind as FileKind], r.key)}
                          title="Upload a photo or document for this question" aria-label={`Upload for question ${i + 1}`}
                          className="grid size-8 shrink-0 place-items-center rounded-md border border-line text-navy hover:bg-paper disabled:opacity-50">
                          {UPLOAD_ICON}
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Input aria-label="Add a question" placeholder="Add a question for this enquiry" value={newQ} className="sm:max-w-sm py-1! text-sm!"
                onChange={(e) => setNewQ(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && newQ.trim()) { e.preventDefault(); addQuestion(); } }} />
              <Button variant="secondary" disabled={!newQ.trim()} onClick={addQuestion}>Add</Button>
              <span className="flex-1" />
              {reqChanged && <Button variant="secondary" onClick={() => setAnswers(null)}>Undo</Button>}
              <Button busy={busy === "req"} disabled={!reqChanged} onClick={() => saveReqs(false)}>Save answers</Button>
            </div>
          </Panel>

          {/* Files dropped anywhere on the panel upload as the kind picked below. */}
          <section aria-label="Documents from the customer"
            onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDropping(true); } }}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropping(false); }}
            onDrop={(e) => {
              if (!e.dataTransfer.files.length) return;
              e.preventDefault(); setDropping(false);
              if (kindsMissing) return toast(kindsMissing);
              target.current = { kinds, question: "" };
              upload([...e.dataTransfer.files]);
            }}
            className={`rounded-lg border bg-white ${dropping ? "border-2 border-dashed border-navy bg-fixture-soft" : "border-line"}`}>
            <header className={`flex items-center justify-between gap-2 px-4 py-2.5 ${docsOpen ? "border-b border-line" : ""}`}>
              <h2 className="font-semibold text-navy">Documents from the customer ({files.length})</h2>
              <span className="flex-1" />
              {docsOpen && files.length > 0 && (
                <span className="flex items-center gap-2 text-sm">
                  <label className="flex cursor-pointer items-center gap-1.5 text-muted">
                    <input type="checkbox" className="size-4 accent-navy" checked={sel.length === files.length}
                      ref={(el) => { if (el) el.indeterminate = sel.length > 0 && sel.length < files.length; }}
                      onChange={(e) => setPicked(e.target.checked ? files.map((f) => f.id) : [])} />
                    {sel.length ? `${sel.length} selected` : "Select all"}
                  </label>
                  {sel.length > 0 && <>
                    <button type="button" disabled={busy !== ""} onClick={downloadPicked}
                      className="inline-flex items-center gap-1 rounded-md border border-line px-2 py-0.5 text-xs font-semibold text-navy hover:bg-paper disabled:opacity-50">
                      {DOWNLOAD_ICON}Download
                    </button>
                    <button type="button" disabled={busy !== ""} onClick={deletePicked}
                      className="rounded-md border border-line px-2 py-0.5 text-xs font-semibold text-danger hover:bg-danger-soft disabled:opacity-50">
                      ✕ Delete
                    </button>
                  </>}
                </span>
              )}
              <button type="button" aria-expanded={docsOpen} title={docsOpen ? "Hide documents" : "Show documents"}
                aria-label={docsOpen ? "Hide documents" : "Show documents"} onClick={() => setDocsOpen(!docsOpen)}
                className="grid size-7 place-items-center rounded-md border border-line text-lg leading-none font-semibold text-navy hover:bg-paper">
                {docsOpen ? "−" : "+"}
              </button>
            </header>
            {docsOpen && <div className="p-4">
            {files.length > 0 && (
              <ul className="mb-2 divide-y divide-line">
                {files.map((f) => (
                  <li key={f.id} className={`flex items-center gap-2 py-1 ${sel.includes(f.id) ? "bg-fixture-soft/50" : ""}`}>
                    <input type="checkbox" className="size-4 shrink-0 accent-navy" aria-label={`Select ${f.name}`}
                      checked={sel.includes(f.id)} onChange={() => togglePick(f.id)} />
                    <span title={fileKindText(f)} className="max-w-40 min-w-20 shrink-0 truncate rounded-md bg-paper px-1.5 py-0.5 text-center text-[11px] font-semibold text-navy">{fileKindText(f, KIND_CHIP)}</span>
                    <div className="flex min-w-0 flex-1 items-baseline gap-2">
                      <button type="button" className="max-w-[50%] shrink-0 truncate text-left text-sm font-medium text-navy hover:underline"
                        onClick={() => openPursuitFile(p.id, f).catch((e) => toast(e.message))}>{f.name}</button>
                      <p className="truncate text-xs text-muted">
                        {questionOf(f) ? `For: ${questionOf(f)}` : fileKindText(f)} · {formatSize(f.size)} · added {formatDate(f.created_at.slice(0, 10))}
                      </p>
                    </div>
                    <button type="button" disabled={busy === `dl-${f.id}`} title="Download" aria-label={`Download ${f.name}`}
                      className="grid size-7 shrink-0 place-items-center rounded-md border border-line text-navy hover:bg-paper disabled:opacity-50"
                      onClick={() => run(`dl-${f.id}`, () => downloadFile(`/api/v1/pursuits/${p.id}/files/${f.id}`))}>{DOWNLOAD_ICON}</button>
                    <button type="button" aria-label={`Delete ${f.name}`} title="Delete file"
                      className="grid size-7 shrink-0 place-items-center rounded-md border border-line text-danger hover:bg-danger-soft"
                      onClick={() => {
                        if (!confirm(`Delete ${f.name}?`)) return;
                        run(`rm-${f.id}`, async () => { await del(`/api/v1/pursuits/${p.id}/files/${f.id}`); await reload(); }, "File deleted");
                      }}>✕</button>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <KindPicker value={kinds} onChange={setKinds} />
              {kinds.includes("other") && (
                <Input aria-label="What the other documents are" placeholder="Other: say what they are" value={otherText} maxLength={80}
                  onChange={(e) => setOtherText(e.target.value)} className={`sm:w-56 py-1! text-sm! ${otherText.trim() ? "" : "border-danger!"}`} />
              )}
              <Button variant="secondary" busy={busy === "upload-"} disabled={!!kindsMissing} onClick={() => pick(kinds)}
                title={kindsMissing || "Pick several files at once with Ctrl / ⌘ + click"}>Upload documents</Button>
              <span className="text-xs text-muted">Pick several (Ctrl / ⌘ + click) or drop here · 50 MB each</span>
            </div>
            </div>}
          </section>

          <section className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-white px-4 py-2" aria-label="Quotation">
            <h2 className="font-semibold text-navy">Quotation</h2>
            {p.quotes ? (
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                <div className="min-w-0 flex-1 truncate">
                  <Link to={`/quotes/${p.quotes.id}`} className="font-semibold text-navy hover:underline">{p.quotes.ref_no}</Link>
                  <span className="ml-2 text-sm text-muted">
                    {formatDate(p.quotes.quote_date)} · {p.quotes.status === "sent" ? "Sent" : "Draft"} · {formatMoney(p.quotes.subtotal, p.quotes.currency)}
                    {p.has_cost_sheet ? " · costing sheet started" : ""}
                  </span>
                </div>
                <Button variant="secondary" onClick={() => navigate(`/quotes/${p.quotes!.id}`)}>Open quotation</Button>
                <Button onClick={() => navigate(`/quotes/${p.quotes!.id}/pricing`)}>Costing sheet</Button>
              </div>
            ) : (
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                <div className="min-w-64 flex-1">
                  <Select aria-label="Link the quotation for this enquiry" className="py-1! text-sm!" value="" onChange={(e) => e.target.value && linkQuote(e.target.value)}>
                    <option value="">{quotes.length ? "Pick a quotation…" : p.customer_id ? "No quotations for this customer yet" : "Pick a quotation…"}</option>
                    {quotes.map((q) => <option key={q.id} value={q.id}>{q.ref_no} · {q.customer} · {formatDate(q.quote_date)} · {q.status === "sent" ? "sent" : "draft"}</option>)}
                  </Select>
                </div>
                <Button variant="secondary" onClick={() => navigate("/quotes/new")}>New quotation</Button>
              </div>
            )}
          </section>

          <input ref={fileInput} type="file" multiple hidden onChange={(e) => {
            const list = Array.from(e.target.files ?? []);
            e.target.value = "";
            if (list.length) upload(list);
          }} />
        </div>

        <div className="flex min-h-0 flex-col gap-3 [&>*]:shrink-0">
          <Panel title="Follow-ups" actions={p.follow_up_due ? <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-danger"><FollowUpLight p={p} />Due</span> : undefined}>
            {di >= 0 && (
              <label className="mb-3 flex items-center justify-between gap-2 border-b border-line pb-3 text-sm">
                <span className="font-medium">Delivery expected by</span>
                <Input id="delivery-input" type="date" aria-label="Delivery expected by" disabled={!open}
                  className={`w-40 py-1! text-sm! ${reqDone && !(delivery ?? reqs[di].a) ? "border-danger! bg-danger-soft/40" : ""}`}
                  value={delivery ?? reqs[di].a} onChange={(e) => saveDelivery(e.target.value)} />
              </label>
            )}
            <form className="mb-2 grid gap-2" onSubmit={(e) => {
              e.preventDefault();
              if (!note.text.trim()) return toast("Write what happened first");
              run("note", async () => {
                await post(`/api/v1/pursuits/${p.id}/notes`, { ...note, noted_on: todayIso(), next_on: note.next_on || null });
                setNote({ noted_on: todayIso(), text: "", next_on: "" });
                await reload();
              }, "Follow-up added");
            }}>
              <div className="grid grid-cols-2 gap-2">
                {/* The date the enquiry came in (set when it was entered); each follow-up itself is dated today. */}
                <div className="grid gap-0.5 text-xs text-muted"><span>Enquiry received</span>
                  <span className="rounded-md border border-line bg-paper px-3 py-1 text-sm text-ink">{formatDate(p.received_on)}</span></div>
                <label className="grid gap-0.5 text-xs text-muted"><span>Next follow-up</span>
                  <Input type="date" aria-label="Next follow-up" className="py-1! text-sm!" value={note.next_on} onChange={(e) => setNote({ ...note, next_on: e.target.value })} /></label>
              </div>
              <Textarea id="followup-text" aria-label="What happened" rows={1} className="py-1! text-sm!" placeholder="e.g. Called Mr. Rao, they are comparing with one more vendor"
                value={note.text} onChange={(e) => setNote({ ...note, text: e.target.value })} />
              <Button type="submit" busy={busy === "note"}>Add follow-up</Button>
            </form>
            {(p.notes ?? []).length === 0 ? <p className="text-sm text-muted">No follow-ups yet.</p> : (
              <ol className="max-h-40 space-y-2 overflow-y-auto border-l-2 border-line pl-4">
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

          <Panel title="Details" className="flex min-h-0 flex-1 shrink! flex-col" bodyClassName="min-h-0 flex-1 overflow-y-auto" actions={<span className="flex items-center gap-2">
            {toFill > 0 && <span className="text-xs font-semibold text-danger">{toFill} to fill</span>}
            <button type="button" onClick={() => setEditing(true)} title="Edit enquiry details"
              aria-label="Edit enquiry details"
              className="rounded-md bg-navy p-1.5 text-white hover:bg-navy-deep focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-navy">
              <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-4 w-4" aria-hidden="true">
                <path d="M13.5 3.5l3 3L7 16H4v-3l9.5-9.5z" strokeLinejoin="round" />
              </svg>
            </button></span>}>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              {details.map(({ label, value }) => (
                <Fragment key={label}>
                  <dt className="text-muted">{label}</dt>
                  <dd className="min-w-0">{value ?? (
                    <button type="button" onClick={() => setEditing(true)} title={`Fill in ${label.toLowerCase()}`}
                      className="rounded border border-dashed border-danger bg-danger-soft px-1.5 text-xs font-semibold text-danger hover:bg-danger-soft/70">
                      To fill
                    </button>
                  )}</dd>
                </Fragment>
              ))}
            </dl>
            {p.description && <p className="mt-3 border-t border-line pt-3 text-sm whitespace-pre-line">{p.description}</p>}
          </Panel>
        </div>
      </div>
      {editing && <EditDialog id={p.id} onDone={async (saved) => {
        setEditing(false);
        if (saved) { setAnswers(null); await reload(); }
      }} />}
    </div>
  );
}

/** The Edit enquiry form in a pop-up over the enquiry page, so the page stays where it is. */
function EditDialog({ id, onDone }: { id: string; onDone: (saved?: Pursuit) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} aria-label="Edit enquiry" onCancel={(e) => { e.preventDefault(); if (e.target === e.currentTarget) onDone(); }}
      className="m-auto w-[min(1200px,calc(100vw-1.5rem))] rounded-lg border border-line p-0 text-ink shadow-xl
        backdrop:bg-navy-deep/40 max-sm:w-full max-sm:max-w-full">
      <div className="max-h-[90vh] overflow-y-auto px-5 py-4">
        <PursuitForm editId={id} onDone={onDone} />
      </div>
    </dialog>
  );
}
