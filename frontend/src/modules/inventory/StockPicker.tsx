import { Select } from "../../components/ui";
import { optionLabel, type StockOption } from "./invLogic";

/** Pick a stock item for a PO line, DC line or request; empty means "not a stock item". */
export default function StockPicker({ options, value, onChange, label, emptyLabel = "Not a stock item" }:
  { options: StockOption[]; value: string; onChange: (id: string) => void; label: string; emptyLabel?: string }) {
  return (
    <Select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className="!py-1 text-sm">
      <option value="">{emptyLabel}</option>
      {options.map((o) => <option key={o.id} value={o.id}>{optionLabel(o)}</option>)}
    </Select>
  );
}
