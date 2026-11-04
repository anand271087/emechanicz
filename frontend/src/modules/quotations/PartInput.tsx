import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Input } from "../../components/ui";
import { api } from "../../lib/api";
import { formatMoney } from "../../lib/inr";
import type { Part } from "../../lib/types";

interface Props {
  value: string;
  label: string;
  onChange: (value: string) => void;
  onPick: (part: Part) => void;
}

/** ETS part number box that suggests saved parts (by number or description); picking one fills the row. */
export default function PartInput({ value, label, onChange, onPick }: Props) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [parts, setParts] = useState<Part[]>([]);
  const [active, setActive] = useState(-1);
  const request = useRef(0);

  useEffect(() => {
    if (!open || !value.trim()) {
      setParts([]);
      return;
    }
    const id = ++request.current;
    const t = setTimeout(() => {
      api<Part[]>(`/api/v1/parts?q=${encodeURIComponent(value)}`)
        .then((rows) => id === request.current && (setParts(rows), setActive(-1)))
        .catch(() => id === request.current && setParts([]));
    }, 150);
    return () => clearTimeout(t);
  }, [open, value]);

  const shown = open ? parts : [];
  const pick = (p: Part) => { onPick(p); setOpen(false); };

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Escape") setOpen(false);
    else if (e.key === "ArrowDown" && shown.length) { e.preventDefault(); setActive((i) => (i + 1) % shown.length); }
    else if (e.key === "ArrowUp" && shown.length) { e.preventDefault(); setActive((i) => (i <= 0 ? shown.length - 1 : i - 1)); }
    else if (e.key === "Enter" && active >= 0 && shown[active]) { e.preventDefault(); pick(shown[active]); }
  }

  return (
    <div className="relative">
      <Input role="combobox" aria-label={label} aria-autocomplete="list" aria-expanded={shown.length > 0}
        aria-controls={listId} aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
        placeholder="ETS part no" autoComplete="off" value={value}
        onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}
        onChange={(e) => { onChange(e.target.value); setOpen(true); }} onKeyDown={onKeyDown} />
      {shown.length > 0 && (
        <ul id={listId} role="listbox" aria-label="Saved parts"
          className="absolute left-0 top-full z-20 mt-1 w-80 max-w-[85vw] overflow-hidden rounded-md border border-line bg-white shadow-lg">
          {shown.map((p, i) => (
            <li key={p.id} id={`${listId}-${i}`} role="option" aria-selected={i === active}
              onPointerDown={(e) => e.preventDefault()} onClick={() => pick(p)} onMouseEnter={() => setActive(i)}
              className={`cursor-pointer px-3 py-2 text-sm ${i === active ? "bg-fixture-soft" : ""}`}>
              <span className="font-semibold text-navy">{p.ets_part_no}</span>
              <span className="block truncate text-muted">
                {[p.description, p.material_part_no, p.unit_price !== null ? formatMoney(p.unit_price, "INR") : ""]
                  .filter(Boolean).join(", ")}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
