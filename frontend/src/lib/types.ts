export interface Customer {
  id: string;
  company_name: string;
  contact_person: string;
  email: string;
  phone: string;
  address: string;
  gst_no: string;
}

export type CustomerIn = Omit<Customer, "id">;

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
}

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
