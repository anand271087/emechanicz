/** Customer POs: purchase orders received from customers, with their uploaded files. */
import { apiFetch } from "../../lib/api";
import type { Currency } from "../../lib/inr";

export type CpoStatus = "received" | "in_progress" | "on_hold" | "cancelled" | "closed";

export interface CpoFile {
  id: string;
  name: string;
  size: number;
  content_type: string;
  created_at: string;
}

export interface CustomerPo {
  id: string;
  customer_id: string;
  customers: { id: string; company_name: string } | null;
  po_no: string;
  po_date: string | null;
  project_name: string;
  description: string;
  quote_id: string | null;
  amount: number | null;
  quantity?: number | null;
  currency: Currency;
  status: CpoStatus;
  notes: string;
  files: CpoFile[];
  purchase_count: number;
  purchase_subtotal: number;
  purchase_total: number;
  created_at: string;
}

export const CPO_STATUS_LABELS: Record<CpoStatus, string> = {
  received: "PO Received", in_progress: "In Progress", on_hold: "On Hold", cancelled: "Cancelled", closed: "Closed",
};

export const CPO_STATUS_STYLES: Record<CpoStatus, string> = {
  received: "bg-fixture-soft text-navy",
  in_progress: "bg-draft-soft text-draft",
  on_hold: "bg-paper text-muted",
  cancelled: "bg-danger-soft text-danger",
  closed: "bg-sent-soft text-sent",
};

export const MAX_FILE_MB = 25;

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** A short label for the file type, shown on its icon. */
export function fileKind(name: string): string {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "pdf") return "PDF";
  if (["xls", "xlsx", "xlsm", "csv"].includes(ext)) return "XLS";
  if (["doc", "docx", "rtf", "odt"].includes(ext)) return "DOC";
  if (["png", "jpg", "jpeg", "gif", "webp", "heic", "bmp", "tif", "tiff"].includes(ext)) return "IMG";
  if (["eml", "msg"].includes(ext)) return "MAIL";
  if (["zip", "rar", "7z"].includes(ext)) return "ZIP";
  return ext ? ext.slice(0, 4).toUpperCase() : "FILE";
}

export const KIND_STYLES: Record<string, string> = {
  PDF: "bg-danger-soft text-danger", XLS: "bg-sent-soft text-sent", DOC: "bg-fixture-soft text-navy",
  IMG: "bg-draft-soft text-draft",
};

/** Files over the size limit, as a message, or "" when all are fine. */
export function tooBig(files: File[]): string {
  const big = files.filter((f) => f.size > MAX_FILE_MB * 1024 * 1024).map((f) => f.name);
  return big.length ? `Larger than ${MAX_FILE_MB} MB: ${big.join(", ")}` : "";
}

/** Open a file in a new tab (PDFs and images show in the browser; other types download). */
export async function openFile(cpoId: string, file: CpoFile): Promise<void> {
  const tab = window.open("", "_blank");
  const res = await apiFetch(`/api/v1/customer-pos/${cpoId}/files/${file.id}?inline=true`);
  const url = URL.createObjectURL(await res.blob());
  if (tab) tab.location.href = url;
  else window.location.href = url;
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Quantity as written: whole numbers without decimals, Indian grouping. */
export function formatQty(q: number): string {
  return q.toLocaleString("en-IN", { maximumFractionDigits: 2 });
}

export type CpoSort = "added" | "date_desc" | "date_asc";

/** Orders the list: as added (newest first, the server's order) or by PO date; POs with no date go last. */
export function sortCpos<T extends { po_date?: string | null }>(list: T[], sort: CpoSort): T[] {
  if (sort === "added") return list;
  const dir = sort === "date_desc" ? -1 : 1;
  return [...list].sort((a, b) => {
    if (!a.po_date || !b.po_date) return a.po_date ? -1 : b.po_date ? 1 : 0;
    return a.po_date < b.po_date ? -dir : a.po_date > b.po_date ? dir : 0;
  });
}
