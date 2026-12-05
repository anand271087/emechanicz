import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Button, ErrorNote, Input, Panel, Spinner, Textarea, useToast } from "../../components/ui";
import { api, del, downloadFile, post, put, uploadFiles } from "../../lib/api";
import { formatDate } from "../../lib/inr";
import { useLoad } from "../../lib/useLoad";
import { fileKind, formatSize, KIND_STYLES } from "../customer-pos/cpoLogic";
import { DOWNLOAD_ICON, FileDrop } from "../customer-pos/FileDrop";
import { Due, Progress, VpStatusBadge } from "./VPList";
import { openDesign, projectBody, timeline, tooBigDesign, type VendorProject, type VpStatus } from "./vpLogic";

const todayIso = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

/** Next steps offered as one-click buttons, by current status. */
const NEXT: Record<VpStatus, [VpStatus, string][]> = {
  not_started: [["in_progress", "Mark started"], ["on_hold", "Put on hold"]],
  in_progress: [["completed", "Mark completed"], ["on_hold", "Put on hold"]],
  on_hold: [["in_progress", "Resume"], ["cancelled", "Cancel work"]],
  completed: [["in_progress", "Reopen"]],
  cancelled: [["not_started", "Reopen"]],
};

export default function VPView() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { data: p, error, reload } = useLoad(() => api<VendorProject>(`/api/v1/vendor-projects/${id}`), [id]);
  const [busy, setBusy] = useState("");
  const [delivered, setDelivered] = useState<Record<string, string>>({});
  const [note, setNote] = useState({ noted_on: todayIso(), text: "" });

  if (error) return <ErrorNote message={error} />;
  if (!p) return <Spinner />;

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

  const setStatus = (status: VpStatus) => run(`st-${status}`, async () => {
    await put(`/api/v1/vendor-projects/${p.id}`, projectBody(p, {
      status, completed_on: status === "completed" ? todayIso() : null }));
    await reload();
  }, "Status updated");

  const changed = p.parts.filter((x) => delivered[x.id] !== undefined && Number(delivered[x.id] || 0) !== x.delivered_qty);
  const saveDelivered = () => {
    const bad = p.parts.find((x) => {
      const v = delivered[x.id];
      return v !== undefined && (Number.isNaN(Number(v)) || Number(v) < 0 || Number(v) > x.qty);
    });
    if (bad) return toast(`${bad.description}: delivered must be between 0 and ${bad.qty}.`);
    run("delivered", async () => {
      await put(`/api/v1/vendor-projects/${p.id}`, projectBody(p, {
        parts: p.parts.map(({ id: pid, description, part_no, qty, unit, delivered_qty }) => ({
          description, part_no, qty, unit, delivered_qty: delivered[pid] !== undefined ? Number(delivered[pid] || 0) : delivered_qty })),
      }));
      setDelivered({});
      await reload();
    }, "Delivered quantities saved");
  };

  const addDesigns = (files: File[]) => {
    const big = tooBigDesign(files);
    if (big) return toast(big);
    run("upload", async () => { await uploadFiles(`/api/v1/vendor-projects/${p.id}/files`, files); await reload(); },
      `Uploaded ${files.length} file${files.length === 1 ? "" : "s"}`);
  };

  const v = p.vendors;

  return (
    <div>
      <Link to="/subvendor-projects" className="text-sm font-medium text-navy hover:underline">← Vendor projects</Link>
      <div className="mt-2 mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-navy">{p.title}</h1>
          <p className="mt-0.5 font-medium">{v?.name}</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <VpStatusBadge status={p.status} />
            <span className={`text-sm ${p.overdue ? "font-semibold text-danger" : "text-muted"}`}>{timeline(p)}</span>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {NEXT[p.status].map(([s, label], i) => (
            <Button key={s} variant={i === 0 ? "primary" : "secondary"} busy={busy === `st-${s}`} onClick={() => setStatus(s)}>{label}</Button>
          ))}
          <Button variant="secondary" onClick={() => navigate(`/subvendor-projects/${p.id}/edit`)}>Edit</Button>
          <Button variant="secondary" busy={busy === "delete"} onClick={() => {
            if (!confirm(`Delete "${p.title}" with its ${p.files.length} design file(s) and ${p.notes.length} update(s)?`)) return;
            run("delete", async () => { await del(`/api/v1/vendor-projects/${p.id}`); navigate("/subvendor-projects"); }, "Deleted");
          }}>Delete</Button>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
        <div className="space-y-4">
          <Panel title="Parts and quantities" actions={p.total_qty > 0 ? <Progress p={p} /> : undefined}>
            {p.parts.length === 0 ? (
              <p className="text-sm text-muted">No parts listed. Use Edit to add parts and quantities.</p>
            ) : (<>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[32rem] text-sm">
                  <thead className="text-left text-navy">
                    <tr className="border-b border-line">
                      <th className="py-2 pr-2">#</th><th className="py-2 pr-2">Part</th><th className="py-2 pr-2 text-right">Qty</th>
                      <th className="w-28 py-2 pr-2 text-right">Delivered</th><th className="py-2 text-right">Pending</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {p.parts.map((x) => {
                      const val = delivered[x.id] ?? String(x.delivered_qty || "");
                      const pending = x.qty - (Number(val) || 0);
                      return (
                        <tr key={x.id}>
                          <td className="py-2 pr-2 text-muted">{x.sl_no}</td>
                          <td className="py-2 pr-2">
                            <span className="font-medium">{x.description}</span>
                            {x.part_no && <span className="block text-xs text-muted">{x.part_no}</span>}
                          </td>
                          <td className="py-2 pr-2 text-right tabular-nums">{x.qty} {x.unit}</td>
                          <td className="py-1 pr-2">
                            <Input aria-label={`${x.description} delivered`} inputMode="decimal" className="text-right" placeholder="0"
                              value={val} onChange={(e) => setDelivered({ ...delivered, [x.id]: e.target.value })} />
                          </td>
                          <td className={`py-2 text-right tabular-nums ${pending > 0 ? "" : "text-sent"}`}>{pending > 0 ? pending : "Done"}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {changed.length > 0 && (
                <div className="mt-3 flex justify-end gap-2">
                  <Button variant="secondary" onClick={() => setDelivered({})}>Undo</Button>
                  <Button busy={busy === "delivered"} onClick={saveDelivered}>Save delivered</Button>
                </div>
              )}
            </>)}
          </Panel>

          <Panel title={`Designs (${p.files.length})`}>
            {p.files.length > 0 && (
              <ul className="mb-3 divide-y divide-line">
                {p.files.map((f) => (
                  <li key={f.id} className="flex flex-wrap items-center gap-3 py-2.5">
                    <span className={`w-12 rounded-md px-1 py-1.5 text-center text-[11px] font-bold ${KIND_STYLES[fileKind(f.name)] ?? "bg-paper text-muted"}`}>
                      {fileKind(f.name)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <button type="button" className="block max-w-full truncate text-left font-medium text-navy hover:underline"
                        onClick={() => openDesign(p.id, f).catch((e) => toast(e.message))}>{f.name}</button>
                      <p className="text-xs text-muted">{formatSize(f.size)} · added {formatDate(f.created_at.slice(0, 10))}</p>
                    </div>
                    <Button variant="secondary" busy={busy === `dl-${f.id}`}
                      onClick={() => run(`dl-${f.id}`, () => downloadFile(`/api/v1/vendor-projects/${p.id}/files/${f.id}`))}>
                      <span className="inline-flex items-center gap-1.5">{DOWNLOAD_ICON}Download</span>
                    </Button>
                    <button type="button" aria-label={`Delete ${f.name}`} title="Delete file"
                      className="grid size-9 place-items-center rounded-md border border-line text-danger hover:bg-danger-soft"
                      onClick={() => {
                        if (!confirm(`Delete ${f.name}?`)) return;
                        run(`rm-${f.id}`, async () => { await del(`/api/v1/vendor-projects/${p.id}/files/${f.id}`); await reload(); }, "File deleted");
                      }}>✕</button>
                  </li>
                ))}
              </ul>
            )}
            <FileDrop compact onFiles={addDesigns}>
              <p className="font-semibold text-navy">{busy === "upload" ? "Uploading…" : "Add design files: drop here or click"}</p>
              <p className="text-xs text-muted">Drawings, PDF, CAD (STEP, DWG…), images or zips · up to 50 MB each</p>
            </FileDrop>
          </Panel>

          <Panel title="Progress updates">
            <form className="mb-3 grid gap-2 sm:grid-cols-[9.5rem_1fr_auto] sm:items-start" onSubmit={(e) => {
              e.preventDefault();
              if (!note.text.trim()) return toast("Write the update first");
              run("note", async () => {
                await post(`/api/v1/vendor-projects/${p.id}/notes`, note);
                setNote({ noted_on: todayIso(), text: "" });
                await reload();
              }, "Update added");
            }}>
              <Input type="date" aria-label="Update date" value={note.noted_on} onChange={(e) => setNote({ ...note, noted_on: e.target.value })} />
              <Textarea aria-label="Update" rows={1} placeholder="e.g. Machining done for 2 plates, anodising next week"
                value={note.text} onChange={(e) => setNote({ ...note, text: e.target.value })} />
              <Button type="submit" busy={busy === "note"}>Add update</Button>
            </form>
            {p.notes.length === 0 ? <p className="text-sm text-muted">No updates yet.</p> : (
              <ol className="space-y-2 border-l-2 border-line pl-4">
                {p.notes.map((n) => (
                  <li key={n.id} className="group relative text-sm">
                    <span className="absolute -left-[1.3rem] top-1.5 size-2 rounded-full bg-navy" aria-hidden="true" />
                    <span className="font-semibold text-navy">{formatDate(n.noted_on)}</span>
                    <p className="whitespace-pre-line">{n.text}</p>
                    <button type="button" className="text-xs text-danger hover:underline" onClick={() => {
                      if (!confirm("Delete this update?")) return;
                      run(`rmn-${n.id}`, async () => { await del(`/api/v1/vendor-projects/${p.id}/notes/${n.id}`); await reload(); });
                    }}>Delete</button>
                  </li>
                ))}
              </ol>
            )}
          </Panel>
        </div>

        <Panel title="Details" className="self-start">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
            <dt className="text-muted">Vendor</dt><dd className="font-medium">{v?.name}</dd>
            {v?.specialisation && (<><dt className="text-muted">Does</dt><dd>{v.specialisation}</dd></>)}
            {(v?.contact_person || v?.phone) && (<><dt className="text-muted">Contact</dt><dd>{[v.contact_person, v.phone].filter(Boolean).join(" · ")}</dd></>)}
            <dt className="text-muted">Given on</dt><dd>{formatDate(p.given_on)}</dd>
            <dt className="text-muted">Due</dt><dd><Due p={p} /></dd>
            {p.completed_on && (<><dt className="text-muted">Completed</dt><dd>{formatDate(p.completed_on)}</dd></>)}
            <dt className="text-muted">Customer</dt><dd>{p.customers?.company_name || "—"}</dd>
            <dt className="text-muted">Customer PO</dt>
            <dd>{p.customer_po_id ? <Link to={`/customer-pos/${p.customer_po_id}`} className="text-navy hover:underline">{p.customer_po_no}</Link> : p.customer_po_no || "—"}</dd>
            <dt className="text-muted">Project</dt><dd>{p.project_name || "—"}</dd>
          </dl>
          {p.description && <p className="mt-3 whitespace-pre-line border-t border-line pt-3 text-sm">{p.description}</p>}
        </Panel>
      </div>
    </div>
  );
}
