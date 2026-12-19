import { useState } from "react";
import { Button, Input, Modal } from "../../components/ui";
import { api } from "../../lib/api";

export interface FoundAddress { name: string; label: string; address: string; region: string; india: boolean }

/** "Find on web": search OpenStreetMap for a company or address and pick a result to fill the address and region. */
export default function AddressLookup({ initial, onPick }: { initial: string; onPick: (a: FoundAddress) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<FoundAddress[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function search(text: string) {
    if (text.trim().length < 3) return setError("Type at least 3 letters.");
    setBusy(true);
    setError("");
    try {
      setHits(await api<FoundAddress[]>(`/api/v1/customers/address-lookup?q=${encodeURIComponent(text)}`));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" className="text-xs font-semibold text-navy hover:underline" onClick={() => {
        setOpen(true);
        setQ(initial);
        setHits(null);
        if (initial.trim().length >= 3) search(initial);
      }}>Find on web</button>
      <Modal open={open} onClose={() => setOpen(false)} title="Find the address on the web">
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); search(q); }}>
          <Input type="search" aria-label="Company name, area or city" placeholder="Company name, area, city" value={q} autoFocus
            onChange={(e) => setQ(e.target.value)} />
          <Button type="submit" busy={busy}>Search</Button>
        </form>
        <p className="mt-1 text-xs text-muted">From OpenStreetMap. Add the area or city if the company isn't found, e.g. "Bosch Adugodi Bengaluru".</p>
        {error && <p className="mt-3 text-sm text-danger">{error}</p>}
        {hits && hits.length === 0 && <p className="mt-3 text-sm text-muted">Nothing found. Try fewer words, or the area and city.</p>}
        {hits && hits.length > 0 && (
          <ul className="mt-3 max-h-80 divide-y divide-line overflow-y-auto rounded-md border border-line">
            {hits.map((h, i) => (
              <li key={i}>
                <button type="button" className="block w-full px-3 py-2 text-left hover:bg-paper"
                  onClick={() => { onPick(h); setOpen(false); }}>
                  <span className="block font-medium text-navy">{h.name || h.address.split("\n")[0]}</span>
                  <span className="block text-sm whitespace-pre-line">{h.address}</span>
                  <span className="block text-xs text-muted">{h.region}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Modal>
    </>
  );
}
