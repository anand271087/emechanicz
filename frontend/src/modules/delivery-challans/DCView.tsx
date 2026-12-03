import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Button, ErrorNote, Input, Panel, Spinner, useToast } from "../../components/ui";
import { api, apiFetch, del, downloadFile, post, put } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { formatDate } from "../../lib/inr";
import { fileKind, formatSize, KIND_STYLES, tooBig } from "../customer-pos/cpoLogic";
import { DOWNLOAD_ICON, FileDrop } from "../customer-pos/FileDrop";
import DocumentFrame from "../quotations/DocumentFrame";
import { ReturnBadge, TypeBadge } from "./DCList";
import type { DcFile, DeliveryChallan } from "./dcLogic";

const API = "/api/v1/delivery-challans";
const todayIso = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

async function openFile(dcId: string, f: DcFile) {
  const tab = window.open("", "_blank");
  const res = await apiFetch(`${API}/${dcId}/files/${f.id}?inline=true`);
  const url = URL.createObjectURL(await res.blob());
  if (tab) tab.location.href = url; else window.location.href = url;
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export default function DCView() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { session, isAdmin } = useAuth();
  const [dc, setDc] = useState<DeliveryChallan | null>(null);
  const [html, setHtml] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let alive = true;
    Promise.all([api<DeliveryChallan>(`${API}/${id}`), apiFetch(`${API}/${id}/html`).then((r) => r.text())])
      .then(([d, h]) => { if (alive) { setDc(d); setHtml(h); } })
      .catch((e) => alive && setError(e.message));
    return () => { alive = false; };
  }, [id, version]);

  if (error) return <ErrorNote message={error} />;
  if (!dc) return <Spinner />;
  const refresh = () => setVersion((v) => v + 1);

  async function act(key: string, fn: () => Promise<unknown>, done?: string) {
    setBusy(key);
    try {
      await fn();
      if (done) toast(done);
      refresh();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  const upload = (files: File[]) => {
    const big = tooBig(files);
    if (big) return toast(big);
    const fd = new FormData();
    files.forEach((f) => { fd.append("files", f); fd.append("captions", ""); });
    act("upload", () => apiFetch(`${API}/${dc.id}/files`, { method: "POST", body: fd }), `Added ${files.length} reference file${files.length === 1 ? "" : "s"}`);
  };
  const canDelete = isAdmin || dc.created_by === session?.user.id;

  return (
    <div className="lg:grid lg:grid-cols-[1fr_19rem] lg:gap-6">
      <div className="mb-4 lg:order-2 lg:mb-0">
        <div className="space-y-4 lg:sticky lg:top-8">
          <div>
            <Link to={`/delivery-challans?direction=${dc.direction}`} className="text-sm font-medium text-navy hover:underline">← Delivery challans</Link>
            <p className="mt-2 text-lg font-bold text-navy">{dc.dc_no}</p>
            <p className="text-sm text-muted">{dc.direction === "inward" ? "Inward, from" : "Outward, to"} <b className="text-ink">{dc.party_name}</b></p>
            <div className="mt-1.5 flex flex-wrap gap-1"><TypeBadge type={dc.dc_type} /><ReturnBadge status={dc.return_status} /></div>
            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 text-sm">
              <dt className="text-muted">Date</dt><dd>{formatDate(dc.dc_date)}</dd>
              {dc.expected_return_date && (<><dt className="text-muted">Return by</dt><dd>{formatDate(dc.expected_return_date)}</dd></>)}
              {dc.returned_on && (<><dt className="text-muted">Returned</dt><dd>{formatDate(dc.returned_on)}</dd></>)}
              {dc.po_no && (<><dt className="text-muted">PO no</dt><dd>{dc.po_no}</dd></>)}
              <dt className="text-muted">Items</dt><dd>{dc.items.length} · total qty {dc.total_qty}</dd>
            </dl>
          </div>
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-1">
            <Button className="col-span-2 lg:col-span-1" busy={busy === "pdf"}
              onClick={() => act("pdf", () => downloadFile(`${API}/${dc.id}/pdf`))}>
              <span className="inline-flex items-center gap-1.5">{DOWNLOAD_ICON}Download PDF</span>
            </Button>
            <Button variant="secondary" onClick={() => navigate(`/delivery-challans/${dc.id}/edit`)}>Edit</Button>
            <Button variant="secondary" busy={busy === "dup"} onClick={() => act("dup", async () => {
              const copy = await post<DeliveryChallan>(`${API}/${dc.id}/duplicate`);
              navigate(`/delivery-challans/${copy.id}/edit`);
            }, "Copied to a new challan")}>Duplicate</Button>
            {dc.dc_type === "returnable" && (dc.returned_on ? (
              <Button variant="secondary" busy={busy === "ret"} onClick={() => act("ret", () => put(`${API}/${dc.id}/returned`, { returned_on: null }), "Marked as not returned")}>Undo returned</Button>
            ) : (
              <Button variant="secondary" busy={busy === "ret"} onClick={() => act("ret", () => put(`${API}/${dc.id}/returned`, { returned_on: todayIso() }), "Marked as returned")}>Mark returned today</Button>
            ))}
            {canDelete && (
              <Button variant="secondary" busy={busy === "del"} onClick={() => {
                if (!confirm(`Delete ${dc.dc_no}${dc.files.length ? ` and its ${dc.files.length} reference file(s)` : ""}?`)) return;
                act("del", async () => { await del(`${API}/${dc.id}`); navigate(`/delivery-challans?direction=${dc.direction}`); }, "Deleted");
              }}>Delete</Button>
            )}
          </div>
        </div>
      </div>

      <div className="space-y-4 lg:order-1">
        {(dc.direction === "inward" || dc.files.length > 0) && (
          <Panel title={`Reference index (${dc.files.length})`}>
            {dc.files.length > 0 && (
              <ol className="mb-3 divide-y divide-line">
                {dc.files.map((f) => <RefRow key={f.id} dcId={dc.id} f={f} onChanged={refresh} />)}
              </ol>
            )}
            <FileDrop compact onFiles={upload}>
              <p className="font-semibold text-navy">{busy === "upload" ? "Uploading…" : "Add photos or documents: drop here or click"}</p>
              <p className="text-xs text-muted">Each gets the next index number · up to 25 MB each</p>
            </FileDrop>
          </Panel>
        )}
        <DocumentFrame html={html} />
      </div>
    </div>
  );
}

function RefRow({ dcId, f, onChanged }: { dcId: string; f: DcFile; onChanged: () => void }) {
  const toast = useToast();
  const [caption, setCaption] = useState(f.caption);
  const save = () => {
    if (caption.trim() === f.caption) return;
    put(`${API}/${dcId}/files/${f.id}`, { caption }).then(onChanged).catch((e) => toast(e.message));
  };
  return (
    <li className="flex flex-wrap items-center gap-2 py-2">
      <span className="grid size-8 place-items-center rounded-full bg-navy text-sm font-bold text-white">{f.idx}</span>
      <span className={`w-11 rounded px-1 py-0.5 text-center text-[10px] font-bold ${KIND_STYLES[fileKind(f.name)] ?? "bg-paper text-muted"}`}>{fileKind(f.name)}</span>
      <button type="button" className="max-w-52 truncate text-left text-sm font-medium text-navy hover:underline"
        onClick={() => openFile(dcId, f).catch((e) => toast(e.message))}>{f.name}</button>
      <span className="text-xs text-muted">{formatSize(f.size)}</span>
      <Input aria-label={`Description of reference ${f.idx}`} placeholder="Add a description" value={caption} className="min-w-40 flex-1 !py-1.5"
        onChange={(e) => setCaption(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} />
      <button type="button" title="Download" aria-label={`Download ${f.name}`} className="grid size-9 place-items-center rounded-md border border-line text-navy hover:bg-fixture-soft"
        onClick={() => downloadFile(`${API}/${dcId}/files/${f.id}`).catch((e) => toast(e.message))}>{DOWNLOAD_ICON}</button>
      <button type="button" aria-label={`Delete ${f.name}`} className="grid size-9 place-items-center rounded-md border border-line text-danger hover:bg-danger-soft"
        onClick={() => { if (confirm(`Delete reference ${f.idx}, ${f.name}?`)) del(`${API}/${dcId}/files/${f.id}`).then(onChanged).catch((e) => toast(e.message)); }}>✕</button>
    </li>
  );
}
