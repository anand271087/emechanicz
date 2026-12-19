import { useEffect, useState } from "react";
import { Button, ErrorNote, Field, Input, Modal, Select, Textarea, useToast } from "../../components/ui";
import { api, post, put, uploadFiles } from "../../lib/api";
import type { Currency } from "../../lib/inr";
import type { Customer } from "../../lib/types";
import { CPO_STATUS_LABELS, fileKind, formatSize, KIND_STYLES, tooBig, type CpoStatus, type CustomerPo } from "./cpoLogic";
import { FileDrop } from "./FileDrop";

const todayIso = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

/** A guess at the PO number from a file name like "PO 4500123456.pdf" (only long digit runs). */
const guessPoNo = (files: File[]) => files.map((f) => /\d{5,}/.exec(f.name)?.[0]).find(Boolean) ?? "";

/** Save a customer PO and attach its files in one step. Shown only while open. */
export function CustomerPODialog({ cpo, initialFiles = [], onClose, onSaved }:
  { cpo: CustomerPo | null; initialFiles?: File[]; onClose: () => void; onSaved: (c: CustomerPo) => void }) {
  const toast = useToast();
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [form, setForm] = useState({
    customer_id: cpo?.customer_id ?? "", po_no: cpo?.po_no ?? guessPoNo(initialFiles), po_date: cpo?.po_date ?? todayIso(),
    project_name: cpo?.project_name ?? "", amount: cpo?.amount == null ? "" : String(cpo.amount),
    quantity: cpo?.quantity == null ? "" : String(cpo.quantity),
    currency: (cpo?.currency ?? "INR") as Currency, status: (cpo?.status ?? "received") as CpoStatus,
    description: cpo?.description ?? "", notes: cpo?.notes ?? "",
  });
  const [files, setFiles] = useState<File[]>(initialFiles);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });

  useEffect(() => {
    let alive = true;
    api<Customer[]>("/api/v1/customers").then((c) => alive && setCustomers(c)).catch((e) => alive && setError(e.message));
    return () => { alive = false; };
  }, []);

  const big = tooBig(files);
  const amount = form.amount.trim() === "" ? null : Number(form.amount.replace(/,/g, ""));
  const quantity = form.quantity.trim() === "" ? null : Number(form.quantity.replace(/,/g, ""));
  const problems = [
    ...(!form.customer_id ? ["pick the customer"] : []),
    ...(!form.po_no.trim() ? ["enter the customer's PO number"] : []),
    ...(amount !== null && (Number.isNaN(amount) || amount < 0) ? ["the PO value must be a number"] : []),
    ...(quantity !== null && (Number.isNaN(quantity) || quantity < 0) ? ["the quantity must be a number"] : []),
  ];

  async function submit() {
    setBusy(true);
    setError("");
    const body = { ...form, po_no: form.po_no.trim(), po_date: form.po_date || null, amount, quantity };
    try {
      let saved = cpo ? await put<CustomerPo>(`/api/v1/customer-pos/${cpo.id}`, body)
        : await post<CustomerPo>("/api/v1/customer-pos", body);
      if (files.length) {
        try {
          saved = await uploadFiles<CustomerPo>(`/api/v1/customer-pos/${saved.id}/files`, files);
        } catch (e) {
          toast(`Saved ${saved.po_no}, but the files didn't upload: ${(e as Error).message}. Add them again on the PO page.`);
          onSaved(saved);
          return;
        }
      }
      onSaved(saved);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={cpo ? `Edit customer PO ${cpo.po_no}` : "Upload customer PO"}>
      <form onSubmit={(e) => { e.preventDefault(); if (!problems.length && !big) submit(); }} className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <FileDrop compact onFiles={(f) => setFiles([...files, ...f])}>
            <p className="font-semibold text-navy">{files.length ? "Add more files" : "Drop the PO file here, or click to choose"}</p>
            <p className="text-xs text-muted">Any type: PDF, Excel, Word, photo, email · up to 25 MB each</p>
          </FileDrop>
          {files.length > 0 && (
            <ul className="mt-2 space-y-1">
              {files.map((f, i) => (
                <li key={`${f.name}-${i}`} className="flex items-center gap-2 text-sm">
                  <span className={`w-11 rounded px-1 py-0.5 text-center text-[10px] font-bold ${KIND_STYLES[fileKind(f.name)] ?? "bg-paper text-muted"}`}>{fileKind(f.name)}</span>
                  <span className="min-w-0 flex-1 truncate">{f.name}</span>
                  <span className="text-muted">{formatSize(f.size)}</span>
                  <button type="button" aria-label={`Remove ${f.name}`} className="px-1 text-danger"
                    onClick={() => setFiles(files.filter((_, j) => j !== i))}>✕</button>
                </li>
              ))}
            </ul>
          )}
          {big && <p className="mt-1 text-sm text-danger">{big}</p>}
        </div>
        <Field label="Customer" className="sm:col-span-2">
          {(id) => (
            <Select id={id} value={form.customer_id} onChange={set("customer_id")} autoFocus={!cpo}>
              <option value="">Pick the customer…</option>
              {customers.map((c) => <option key={c.id} value={c.id}>{c.company_name}</option>)}
            </Select>
          )}
        </Field>
        <Field label="Customer's PO number">{(id) => <Input id={id} value={form.po_no} onChange={set("po_no")} />}</Field>
        <Field label="PO date">{(id) => <Input id={id} type="date" value={form.po_date} onChange={set("po_date")} />}</Field>
        <Field label="Project name" className="sm:col-span-2" hint="Used to total our purchases for this job.">
          {(id) => <Input id={id} value={form.project_name} onChange={set("project_name")} />}
        </Field>
        <Field label="PO value (optional)">
          {(id) => (
            <div className="flex gap-2">
              <Select aria-label="Currency" value={form.currency} onChange={set("currency")} className="!w-20">
                <option>INR</option><option>USD</option>
              </Select>
              <Input id={id} inputMode="decimal" value={form.amount} onChange={set("amount")} placeholder="Before GST" />
            </div>
          )}
        </Field>
        <Field label="Quantity (optional)" hint="Total units ordered">
          {(id) => <Input id={id} inputMode="decimal" value={form.quantity} onChange={set("quantity")} />}
        </Field>
        <Field label="Status">
          {(id) => (
            <Select id={id} value={form.status} onChange={set("status")}>
              {(Object.keys(CPO_STATUS_LABELS) as CpoStatus[]).map((s) => <option key={s} value={s}>{CPO_STATUS_LABELS[s]}</option>)}
            </Select>
          )}
        </Field>
        <Field label="Items / description (optional)" className="sm:col-span-2">
          {(id) => <Textarea id={id} rows={2} value={form.description} onChange={set("description")} />}
        </Field>
        <Field label="Notes (optional)" className="sm:col-span-2">
          {(id) => <Textarea id={id} rows={2} value={form.notes} onChange={set("notes")} />}
        </Field>
        {error && <div className="sm:col-span-2"><ErrorNote message={error} /></div>}
        {problems.length > 0 && <p className="text-sm text-muted sm:col-span-2">To save: {problems.join("; ")}.</p>}
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" busy={busy} disabled={problems.length > 0 || !!big}>
            {files.length ? `Save and upload ${files.length} file${files.length === 1 ? "" : "s"}` : "Save"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
