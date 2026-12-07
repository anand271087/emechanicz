import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { HoverPreview, PhotoViewer } from "./ItemPhotos";
import { optionPhoto, usePhoto } from "./photos";
import { filterOptions, optionLabel, type StockOption } from "./invLogic";

type Hover = { o: StockOption; url: string; at: DOMRect };
type Place = { left: number; top: number; width: number; maxH: number };

/** Pick a stock item for a PO line, DC line or request; empty means "not a stock item". A searchable list with each
 * item's photo: hover a photo for a larger view, click it to open the photos. */
export default function StockPicker({ options, value, onChange, label, emptyLabel = "Not a stock item", id }:
  { options: StockOption[]; value: string; onChange: (id: string) => void; label: string; emptyLabel?: string; id?: string }) {
  const [place, setPlace] = useState<Place | null>(null);
  const [text, setText] = useState("");
  const [active, setActive] = useState(0);
  const [hover, setHover] = useState<Hover | null>(null);
  const [viewing, setViewing] = useState<StockOption | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const listId = `${id ?? label.replace(/\W+/g, "-")}-list`;
  const selected = options.find((o) => o.id === value);
  const rows: (StockOption | null)[] = [null, ...filterOptions(options, text)];
  const open = place !== null;
  /** Show a hovered photo beside the list, not over it. */
  const hoverBeside = (h: Hover | null) => {
    const box = pop.current?.getBoundingClientRect();
    setHover(h && box ? { ...h, at: new DOMRect(box.left, h.at.top, box.width, h.at.height) } : h);
  };

  function show() {
    const r = btn.current!.getBoundingClientRect();
    const width = Math.min(Math.max(r.width, 420), window.innerWidth - 16);
    const below = window.innerHeight - r.bottom - 12, above = r.top - 12;
    const up = below < 300 && above > below;
    const maxH = Math.min(380, up ? above : below);
    setPlace({ left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)), top: up ? r.top - maxH - 4 : r.bottom + 4, width, maxH });
    setText("");
    setActive(Math.max(0, rows.findIndex((o) => (o?.id ?? "") === value)));
  }
  function close(refocus = true) {
    setPlace(null);
    setHover(null);
    if (refocus) btn.current?.focus();
  }
  function choose(o: StockOption | null) {
    onChange(o?.id ?? "");
    close();
  }

  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      const t = e.target as Node;
      if (!pop.current?.contains(t) && !btn.current?.contains(t)) close(false);
    };
    const away = () => close(false);
    document.addEventListener("mousedown", outside);
    document.addEventListener("scroll", outside, true);  // the page or a dialog scrolled: the list would drift
    window.addEventListener("resize", away);
    return () => {
      document.removeEventListener("mousedown", outside);
      document.removeEventListener("scroll", outside, true);
      window.removeEventListener("resize", away);
    };
  }, [open]);

  useEffect(() => {
    if (open) pop.current?.querySelector(`[data-row="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  function keys(e: KeyboardEvent) {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(rows.length - 1, a + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === "Enter") { e.preventDefault(); if (rows[active] !== undefined) choose(rows[active]); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === "Tab") close(false);
  }

  return (
    <>
      <button ref={btn} id={id} type="button" aria-label={label} aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined}
        onClick={() => (open ? close() : show())}
        onKeyDown={(e) => { if ((e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") && !open) { e.preventDefault(); show(); } }}
        className="flex w-full min-w-0 items-center gap-2 rounded-md border border-line bg-white px-2 py-1 text-left text-sm hover:border-navy focus-visible:border-navy focus-visible:outline-none">
        {selected ? <Thumb o={selected} size="size-7" onHover={setHover} /> : null}
        <span className={`min-w-0 flex-1 truncate ${selected ? "text-ink" : "text-muted"}`}>{selected ? optionLabel(selected) : emptyLabel}</span>
        <span aria-hidden className="text-xs text-muted">▾</span>
      </button>

      {open && (
        <div ref={pop} className="fixed z-40 flex flex-col overflow-hidden rounded-lg border border-line bg-white shadow-xl"
          style={{ left: place.left, top: place.top, width: place.width, maxHeight: place.maxH }}>
          <div className="border-b border-line p-2">
            <input autoFocus type="search" value={text} placeholder="Search code, name or part no…" aria-label={`Search ${label}`}
              role="combobox" aria-expanded aria-controls={listId} aria-activedescendant={`${listId}-${active}`}
              onChange={(e) => { setText(e.target.value); setActive(e.target.value ? 1 : 0); }} onKeyDown={keys}
              className="w-full rounded-md border border-line px-2 py-1 text-sm focus:border-navy focus:outline-none" />
          </div>
          <ul id={listId} role="listbox" aria-label={label} className="min-h-0 flex-1 overflow-y-auto py-1">
            {rows.map((o, n) => (
              <li key={o?.id ?? ""} id={`${listId}-${n}`} data-row={n} role="option" aria-selected={(o?.id ?? "") === value}
                onMouseEnter={() => setActive(n)} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(o)}
                className={`flex cursor-pointer items-center gap-2.5 px-2 py-1.5 text-sm ${n === active ? "bg-fixture-soft" : ""}`}>
                {o ? <>
                  <Thumb o={o} size="size-10" onHover={hoverBeside} onOpen={() => { close(false); setViewing(o); }} />
                  <span className="min-w-0 flex-1">
                    <span className={`block truncate ${(o.id === value) ? "font-semibold text-navy" : "font-medium text-ink"}`}>
                      {o.code && <span className="font-mono text-xs text-muted">{o.code} · </span>}{o.name}</span>
                    {o.part_no && <span className="block truncate text-xs text-muted">{o.part_no}</span>}
                  </span>
                  <span className={`shrink-0 text-xs tabular-nums ${o.on_hand > 0 ? "text-muted" : "font-semibold text-danger"}`}>
                    {Number(o.on_hand.toFixed(2))} {o.unit}</span>
                </> : <span className="py-1 pl-1 text-muted">{emptyLabel}</span>}
              </li>
            ))}
            {rows.length === 1 && text && <li className="px-3 py-2 text-sm text-muted">No stock item matches “{text}”.</li>}
          </ul>
        </div>
      )}
      {hover && <HoverPreview url={hover.url} at={hover.at} name={hover.o.name} count={hover.o.images?.length ?? 0} />}
      {viewing && <PhotoViewer item={viewing} images={viewing.images ?? []} path={optionPhoto} onClose={() => setViewing(null)} />}
    </>
  );
}

/** An option's first photo (a blank square when it has none). */
function Thumb({ o, size, onHover, onOpen }: { o: StockOption; size: string; onHover: (h: Hover | null) => void; onOpen?: () => void }) {
  const first = o.images?.[0];
  const { ref, url } = usePhoto(first ? `${optionPhoto(o.id, first.id)}?thumb=true` : null, true);
  if (!first) return <span aria-hidden className={`${size} shrink-0 rounded border border-dashed border-line bg-paper`} />;
  const enter = (e: MouseEvent<HTMLElement>) => { if (url) onHover({ o, url, at: e.currentTarget.getBoundingClientRect() }); };
  const img = url ? <img src={url} alt="" className="size-full object-cover" /> : <span className="block size-full animate-pulse bg-line/60" />;
  return onOpen ? (
    <button type="button" ref={(el) => { ref.current = el; }} aria-label={`Open photos of ${o.name}`} title="Open photos"
      onMouseEnter={enter} onMouseLeave={() => onHover(null)} onClick={(e) => { e.stopPropagation(); onHover(null); onOpen(); }}
      className={`${size} shrink-0 overflow-hidden rounded border border-line bg-paper hover:border-navy`}>{img}</button>
  ) : (
    <span ref={(el) => { ref.current = el; }} onMouseEnter={enter} onMouseLeave={() => onHover(null)}
      className={`${size} shrink-0 overflow-hidden rounded border border-line bg-paper`}>{img}</span>
  );
}
