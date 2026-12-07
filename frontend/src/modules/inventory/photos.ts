import { useEffect, useRef, useState } from "react";
import { apiFetch } from "../../lib/api";

export const photoPath = (itemId: string, img: string) => `/api/v1/inventory/items/${itemId}/images/${img}`;
/** The same photos for the stock pickers, open to every signed-in member. */
export const optionPhoto = (itemId: string, img: string) => `/api/v1/stock-options/${itemId}/images/${img}`;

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
export function usePhoto(path: string | null, lazy = false) {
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
