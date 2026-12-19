import { useState } from "react";
import { Button, Input, Panel, useToast } from "../../components/ui";
import { api } from "../../lib/api";
import { formatDate, formatMoney } from "../../lib/inr";

interface PriceCheckResult {
  po_lines: { description: string; part_no: string; unit: string; qty: number; unit_price: number; po_no: string; po_date: string | null; vendor: string }[];
  stock: { code: string; name: string; part_no: string; unit: string; on_hand: number }[];
}

/** On the cost sheet: what we paid for a part on vendor POs and what is in stock. */
export default function PriceCheck({ className = "" }: { className?: string }) {
  const toast = useToast();
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [r, setR] = useState<PriceCheckResult | null>(null);

  async function check(e: React.FormEvent) {
    e.preventDefault();
    if (!q.trim()) return;
    setBusy(true);
    try {
      setR(await api<PriceCheckResult>(`/api/v1/quotes/price-check?q=${encodeURIComponent(q)}`));
    } catch (err) {
      toast((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title="Check our prices" className={className}
      actions={<span className="text-sm text-muted">What we paid on vendor POs, and what is in stock</span>}>
      <form onSubmit={check} className="flex flex-wrap gap-2">
        <Input type="search" aria-label="Part name or part no" placeholder="Part name or part no, e.g. proximity sensor" className="sm:max-w-sm"
          value={q} onChange={(e) => setQ(e.target.value)} />
        <Button type="submit" variant="secondary" busy={busy}>Check</Button>
      </form>
      {r && (!r.po_lines.length && !r.stock.length ? (
        <p className="mt-2 text-sm text-muted">Not bought before and not in stock. Check the price online.</p>
      ) : (
        <div className="mt-3 space-y-3">
          {r.po_lines.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[34rem] text-sm">
                <thead className="text-left text-navy"><tr className="border-b border-line">
                  <th className="py-1.5 pr-2">Bought</th><th className="py-1.5 pr-2">Vendor</th><th className="py-1.5 pr-2">PO</th><th className="py-1.5 text-right">Rate</th>
                </tr></thead>
                <tbody className="divide-y divide-line">
                  {r.po_lines.map((l, i) => (
                    <tr key={i}>
                      <td className="py-1.5 pr-2">{l.description}{l.part_no && <span className="block text-xs text-muted">{l.part_no}</span>}</td>
                      <td className="py-1.5 pr-2">{l.vendor}</td>
                      <td className="py-1.5 pr-2 whitespace-nowrap">{l.po_no}<span className="block text-xs text-muted">{l.po_date ? formatDate(l.po_date) : ""} · {l.qty} {l.unit}</span></td>
                      <td className="py-1.5 text-right font-semibold whitespace-nowrap tabular-nums">{formatMoney(l.unit_price)}/{l.unit}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {r.stock.length > 0 && (
            <ul className="space-y-1 text-sm">
              {r.stock.map((s) => (
                <li key={s.code}><span className="font-medium">In stock:</span> {s.code} · {s.name}{s.part_no ? ` · ${s.part_no}` : ""} ·{" "}
                  <span className={s.on_hand > 0 ? "font-semibold" : "font-semibold text-danger"}>{s.on_hand} {s.unit}</span></li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </Panel>
  );
}
