export type StockState = "ok" | "low" | "out";
export type MoveKind = "opening" | "in" | "po_receipt" | "issue" | "return" | "dc_out" | "dc_return" | "adjust";
export type ManualKind = "opening" | "in" | "issue" | "return" | "adjust";

export interface StockOption {
  id: string; code: string; name: string; unit: string; on_hand: number; part_no?: string; images?: { id: string; name: string }[];
}

/** Options whose code, name or part no hold every word typed, in list order. */
export function filterOptions(options: StockOption[], text: string): StockOption[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return options;
  return options.filter((o) => { const hay = `${o.code} ${o.name} ${o.part_no ?? ""}`.toLowerCase(); return words.every((w) => hay.includes(w)); });
}

export interface ItemImage { id: string; name: string; size: number; uploaded_by: string | null; created_at: string | null }

export interface StockItem {
  id: string; code: string; name: string; part_no: string; unit: string; category: string; location: string; min_qty: number;
  notes: string; active: boolean; on_hand: number; state: StockState; last_move: string | null; images: ItemImage[];
}

export const MAX_IMAGE_MB = 10;
/** A message naming the first photo over the size limit, or "". */
export function tooBigImage(files: File[]): string {
  const big = files.find((f) => f.size > MAX_IMAGE_MB * 1024 * 1024);
  return big ? `${big.name} is larger than ${MAX_IMAGE_MB} MB.` : "";
}

/** The list's query string for its filters; the Excel download uses the same one, so it holds what the list shows. */
export function listQuery(state: string, category: string, search: string): string {
  return new URLSearchParams({ state, category, search: search.trim() }).toString();
}

export interface StockMove {
  id: string; item_id: string; on_date: string; kind: MoveKind; kind_label: string; qty: number; manual: boolean;
  project_id: string | null; project_title: string; person_id: string | null; person_name: string;
  po_id: string | null; po_no: string; dc_id: string | null; dc_no: string; material_request_id: string | null;
  note: string; by: string; balance?: number; created_by: string | null;
}

export interface StockItemDetail extends StockItem { moves: StockMove[] }

export const STATE_LABELS: Record<StockState, string> = { ok: "In stock", low: "Running low", out: "Out of stock" };
export const STATE_STYLES: Record<StockState, string> = {
  ok: "bg-sent-soft text-sent", low: "bg-draft-soft text-draft", out: "bg-danger-soft text-danger",
};

export const MANUAL_KINDS: { kind: ManualKind; label: string; hint: string }[] = [
  { kind: "in", label: "Stock in", hint: "Bought without a PO, found, or made here" },
  { kind: "issue", label: "Issue", hint: "Taken out for a project or for use" },
  { kind: "return", label: "Return", hint: "Unused material back from a project" },
  { kind: "adjust", label: "Stock-take", hint: "Enter what you counted; the difference is booked" },
  { kind: "opening", label: "Opening stock", hint: "What was there when you started using Inventory" },
];

/** "12", "2.5", "-3" — quantities without trailing zeros. */
export function qtyText(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2)));
}

/** "+5" for stock coming in, "−3" for going out. */
export function signed(n: number): string {
  return n > 0 ? `+${qtyText(n)}` : `−${qtyText(-n)}`;
}

/** What a manual movement will do to the stock: the change, the stock after it, and a problem if it can't be done. */
export function preview(kind: ManualKind, qty: number | null, onHand: number): { change: number; after: number; problem: string } {
  if (qty === null || Number.isNaN(qty) || qty < 0) return { change: 0, after: onHand, problem: "Enter a quantity" };
  if (kind === "adjust") {
    const change = Math.round((qty - onHand) * 100) / 100;
    return { change, after: qty, problem: change === 0 ? "That's what the stock shows already" : "" };
  }
  if (qty === 0) return { change: 0, after: onHand, problem: "Enter a quantity" };
  const change = kind === "issue" ? -qty : qty;
  const after = Math.round((onHand + change) * 100) / 100;
  return { change, after, problem: after < 0 ? `Only ${qtyText(onHand)} in stock` : "" };
}

/** Label for an item in pickers: "FAS-01 · M6 bolt (40 Nos)". */
export function optionLabel(o: StockOption): string {
  return `${o.code ? `${o.code} · ` : ""}${o.name} (${qtyText(o.on_hand)} ${o.unit})`;
}

/** The likeliest stock item for a line's description: the same name, or one whose code appears in it. */
export function guessItem(options: StockOption[], description: string, partNo = ""): StockOption | undefined {
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
  const d = norm(description), p = norm(partNo);
  return options.find((o) => norm(o.name) === d)
    ?? options.find((o) => o.code && (norm(o.code) === p || (d.length > 0 && d.includes(norm(o.code)))));
}
