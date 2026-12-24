import { useEffect, useRef, useState } from "react";
import { FILE_KIND_LABELS, type FileKind } from "./pursuitLogic";

const KINDS = Object.keys(FILE_KIND_LABELS) as FileKind[];

/** A dropdown of tick boxes: what the documents being uploaded are (one or more kinds). */
export default function KindPicker({ value, onChange }: { value: FileKind[]; onChange: (v: FileKind[]) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc, true);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc, true); };
  }, [open]);
  const toggle = (k: FileKind) => onChange(value.includes(k) ? value.filter((x) => x !== k) : KINDS.filter((x) => x === k || value.includes(x)));
  const text = value.length ? value.map((k) => FILE_KIND_LABELS[k]).join(", ") : "Pick what they are…";
  return (
    <div ref={box} className="relative sm:w-64">
      <button type="button" aria-haspopup="listbox" aria-expanded={open} aria-label="Kind of file" title={text}
        onClick={() => setOpen(!open)}
        className={`flex w-full items-center gap-2 rounded-md border bg-white px-3 py-1 text-left text-sm ${value.length ? "border-line" : "border-danger"}`}>
        <span className={`min-w-0 flex-1 truncate ${value.length ? "" : "text-muted"}`}>{text}</span>
        <span aria-hidden className="text-xs text-muted">▾</span>
      </button>
      {open && (
        <ul role="listbox" aria-multiselectable="true" className="absolute bottom-full left-0 z-20 mb-1 w-full rounded-md border border-line bg-white py-1 shadow-lg">
          {KINDS.map((k) => (
            <li key={k}>
              <label className="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-sm hover:bg-paper">
                <input type="checkbox" className="size-4 accent-navy" checked={value.includes(k)} onChange={() => toggle(k)} />
                {FILE_KIND_LABELS[k]}
              </label>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
