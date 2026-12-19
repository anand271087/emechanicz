export interface Customer {
  id: string;
  company_name: string;
  contact_person: string;
  email: string;
  phone: string;
  address: string;
  gst_no: string;
  /** Indian state / union territory (or "Outside India"); empty if not given. */
  state?: string;
  /** Everyone we deal with there; the first is the main contact (contact_person / phone / email). */
  contacts?: CustomerContact[];
}

export interface CustomerContact { name: string; designation: string; phone: string; email: string }

export type CustomerIn = Omit<Customer, "id">;

/** A customer's contact people; older customers have only the main contact. */
export function contactsOf(c: Pick<Customer, "contact_person" | "phone" | "email" | "contacts">): CustomerContact[] {
  if (c.contacts && c.contacts.length) return c.contacts;
  return c.contact_person || c.phone || c.email ? [{ name: c.contact_person, designation: "", phone: c.phone, email: c.email }] : [];
}

export interface QuoteItemIn {
  sl_no: number;
  description: string;
  qty: number | null;
  unit_price: number | null;
  group_id: number | null;
  ets_part_no?: string;
  material_part_no?: string;
  category?: string;
}

export interface BomRowIn {
  sl_no: number;
  ets_part_no: string;
  description: string;
  material_part_no: string;
  qty: number | null;
  unit_price: number | null;
  category: string;
}

export interface BomRow extends BomRowIn {
  total: number | null;
}

export interface Part {
  id: string;
  ets_part_no: string;
  description: string;
  material_part_no: string;
  category: string;
  unit_price: number | null;
}

export interface QuoteItem extends QuoteItemIn {
  id: string;
  total: number | null;
}

export type QuoteStatus = "draft" | "sent";

export type QuoteFormat = "standard" | "detailed";
export type Currency = "INR" | "USD";

export interface Contact {
  name: string;
  mobile: string;
  email: string;
}

export interface DetailedFields {
  project_title: string;
  introduction: string;
  overview: string;
  deliverables: string[];
  order_address: string;
  sales_contact: Contact;
  technical_contact: Contact;
  bank_details: string[];
  terms_after: string[];
  closing: string;
}

export interface DetailedDefaults extends DetailedFields {
  cover_address: string;
  terms: string[];
}

export interface QuoteIn {
  ref_no: string;
  customer_id: string;
  kind_attn: string;
  quote_date: string;
  issue_status: string;
  intro: string;
  terms: string[];
  items: QuoteItemIn[];
  format: QuoteFormat;
  currency: Currency;
  details: DetailedFields;
  bom: BomRowIn[];
  show_bom: boolean;
}

export interface Quote extends Omit<QuoteIn, "items" | "bom"> {
  bom: BomRow[];
  bom_total: number;
  id: string;
  status: QuoteStatus;
  subtotal: number;
  amount_in_words: string;
  created_at: string;
  updated_at: string;
  customers: Customer | null;
  quote_items: QuoteItem[];
}

export interface QuoteSummary extends Omit<Quote, "customers" | "quote_items"> {
  customers: { company_name: string } | null;
  created_by_name: string;
}

export interface CompanySettings {
  name: string;
  signatory_name: string;
  footer_address: string;
  phone: string;
  emails: string;
  gst_no: string;
  closing_line: string;
  system_generated_note: string;
}

export interface QuoteSeq {
  prefix: string;
  fy: string;
  seq: number;
}

export interface AppSettings {
  company: CompanySettings;
  quote_seq: QuoteSeq;
  default_terms: string[];
  default_intro: string;
  detailed_defaults?: DetailedDefaults;
  po_seq?: QuoteSeq;
  dc_seq?: { fy: string; outward: number; inward: number };
  dc_defaults?: { header_lines: string[]; vat_line: string; outward_remarks: string; inward_remarks: string };
  po_defaults?: { gst_percent: number; billing_address?: string; billing_contact?: string; tin_line?: string; location?: string;
    delivery_address: string; terms: string[] };
  roles?: RolePreset[];
}

/** A preset of modules (and "can assign tasks") an admin gives a member in one pick. */
export interface RolePreset { name: string; modules: string[]; can_assign_tasks: boolean }

export interface EmailDraft {
  to: string[];
  cc: string[];
  subject: string;
  body: string;
}

export interface AppUser {
  id: string;
  email: string;
  name: string;
  role: "admin" | "user";
  modules: string[];
  can_assign_tasks?: boolean;
  job_role?: string;
  created_at: string | null;
  last_sign_in_at: string | null;
}

export interface ItemDescription {
  id: string;
  description: string;
  description_key: string;
  last_used_at: string;
}

export interface ItemImportResult {
  added: number;
  already_in_list: number;
  repeated_in_file: number;
  blank_rows: number;
}

export type DashboardPeriod = "today" | "30d" | "quarter" | "year";

export interface DashboardQuote {
  id: string;
  ref_no: string;
  customer: string;
  created_at: string;
  value: number;
  currency: Currency;
  created_by_name: string;
}

export interface DashboardData {
  period: DashboardPeriod;
  label: string;
  totals: { quotations: number; value: number; average: number; value_usd: number };
  by_person: { user_id: string; name: string; quotations: number; value: number; value_usd: number;
    quotes: DashboardQuote[] }[];
  top_customers: { name: string; quotations: number; value: number; value_usd: number }[];
  recent: DashboardQuote[];
  monthly: { month: string; label: string; quotations: number; value: number }[];
  customer_pos: {
    count: number; value: number; value_usd: number; open_count: number; open_value: number;
    by_status: { status: string; count: number }[];
    top_customers: DashboardTop[];
    recent: { id: string; po_no: string; po_date: string; customer: string; project_name: string; value: number;
      currency: Currency; status: string }[];
  };
  vendor_pos: {
    count: number; value: number; paid: number; awaiting_approval: number; to_receive: number; balance_due: number;
    by_status: { status: string; count: number }[];
    top_vendors: DashboardTop[];
  };
  vendor_projects: {
    open: number; overdue: number; due_this_week: number; given: number; completed: number; average_progress: number;
    by_status: { status: string; count: number }[];
    by_vendor: { name: string; count: number }[];
    attention: { id: string; title: string; vendor: string; due_on: string | null; days_left: number | null;
      progress: number; status: string }[];
  };
  leave: {
    people: number; pending_approvals: number;
    holidays: { id: string; on_date: string; name: string }[];
    today: DashboardLeave[];
    upcoming: DashboardLeave[];
    by_type: { leave_type: string; label: string; days: number; requests: number }[];
  };
  trend: DashboardMonth[];
  tasks: {
    period_tasks: number; period_done: number; period_hours: number;
    today: { date: string; entered: number; not_entered: number; on_leave: number; tasks: number; done: number; hours: number;
      people: { person_id: string; name: string; team: string; hours: number; tasks: number; done: number; entered: boolean; on_leave: boolean }[] };
  };
  materials: { to_procure: number; ordered: number; late: number; urgent: number; by_project: { name: string; count: number }[] };
  inventory: {
    items: number; low: number; out: number; moves_in: number; moves_out: number;
    attention: { id: string; code: string; name: string; unit: string; on_hand: number; min_qty: number; state: "low" | "out" }[];
    issues_by_project: { name: string; count: number }[];
  };
  manufacturing: {
    machines: Record<"cnc" | "lathe", { open: number; requested: number; accepted: number; on_hold: number; late: number; urgent: number;
      completed: number; stored: number; yet_to_start: number; in_progress: number }>;
    attention: { id: string; machine: "cnc" | "lathe"; job_no: string; part_name: string; qty: number; unit: string;
      status: "requested" | "accepted" | "on_hold"; work_status: "not_started" | "in_progress" | "completed"; urgent: boolean; late: boolean; needed_by: string | null;
      project: string; customer: string; machinist: string }[];
    by_machinist: { person_id: string; name: string; open: number; cnc: number; lathe: number; accepted: number; on_hold: number;
      yet_to_start: number; in_progress: number;
      late: number; urgent: number; completed: number }[];
    unassigned: number;
    /** The materials list in its order, then materials jobs use that aren't listed (listed false). */
    materials: { name: string; grade: string; size: string; shape: "plate" | "rod" | ""; qty: number | null; unit: string;
      counted_on: string | null; listed: boolean; open: number; cnc: number;
      lathe: number; completed: number }[];
  };
}

export interface DashboardTop { name: string; count: number; value: number }

export interface DashboardLeave {
  id: string; person_name: string; team: string; leave_type: string; from_date: string; to_date: string;
  days: number; status: string;
}

export interface DashboardMonth {
  month: string; label: string; year: number;
  quotations: number; quotation_value: number;
  customer_pos: number; customer_po_value: number;
  vendor_pos: number; vendor_po_value: number;
}

export interface ImportItem {
  sl_no: number;
  description: string;
  qty: number | null;
  unit_price: number | null;
  join_above: boolean;
}

export interface ImportDraft {
  customer_name: string;
  kind_attn: string;
  ref_no: string;
  issue_status: string;
  quote_date: string | null;
  intro: string;
  terms: string[];
  items: ImportItem[];
  printed_total: number | null;
  computed_total: number;
  warnings: string[];
  format: QuoteFormat;
  currency: Currency;
  details: Partial<DetailedFields>;
}

export interface ImportReadResult {
  filename: string;
  draft: ImportDraft | null;
  error: string | null;
  already_imported: boolean;
  customer_id: string | null;
}
