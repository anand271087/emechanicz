import { apiFetch } from "../../lib/api";
import type { Currency } from "../../lib/inr";
import type { CustomerContact } from "../../lib/types";

export type PursuitStatus = "open" | "won" | "lost" | "dropped";
export type StepKey = "enquiry" | "requirements" | "quote";
export type QuestionKind = "text" | "date" | "yesno" | "choice";
export type ChecklistGroup = "fixture" | "ate" | "custom";
/** A requirement question (and its answer on an enquiry). Keep in step with RequirementIn in the backend schema. */
export interface Question { key: string; q: string; hint: string; kind: QuestionKind; options: string[]; upload_kind: "" | FileKind }
export interface Requirement extends Partial<Question> { q: string; a: string }
export const GROUP_LABELS: Record<ChecklistGroup, string> = { fixture: "Fixture", ate: "ATE", custom: "Custom solution" };
export type StepStatus = "pending" | "done" | "skipped";
export type PursuitSource = "email" | "phone" | "visit" | "tender" | "referral" | "repeat" | "other";
export type FileKind = "requirement" | "drawing" | "bom" | "other";
export type EnquiryType = "" | "functional_fixture" | "toggle_fixture" | "ict_fixture" | "program_development" | "ate_with_program"
  | "custom_rack" | "buy_and_sell" | "rack_build" | "rework" | "other";

/** The kinds of work an enquiry can be for, in the order the dropdown shows them. Keep in step with EnquiryType in the backend schema. */
export const ENQUIRY_TYPE_LABELS: Record<Exclude<EnquiryType, "">, string> = {
  functional_fixture: "Functional Fixture", toggle_fixture: "Toggle Fixture", ict_fixture: "ICT Fixture",
  program_development: "Program Development", ate_with_program: "ATE with Program", custom_rack: "Custom Rack",
  buy_and_sell: "Buy and Sell", rack_build: "Rack Build", rework: "Rework", other: "Others",
};

export interface Step {
  key: StepKey;
  name: string;
  optional: boolean;
  status: StepStatus;
  on: string | null;
  by: string;
  note: string;
  auto: boolean;
}

export interface PursuitNote { id: string; noted_on: string; text: string; next_on: string | null; author_name: string; created_by: string | null }
export interface PursuitFile { id: string; kind: FileKind; kinds?: FileKind[]; kind_note?: string; question?: string; name: string; size: number; content_type: string; uploaded_by: string | null; created_at: string }

export interface Pursuit {
  id: string;
  enq_no: string;
  title: string;
  customer_id: string | null;
  prospect_name: string;
  party: string;
  contact_name: string;
  contact_phone: string;
  contact_email: string;
  address: string;
  region: string;
  source: PursuitSource;
  enquiry_type: EnquiryType;
  received_on: string;
  quote_due_on: string | null;
  owner_name: string;
  est_value: number | null;
  currency: Currency;
  description: string;
  requirements?: Requirement[];
  has_cost_sheet?: boolean;
  steps: Step[];
  status: PursuitStatus;
  outcome_note: string;
  closed_on: string | null;
  quote_id: string | null;
  customer_po_id: string | null;
  created_by: string | null;
  customers: { id: string; company_name: string; state?: string } | null;
  quotes: { id: string; ref_no: string; status: "draft" | "sent"; quote_date: string; subtotal: number; currency: Currency } | null;
  customer_pos: { id: string; po_no: string; po_date: string | null } | null;
  current_step: StepKey | null;
  done_count: number;
  /** Questions still unanswered (flagged red to ask the customer once requirements are marked gathered). */
  missing_answers?: number;
  next_follow_up: string | null;
  follow_up_due: boolean;
  quote_overdue: boolean;
  notes?: PursuitNote[];
  files?: PursuitFile[];
  latest_note?: PursuitNote | null;
  file_count?: number;
}

export interface QuoteOption { id: string; ref_no: string; status: "draft" | "sent"; quote_date: string; subtotal: number; currency: Currency; customer_id: string; customer: string }

export interface PursuitCustomer {
  id: string; company_name: string; contact_person: string; phone: string; email: string; state: string; address: string;
  gst_no?: string;
  contacts?: CustomerContact[];
}

export interface PursuitOptions {
  customers: PursuitCustomer[];
  quotes: QuoteOption[];
  steps: { key: StepKey; name: string; optional: boolean }[];
  checklist: Record<ChecklistGroup, Question[]>;
  people?: string[];
  handlers?: string[];
  me?: string;
}

export const STATUS_LABELS: Record<PursuitStatus, string> = { open: "Open", won: "Won", lost: "Lost", dropped: "Not pursued" };
export const STATUS_STYLES: Record<PursuitStatus, string> = {
  open: "bg-orange-50 text-orange-800", won: "bg-sent-soft text-sent", lost: "bg-sky-50 text-sky-800", dropped: "bg-danger-soft text-danger",
};
export const SOURCE_LABELS: Record<PursuitSource, string> = {
  email: "Email", phone: "Phone call", visit: "Customer visit", tender: "Tender / RFQ portal", referral: "Referral",
  repeat: "Repeat customer", other: "Other",
};
export const FILE_KIND_LABELS: Record<FileKind, string> = {
  requirement: "Requirement / customer file", drawing: "Concept drawing", bom: "BOM / costing", other: "Other",
};

/** What a document is, in words: its kinds (older files have only `kind`), "Other" replaced by what was typed for it. */
export function fileKindText(f: Pick<PursuitFile, "kind" | "kinds" | "kind_note">, labels: Record<FileKind, string> = FILE_KIND_LABELS): string {
  const ks = f.kinds?.length ? f.kinds : [f.kind];
  return ks.map((k) => (k === "other" && f.kind_note ? f.kind_note : labels[k])).join(", ");
}

/** Short names for the step chips and the pipeline strip, in flow order. */
export const STEP_SHORT: Record<StepKey, string> = { enquiry: "Enquiry", requirements: "Requirements", quote: "Quotation" };
export const STEP_ORDER = Object.keys(STEP_SHORT) as StepKey[];

/** What the person should do on the current step, shown above its buttons. */
export const STEP_HINT: Record<StepKey, string> = {
  enquiry: "Record the enquiry.",
  requirements: "Answer the requirement questions below, then mark the requirements gathered.",
  quote: "Generate the quotation (top right, once requirements are gathered), then price it on its costing sheet.",
};

/** Status in words: an open enquiry is "Quotation in progress" until its quotation step is done ("Quotation given"). */
export function statusText(p: Pick<Pursuit, "status" | "steps">): string {
  if (p.status !== "open") return STATUS_LABELS[p.status];
  return stepOf(p, "quote")?.status === "pending" ? "Quotation in progress" : "Quotation given";
}

export function stepOf(p: Pick<Pursuit, "steps">, key: StepKey): Step | undefined {
  return p.steps.find((s) => s.key === key);
}

/** Text of where the enquiry stands, e.g. "Step 2 of 3: Requirements". */
export function standing(p: Pick<Pursuit, "status" | "current_step" | "steps" | "closed_on">): string {
  if (p.status !== "open") return STATUS_LABELS[p.status];
  if (!p.current_step) return "All steps done";
  return `Step ${STEP_ORDER.indexOf(p.current_step) + 1} of ${p.steps.length}: ${STEP_SHORT[p.current_step]}`;
}

/** Counts of open enquiries by their current step, in flow order, for the pipeline strip. */
export function pipeline(rows: Pick<Pursuit, "status" | "current_step">[]): { key: StepKey; count: number }[] {
  const counts = new Map<StepKey, number>();
  for (const r of rows) if (r.status === "open" && r.current_step) counts.set(r.current_step, (counts.get(r.current_step) ?? 0) + 1);
  return STEP_ORDER.filter((k) => k !== "enquiry").map((key) => ({ key, count: counts.get(key) ?? 0 }));
}

export const MAX_FILE_MB = 50;
export function tooBig(files: File[]): string {
  const big = files.find((f) => f.size > MAX_FILE_MB * 1024 * 1024);
  return big ? `${big.name} is larger than ${MAX_FILE_MB} MB.` : "";
}

export async function openPursuitFile(pursuitId: string, file: PursuitFile): Promise<void> {
  const tab = window.open("", "_blank");
  const res = await apiFetch(`/api/v1/pursuits/${pursuitId}/files/${file.id}?inline=true`);
  const url = URL.createObjectURL(await res.blob());
  if (tab) tab.location.href = url;
  else window.location.href = url;
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
