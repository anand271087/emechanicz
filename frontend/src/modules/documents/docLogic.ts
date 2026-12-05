import { apiFetch } from "../../lib/api";

export interface StudioDoc {
  id: string;
  area: "standard" | "program";
  folder_id: string | null;
  name: string;
  size: number;
  content_type: string;
  description: string;
  uploaded_by: string;
  uploaded_by_email: string;
  created_at: string;
}

export type Area = "standard" | "program";

export interface Folder {
  id: string;
  area?: Area;
  name: string;
  customer_id: string | null;
  customers: { id: string; company_name: string } | null;
  notes: string;
  file_count: number;
  total_size: number;
  last_upload: string | null;
}

export const API = "/api/v1/document-studio";
export const MAX_DOC_MB = 50;
export const STANDARD_ACCEPT = ".pdf,.doc,.docx";

export const isWordOrPdf = (name: string) => /\.(pdf|docx?)$/i.test(name);

/** Open a document in a new tab (PDFs and images show in the browser; others download). */
export async function openDoc(doc: StudioDoc): Promise<void> {
  const tab = window.open("", "_blank");
  const res = await apiFetch(`${API}/documents/${doc.id}?inline=true`);
  const url = URL.createObjectURL(await res.blob());
  if (tab) tab.location.href = url;
  else window.location.href = url;
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export type DocAction = "upload" | "view" | "download" | "delete";

export interface ActivityRow {
  id: string;
  action: DocAction;
  document_id: string | null;
  document_name: string;
  area: Area;
  folder_id: string | null;
  folder_name: string;
  user_name: string;
  user_email: string;
  at: string;
}

type Counts = Record<DocAction, number>;
export interface PeriodSummary extends Counts { key: string; label: string; people: (Counts & { name: string })[] }

export const ACTION_LABELS: Record<DocAction, string> = { upload: "Uploaded", view: "Opened", download: "Downloaded", delete: "Deleted" };
export const ACTION_STYLES: Record<DocAction, string> = {
  upload: "bg-sent-soft text-sent", view: "bg-paper text-muted", download: "bg-fixture-soft text-navy", delete: "bg-danger-soft text-danger",
};

/** "06-12-2026 10:42" in the browser's time (IST for the team). */
export function when(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}-${p(d.getMonth() + 1)}-${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
