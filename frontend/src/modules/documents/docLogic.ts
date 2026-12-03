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

export interface Folder {
  id: string;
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
