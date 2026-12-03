import { useEffect, useId, useMemo, useRef, useState } from "react";
import { filterVendors, type Vendor } from "./poLogic";

/**
 * Type-to-search vendor picker: the list opens under the box, scrolls inside a fixed height (so a long vendor
 * list never runs off the screen) and shows each vendor's specialisation and location. Arrow keys + Enter work.
 */
export default function VendorPicker({ id, vendors, value, onPick }:
  { id?: string; vendors: Vendor[]; value: string; onPick: (vendorId: string) => void }) {
  const listId = useId();
  const picked = vendors.find((v) => v.id === value);
  const [text, setText] = useState(picked?.name ?? "");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  const shown = useMemo(() => filterVendors(vendors, open && text !== picked?.name ? text : ""), [vendors, text, open, picked]);

  // Keep the box in step when the picked vendor changes from outside (new vendor added, PO loaded).
  const [lastPicked, setLastPicked] = useState(picked?.name);
  if (picked?.name !== lastPicked) {
    setLastPicked(picked?.name);
    setText(picked?.name ?? "");
  }

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const choose = (v: Vendor) => {
    onPick(v.id);
    setText(v.name);
    setOpen(false);
  };

  return (
    <div className="relative min-w-0 flex-1">
      <input id={id} role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list"
        autoComplete="off" placeholder="Type to search vendors…" value={text}
        className="w-full rounded-md border border-line bg-white px-3 py-2 pr-9 focus:border-navy focus:outline-none"
        onFocus={(e) => { setOpen(true); setActive(0); e.target.select(); }}
        onChange={(e) => { setText(e.target.value); setOpen(true); setActive(0); }}
        onBlur={() => { setOpen(false); setText(picked?.name ?? ""); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setActive((a) => Math.min(a + 1, shown.length - 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
          else if (e.key === "Enter" && open && shown[active]) { e.preventDefault(); choose(shown[active]); }
          else if (e.key === "Escape") { setOpen(false); setText(picked?.name ?? ""); }
        }} />
      <span aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-muted">▾</span>
      {open && (
        <ul id={listId} ref={listRef} role="listbox"
          className="absolute left-0 right-0 z-30 mt-1 max-h-[min(20rem,50vh)] overflow-y-auto rounded-md border border-line bg-white py-1 shadow-lg">
          {shown.length === 0 && <li className="px-3 py-2 text-sm text-muted">No vendor matches "{text}".</li>}
          {shown.map((v, i) => (
            <li key={v.id} data-i={i} role="option" aria-selected={v.id === value}
              onMouseDown={(e) => { e.preventDefault(); choose(v); }} onMouseEnter={() => setActive(i)}
              className={`cursor-pointer px-3 py-1.5 ${i === active ? "bg-fixture-soft" : ""} ${v.id === value ? "font-semibold text-navy" : ""}`}>
              <span className="block truncate">{v.name}</span>
              {(v.specialisation || v.location) && (
                <span className="block truncate text-xs font-normal text-muted">{[v.specialisation, v.location].filter(Boolean).join(" · ")}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
