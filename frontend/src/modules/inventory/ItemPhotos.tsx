import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useToast } from "../../components/ui";
import { apiFetch, del, downloadFile, uploadFiles } from "../../lib/api";
import type { ItemImage, StockItem } from "./invLogic";
import { MAX_IMAGE_MB, tooBigImage } from "./invLogic";

const base = (itemId: string, img: string) => `/api/v1/inventory/items/${itemId}/images/${img}`;

/** Photos are private, so they come through the API with the sign-in token: each is fetched once and kept as a
 * blob URL for the session. */
const cache = new Map<string, Promise<string>>();
function blobUrl(path: string): Promise<string> {
  let p = cache.get(path);
  if (!p) {
    p = apiFetch(path).then(async (r) => URL.createObjectURL(await r.blob()));
    p.catch(() => cache.delete(path));
    cache.set(path, p);
  }
  return p;
}

/** The URL of a photo once loaded; with `lazy`, only after it has scrolled into view. */
function usePhoto(path: string | null, lazy = false) {
  const ref = useRef<HTMLElement | null>(null);
  const [seen, setSeen] = useState(!lazy);
  const [got, setGot] = useState<{ path: string; url: string } | null>(null);
  useEffect(() => {
    if (seen || !ref.current) return;
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setSeen(true); io.disconnect(); } }, { rootMargin: "200px" });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [seen]);
  useEffect(() => {
    let live = true;
    if (path && seen) blobUrl(path).then((u) => { if (live) setGot({ path, url: u }); }).catch(() => undefined);
    return () => { live = false; };
  }, [path, seen]);
  return { ref, url: got && got.path === path ? got.url : null };
}

/** The list's photo cell: the first photo (hover for a larger view, click to open them all), or a button to add one. */
export function PhotoCell({ item, onChanged }: { item: StockItem; onChanged: () => void }) {
  const first = item.images[0];
  const { ref, url } = usePhoto(first ? `${base(item.id, first.id)}?thumb=true` : null, true);
  const [hover, setHover] = useState<DOMRect | null>(null);
  const [open, setOpen] = useState(false);

  if (!first) return <AddPhoto itemId={item.id} name={item.name} onChanged={onChanged} compact />;
  return (
    <>
      <button type="button" ref={(el) => { ref.current = el; }} aria-label={`Photos of ${item.name}`}
        className="relative block size-10 overflow-hidden rounded-md border border-line bg-paper hover:border-navy focus-visible:border-navy"
        onMouseEnter={(e) => setHover(e.currentTarget.getBoundingClientRect())} onMouseLeave={() => setHover(null)}
        onFocus={(e) => setHover(e.currentTarget.getBoundingClientRect())} onBlur={() => setHover(null)}
        onClick={() => { setHover(null); setOpen(true); }}>
        {url ? <img src={url} alt="" className="size-full object-cover" /> : <span className="block size-full animate-pulse bg-line/60" />}
        {item.images.length > 1 &&
          <span className="absolute bottom-0 right-0 rounded-tl bg-navy/85 px-1 text-[10px] font-semibold leading-4 text-white">{item.images.length}</span>}
      </button>
      {hover && url && createPortal(<HoverPreview url={url} at={hover} name={item.name} count={item.images.length} />, document.body)}
      {open && <PhotoViewer item={item} images={item.images} onClose={() => setOpen(false)} />}
    </>
  );
}

/** A larger view beside the thumbnail while the mouse is over it. */
function HoverPreview({ url, at, name, count }: { url: string; at: DOMRect; name: string; count: number }) {
  const W = 256;
  const left = at.right + 12 + W > window.innerWidth ? at.left - W - 12 : at.right + 12;
  const top = Math.max(8, Math.min(at.top + at.height / 2 - W / 2, window.innerHeight - W - 48));
  return (
    <div role="tooltip" className="pointer-events-none fixed z-50 rounded-lg border border-line bg-white p-1.5 shadow-xl" style={{ left, top, width: W }}>
      <img src={url} alt={`Photo of ${name}`} className="max-h-64 w-full rounded object-contain" />
      <p className="truncate px-1 pt-1 text-xs text-muted">{name}{count > 1 ? ` · ${count} photos` : ""} · click to open</p>
    </div>
  );
}

/** Full-size photos of an item, one at a time (← → keys), with download. */
export function PhotoViewer({ item, images, start = 0, onClose }: { item: Pick<StockItem, "id" | "name">; images: ItemImage[]; start?: number; onClose: () => void }) {
  const [i, setI] = useState(start);
  const ref = useRef<HTMLDialogElement>(null);
  const img = images[Math.min(i, images.length - 1)];
  const { url } = usePhoto(img ? base(item.id, img.id) : null);
  const toast = useToast();
  const step = (d: number) => setI((n) => (n + d + images.length) % images.length);
  useEffect(() => { ref.current?.showModal(); }, []);
  if (!img) return null;
  return (
    <dialog ref={ref} onClose={onClose} aria-label={`Photos of ${item.name}`}
      onKeyDown={(e) => { if (e.key === "ArrowRight") step(1); if (e.key === "ArrowLeft") step(-1); }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      className="m-auto max-h-[95vh] w-[min(1000px,calc(100vw-1.5rem))] rounded-lg bg-white p-0 shadow-2xl backdrop:bg-navy-deep/70">
      <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-2.5">
        <p className="min-w-0 truncate font-semibold text-navy">{item.name}
          <span className="font-normal text-muted"> · {img.name}{images.length > 1 ? ` (${i + 1} of ${images.length})` : ""}</span></p>
        <span className="flex shrink-0 items-center gap-2">
          <button type="button" className="rounded-md bg-navy px-2.5 py-1 text-xs font-semibold text-white hover:bg-navy/90"
            onClick={() => downloadFile(`${base(item.id, img.id)}?download=true`).catch((e) => toast((e as Error).message, "error"))}>Download</button>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded p-1 text-muted hover:bg-paper">✕</button>
        </span>
      </header>
      <div className="relative flex h-[75vh] items-center justify-center bg-paper">
        {url ? <img src={url} alt={`${item.name}: ${img.name}`} className="max-h-full max-w-full object-contain" /> : <span className="text-sm text-muted">Loading…</span>}
        {images.length > 1 && <>
          <button type="button" aria-label="Previous photo" onClick={() => step(-1)}
            className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-white/90 px-3 py-2 text-lg font-bold text-navy shadow hover:bg-white">‹</button>
          <button type="button" aria-label="Next photo" onClick={() => step(1)}
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-white/90 px-3 py-2 text-lg font-bold text-navy shadow hover:bg-white">›</button>
        </>}
      </div>
    </dialog>
  );
}

/** Pick photos (or take one with a phone camera) and upload them. */
export function AddPhoto({ itemId, name, onChanged, compact = false }: { itemId: string; name: string; onChanged: () => void; compact?: boolean }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  async function upload(files: File[]) {
    const big = tooBigImage(files);
    if (big) { toast(big, "error"); return; }
    setBusy(true);
    try {
      await uploadFiles(`/api/v1/inventory/items/${itemId}/images`, files);
      toast(files.length === 1 ? "Photo added" : `${files.length} photos added`);
      onChanged();
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }
  return (
    <label title={`Add photos of ${name}`} className={`cursor-pointer ${busy ? "pointer-events-none opacity-50" : ""} ${compact
      ? "flex size-10 items-center justify-center rounded-md border border-dashed border-line text-muted hover:border-navy hover:text-navy"
      : "inline-flex items-center rounded-md border border-line px-3 py-1.5 text-sm font-medium text-navy hover:border-navy"}`}>
      <input type="file" accept="image/*" multiple className="sr-only" aria-label={`Add photos of ${name}`}
        onChange={(e) => { const fs = [...(e.target.files ?? [])]; e.target.value = ""; if (fs.length) upload(fs); }} />
      {busy ? (compact ? "…" : "Uploading…") : compact ? <span aria-hidden className="text-lg leading-none">+</span> : "+ Add photos"}
    </label>
  );
}

/** The item page's photos: a grid of thumbnails (click to open), add more, remove your own. */
export function PhotosPanel({ item, mayRemove, onChanged }: { item: StockItem; mayRemove: (img: ItemImage) => boolean; onChanged: () => void }) {
  const toast = useToast();
  const [open, setOpen] = useState<number | null>(null);
  async function remove(img: ItemImage) {
    if (!window.confirm(`Delete the photo ${img.name}?`)) return;
    try {
      await del(base(item.id, img.id));
      toast("Photo deleted");
      onChanged();
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }
  return (
    <div>
      {item.images.length === 0 ? <p className="mb-3 text-sm text-muted">No photos yet. JPG, PNG, WebP or GIF, up to {MAX_IMAGE_MB} MB each.</p> : (
        <ul className="mb-3 flex flex-wrap gap-3">
          {item.images.map((img, n) => (
            <li key={img.id} className="w-32">
              <Thumb itemId={item.id} img={img} onOpen={() => setOpen(n)} />
              <p className="mt-1 truncate text-xs text-muted" title={img.name}>{img.name}</p>
              {mayRemove(img) && <button type="button" className="text-xs text-danger hover:underline" onClick={() => remove(img)}>Delete</button>}
            </li>
          ))}
        </ul>
      )}
      <AddPhoto itemId={item.id} name={item.name} onChanged={onChanged} />
      {open !== null && <PhotoViewer item={item} images={item.images} start={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function Thumb({ itemId, img, onOpen }: { itemId: string; img: ItemImage; onOpen: () => void }) {
  const { url } = usePhoto(`${base(itemId, img.id)}?thumb=true`);
  return (
    <button type="button" onClick={onOpen} aria-label={`Open ${img.name}`}
      className="block size-32 overflow-hidden rounded-md border border-line bg-paper hover:border-navy">
      {url ? <img src={url} alt="" className="size-full object-cover" /> : <span className="block size-full animate-pulse bg-line/60" />}
    </button>
  );
}
