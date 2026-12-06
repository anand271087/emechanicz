import { useEffect, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Button, ErrorNote, Field, Input, PageHeader, Panel, Select, Spinner, Textarea, useToast } from "../../components/ui";
import { api, ApiError, apiFetch, downloadFile, post, put } from "../../lib/api";
import type { Customer } from "../../lib/types";
import { fileKind, formatSize, KIND_STYLES, tooBig } from "../customer-pos/cpoLogic";
import { DOWNLOAD_ICON, FileDrop } from "../customer-pos/FileDrop";
import type { StockOption } from "../inventory/invLogic";
import StockPicker from "../inventory/StockPicker";
import type { Vendor } from "../purchase-orders/poLogic";
import {
  lineProblems, linesForApi, newLine, totalQty,
  type DcDefaults, type DcType, type DeliveryChallan, type Direction, type EditLine, type PartyType,
} from "./dcLogic";

interface Form {
  direction: Direction;
  dc_no: string;
  dc_date: string;
  dc_type: DcType;
  expected_return_date: string;
  party_type: PartyType;
  customer_id: string;
  vendor_id: string;
  party_name: string;
  party_address: string;
  kind_attn: string;
  party_phone: string;
  party_gstin: string;
  po_no: string;
  party_dc_no: string;
  party_dc_date: string;
  reference: string;
  vehicle_no: string;
  remarks: string;
  notes: string;
  lines: EditLine[];
}

interface PendingFile { file: File; caption: string }

const todayIso = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

/** New or edit delivery challan (outward or inward). */
export default function DCBuilder() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [form, setForm] = useState<Form | null>(null);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [pending, setPending] = useState<PendingFile[]>([]);
  const [existingFiles, setExistingFiles] = useState(0);
  const [stockOptions, setStockOptions] = useState<StockOption[]>([]);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const dirParam: Direction = params.get("direction") === "inward" ? "inward" : "outward";

  useEffect(() => {
    (async () => {
      try {
        const [cs, vs, settings, stock] = await Promise.all([
          api<Customer[]>("/api/v1/customers"),
          api<Vendor[]>("/api/v1/vendors").catch(() => [] as Vendor[]),  // members without Purchase Orders
          api<Record<string, unknown>>("/api/v1/settings"),
          api<StockOption[]>("/api/v1/stock-options").catch(() => [] as StockOption[]),
        ]);
        setCustomers(cs);
        setVendors(vs);
        setStockOptions(stock);
        const d = (settings.dc_defaults as DcDefaults | undefined) ?? { header_lines: [], vat_line: "", outward_remarks: "", inward_remarks: "" };
        if (id) {
          const dc = await api<DeliveryChallan>(`/api/v1/delivery-challans/${id}`);
          setExistingFiles(dc.files.length);
          setForm({
            direction: dc.direction, dc_no: dc.dc_no, dc_date: dc.dc_date, dc_type: dc.dc_type,
            expected_return_date: dc.expected_return_date ?? "", party_type: dc.party_type, customer_id: dc.customer_id ?? "",
            vendor_id: dc.vendor_id ?? "", party_name: dc.party_name, party_address: dc.party_address, kind_attn: dc.kind_attn,
            party_phone: dc.party_phone, party_gstin: dc.party_gstin, po_no: dc.po_no, party_dc_no: dc.party_dc_no,
            party_dc_date: dc.party_dc_date ?? "", reference: dc.reference, vehicle_no: dc.vehicle_no, remarks: dc.remarks,
            notes: dc.notes, lines: dc.items.map((i) => newLine({ description: i.description, part_no: i.part_no, qty: String(i.qty), unit: i.unit, remarks: i.remarks,
              stock_item_id: i.stock_item_id ?? "" })),
          });
        } else {
          const { dc_no } = await api<{ dc_no: string }>(`/api/v1/delivery-challans/next-no?direction=${dirParam}`);
          setForm({
            direction: dirParam, dc_no, dc_date: todayIso(), dc_type: "non_returnable", expected_return_date: "",
            party_type: "customer", customer_id: "", vendor_id: "", party_name: "", party_address: "", kind_attn: "",
            party_phone: "", party_gstin: "", po_no: "", party_dc_no: "", party_dc_date: "", reference: "", vehicle_no: "",
            remarks: dirParam === "inward" ? d.inward_remarks : d.outward_remarks, notes: "", lines: [newLine(), newLine(), newLine()],
          });
        }
      } catch (e) {
        setLoadError((e as Error).message);
      }
    })();
  }, [id, dirParam]);

  if (loadError) return <ErrorNote message={loadError} />;
  if (!form) return <Spinner />;

  const inward = form.direction === "inward";
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm({ ...form, [k]: v });
  const setLine = (i: number, patch: Partial<EditLine>) => set("lines", form.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const problems = [
    ...(!form.dc_no.trim() ? ["Enter a DC number"] : []),
    ...(!form.party_name.trim() ? [inward ? "Enter who sent it" : "Pick or type who it goes to"] : []),
    ...lineProblems(form.lines),
  ];

  /** Picking a customer or vendor fills in their address and contact; all stay editable. */
  function pickParty(kind: PartyType, pid: string) {
    if (!form) return;
    if (kind === "customer") {
      const c = customers.find((x) => x.id === pid);
      setForm({ ...form, customer_id: pid, party_name: c?.company_name ?? "", party_address: c?.address ?? "",
        kind_attn: c?.contact_person ?? "", party_phone: c?.phone ?? "", party_gstin: c?.gst_no ?? "" });
    } else {
      const v = vendors.find((x) => x.id === pid);
      setForm({ ...form, vendor_id: pid, party_name: v?.name ?? "", party_address: v?.address ?? "",
        kind_attn: v?.contact_person ?? "", party_phone: v?.phone ?? "", party_gstin: v?.gstin ?? "" });
    }
  }

  const body = () => ({
    ...form, lines: undefined, items: linesForApi(form.lines),
    customer_id: form.party_type === "customer" ? form.customer_id || null : null,
    vendor_id: form.party_type === "vendor" ? form.vendor_id || null : null,
    expected_return_date: form.dc_type === "returnable" ? form.expected_return_date || null : null,
    party_dc_date: form.party_dc_date || null,
  });

  async function save() {
    setBusy("save");
    setError("");
    try {
      const dc = id ? await put<DeliveryChallan>(`/api/v1/delivery-challans/${id}`, body())
        : await post<DeliveryChallan>("/api/v1/delivery-challans", body());
      if (pending.length) {
        const fd = new FormData();
        pending.forEach((p) => { fd.append("files", p.file); fd.append("captions", p.caption); });
        try {
          await apiFetch(`/api/v1/delivery-challans/${dc.id}/files`, { method: "POST", body: fd });
        } catch (e) {
          toast(`Saved ${dc.dc_no}, but the files didn't upload: ${(e as Error).message}. Add them on the challan page.`);
        }
      }
      toast(`Saved ${dc.dc_no}`);
      navigate(`/delivery-challans/${dc.id}`);
    } catch (e) {
      const detail = e instanceof ApiError ? (e.detail as { suggested_dc_no?: string } | null) : null;
      if (detail?.suggested_dc_no) {
        set("dc_no", detail.suggested_dc_no);
        setError(`${(e as Error).message}. Changed to ${detail.suggested_dc_no}; save again to use it.`);
      } else setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function downloadPdf() {
    setBusy("pdf");
    setError("");
    try {
      await downloadFile("/api/v1/delivery-challans/preview?format=pdf", { method: "POST", body: JSON.stringify(body()) });
    } catch (e) {
      setError(`Couldn't make the PDF: ${(e as Error).message}`);
    } finally {
      setBusy("");
    }
  }

  const actions = (
    <>
      <Button variant="secondary" busy={busy === "pdf"} disabled={problems.length > 0} onClick={downloadPdf}>
        <span className="inline-flex items-center gap-1.5">{DOWNLOAD_ICON}Download PDF</span>
      </Button>
      <Button busy={busy === "save"} disabled={problems.length > 0} onClick={save}>Save challan</Button>
    </>
  );

  return (
    <div>
      <PageHeader title={id ? `Edit ${form.dc_no}` : inward ? "New inward delivery challan" : "New outward delivery challan"} actions={<>
        <Button variant="secondary" onClick={() => navigate(id ? `/delivery-challans/${id}` : `/delivery-challans?direction=${form.direction}`)}>Cancel</Button>
        {actions}
      </>} />

      <Panel className="mb-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label={inward ? "Inward no" : "Delivery note no"} hint="Standard number; you can change it.">
            {(fid) => <Input id={fid} value={form.dc_no} onChange={(e) => set("dc_no", e.target.value)} />}
          </Field>
          <Field label="Date">{(fid) => <Input id={fid} type="date" value={form.dc_date} onChange={(e) => set("dc_date", e.target.value)} />}</Field>
          <Field label="Type">
            {(fid) => (
              <Select id={fid} value={form.dc_type} onChange={(e) => set("dc_type", e.target.value as DcType)}>
                <option value="non_returnable">Non-returnable</option>
                <option value="returnable">Returnable</option>
              </Select>
            )}
          </Field>
          {form.dc_type === "returnable" ? (
            <Field label="Return by (optional)">
              {(fid) => <Input id={fid} type="date" value={form.expected_return_date} onChange={(e) => set("expected_return_date", e.target.value)} />}
            </Field>
          ) : <div className="hidden lg:block" />}
        </div>
      </Panel>

      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <Panel title={inward ? "Received from" : "Delivery to"}>
          <div className="grid gap-3 sm:grid-cols-[9rem_1fr]">
            <Field label="Party">
              {(fid) => (
                <Select id={fid} value={form.party_type} onChange={(e) => setForm({ ...form, party_type: e.target.value as PartyType })}>
                  <option value="customer">Customer</option>
                  <option value="vendor">Vendor</option>
                  <option value="other">Other</option>
                </Select>
              )}
            </Field>
            {form.party_type === "other" ? (
              <Field label="Name">{(fid) => <Input id={fid} value={form.party_name} onChange={(e) => set("party_name", e.target.value)} />}</Field>
            ) : (
              <Field label={form.party_type === "customer" ? "Customer" : "Vendor"}>
                {(fid) => (
                  <Select id={fid} value={form.party_type === "customer" ? form.customer_id : form.vendor_id}
                    onChange={(e) => pickParty(form.party_type, e.target.value)}>
                    <option value="">Pick…</option>
                    {(form.party_type === "customer" ? customers.map((c) => [c.id, c.company_name]) : vendors.map((v) => [v.id, v.name]))
                      .map(([k, n]) => <option key={k} value={k}>{n}</option>)}
                  </Select>
                )}
              </Field>
            )}
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {form.party_type !== "other" && (
              <Field label="Name on the challan" className="sm:col-span-2">
                {(fid) => <Input id={fid} value={form.party_name} onChange={(e) => set("party_name", e.target.value)} />}
              </Field>
            )}
            <Field label="Address" className="sm:col-span-2">
              {(fid) => <Textarea id={fid} rows={3} value={form.party_address} onChange={(e) => set("party_address", e.target.value)} />}
            </Field>
            <Field label="Kind Attn">{(fid) => <Input id={fid} value={form.kind_attn} onChange={(e) => set("kind_attn", e.target.value)} />}</Field>
            <Field label="Phone">{(fid) => <Input id={fid} type="tel" value={form.party_phone} onChange={(e) => set("party_phone", e.target.value)} />}</Field>
            <Field label="GSTIN (optional)">{(fid) => <Input id={fid} value={form.party_gstin} className="uppercase" onChange={(e) => set("party_gstin", e.target.value)} />}</Field>
          </div>
        </Panel>

        <Panel title="Details">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={inward ? "PO no (ours or theirs)" : "Customer PO no"}>
              {(fid) => <Input id={fid} value={form.po_no} onChange={(e) => set("po_no", e.target.value)} />}
            </Field>
            <Field label="DC reference / e-way bill (optional)">
              {(fid) => <Input id={fid} value={form.reference} onChange={(e) => set("reference", e.target.value)} />}
            </Field>
            {inward && (<>
              <Field label="Their DC no">{(fid) => <Input id={fid} value={form.party_dc_no} onChange={(e) => set("party_dc_no", e.target.value)} />}</Field>
              <Field label="Their DC date">{(fid) => <Input id={fid} type="date" value={form.party_dc_date} onChange={(e) => set("party_dc_date", e.target.value)} />}</Field>
            </>)}
            <Field label="Vehicle no (optional)">{(fid) => <Input id={fid} value={form.vehicle_no} className="uppercase" onChange={(e) => set("vehicle_no", e.target.value)} />}</Field>
            <Field label="Remarks line" className="sm:col-span-2" hint="Printed under the items.">
              {(fid) => <Input id={fid} value={form.remarks} onChange={(e) => set("remarks", e.target.value)} />}
            </Field>
            <Field label="Notes (optional)" className="sm:col-span-2">
              {(fid) => <Textarea id={fid} rows={2} value={form.notes} onChange={(e) => set("notes", e.target.value)} />}
            </Field>
          </div>
        </Panel>
      </div>

      <Panel title="Items" className="mb-4" actions={<span className="text-sm text-muted">Total qty {totalQty(form.lines)}</span>}>
        <div className="hidden grid-cols-[2rem_1fr_9rem_6rem_5rem_11rem_2.25rem] gap-2 px-1 pb-1 text-sm font-semibold text-navy lg:grid">
          <span>SL</span><span>Description</span><span>Part no</span><span className="text-center">Qty</span><span>Unit</span><span>Remarks</span><span />
        </div>
        <ol className="space-y-3 lg:space-y-2">
          {form.lines.map((l, i) => (
            <li key={l.key} className="grid grid-cols-2 gap-2 rounded-md border border-line p-2 lg:grid-cols-[2rem_1fr_9rem_6rem_5rem_11rem_2.25rem] lg:items-start lg:border-0 lg:p-0">
              <span className="col-span-2 pt-2 font-semibold text-navy lg:col-span-1">{i + 1}</span>
              <Input aria-label={`Item ${i + 1} description`} placeholder="Description" value={l.description} className="col-span-2 lg:col-span-1"
                onChange={(e) => setLine(i, { description: e.target.value })}
                onKeyDown={(e) => { if (e.key === "Enter" && i === form.lines.length - 1) set("lines", [...form.lines, newLine()]); }} />
              <Input aria-label={`Item ${i + 1} part no`} placeholder="Part no" value={l.part_no} onChange={(e) => setLine(i, { part_no: e.target.value })} />
              <Input aria-label={`Item ${i + 1} qty`} placeholder="Qty" inputMode="decimal" className="text-center" value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} />
              <Input aria-label={`Item ${i + 1} unit`} placeholder="Unit" list="dc-units" value={l.unit} onChange={(e) => setLine(i, { unit: e.target.value })} />
              <Input aria-label={`Item ${i + 1} remarks`} placeholder="Remarks" value={l.remarks} onChange={(e) => setLine(i, { remarks: e.target.value })} />
              <button type="button" aria-label={`Remove item ${i + 1}`} onClick={() => set("lines", form.lines.filter((_, j) => j !== i))}
                className="grid size-9 place-items-center justify-self-end rounded-md border border-line text-danger hover:bg-danger-soft">✕</button>
              {!inward && stockOptions.length > 0 && (
                <div className="col-span-2 flex items-center gap-2 lg:col-span-5 lg:col-start-2">
                  <span className="shrink-0 text-xs text-muted">Take out of stock:</span>
                  <div className="w-full max-w-sm">
                    <StockPicker options={stockOptions} label={`Item ${i + 1} stock item`} value={l.stock_item_id}
                      emptyLabel="No (not a stock item)" onChange={(v) => setLine(i, { stock_item_id: v })} />
                  </div>
                </div>
              )}
            </li>
          ))}
        </ol>
        <datalist id="dc-units">{["Nos", "Set", "Box", "Pallet", "Kg", "Mtr", "Lot", "Pair"].map((u) => <option key={u} value={u} />)}</datalist>
        <Button type="button" variant="secondary" className="mt-3" onClick={() => set("lines", [...form.lines, newLine()])}>Add item</Button>
      </Panel>

      {inward && (
        <Panel title="Reference images and documents" className="mb-4">
          <p className="mb-3 text-sm text-muted">
            Each file gets an index number ({existingFiles ? `continuing from ${existingFiles + 1}` : "1, 2, 3…"}), printed in a reference index on the challan.
            Add a short description to each.
          </p>
          <FileDrop compact onFiles={(f) => { const big = tooBig(f); if (big) setError(big); else setPending([...pending, ...f.map((file) => ({ file, caption: "" }))]); }}>
            <p className="font-semibold text-navy">Drop photos or documents here, or click to choose</p>
            <p className="text-xs text-muted">Images, PDF, Word, Excel · up to 25 MB each</p>
          </FileDrop>
          {pending.length > 0 && (
            <ol className="mt-3 space-y-2">
              {pending.map((p, i) => (
                <li key={`${p.file.name}-${i}`} className="flex flex-wrap items-center gap-2">
                  <span className="grid size-8 place-items-center rounded-full bg-navy text-sm font-bold text-white">{existingFiles + i + 1}</span>
                  <span className={`w-11 rounded px-1 py-0.5 text-center text-[10px] font-bold ${KIND_STYLES[fileKind(p.file.name)] ?? "bg-paper text-muted"}`}>{fileKind(p.file.name)}</span>
                  <span className="min-w-0 max-w-56 truncate text-sm">{p.file.name}</span>
                  <span className="text-xs text-muted">{formatSize(p.file.size)}</span>
                  <Input aria-label={`Description of reference ${existingFiles + i + 1}`} placeholder="Description, e.g. board photo, their DC" value={p.caption}
                    className="min-w-48 flex-1" onChange={(e) => setPending(pending.map((x, j) => (j === i ? { ...x, caption: e.target.value } : x)))} />
                  <button type="button" aria-label={`Remove ${p.file.name}`} className="px-1 text-danger" onClick={() => setPending(pending.filter((_, j) => j !== i))}>✕</button>
                </li>
              ))}
            </ol>
          )}
        </Panel>
      )}

      {(error || problems.length > 0) && (
        <div className="space-y-2">
          {error && <ErrorNote message={error} />}
          {problems.length > 0 && <p className="text-sm text-muted">To save: {problems.join("; ")}.</p>}
        </div>
      )}
      <div className="mt-4 flex justify-end gap-2">{actions}</div>
    </div>
  );
}
