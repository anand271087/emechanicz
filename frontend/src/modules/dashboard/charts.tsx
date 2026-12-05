import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { compactINR, formatINR } from "../../lib/inr";
import type { DashboardMonth } from "../../lib/types";
import { monthTick, niceMax, spreadLabels, TREND_SERIES, trendValue, type TrendMode } from "./dashLogic";

/** Width of an element, kept up to date as the window or the layout changes. */
function useWidth(min = 280): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(min, e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [min]);
  return [ref, width];
}

export function Swatch({ color, line }: { color: string; line?: boolean }) {
  return line
    ? <span className="inline-block h-0.5 w-4 rounded-full" style={{ background: color }} aria-hidden="true" />
    : <span className="inline-block size-2.5 rounded-sm" style={{ background: color }} aria-hidden="true" />;
}

const H = 240;
const PAD = { top: 14, right: 98, bottom: 26, left: 52 };

/**
 * Quotations, customer POs and vendor POs per month over the last 12 months, as counts or rupee value.
 * One y-axis (the same unit for all three lines), a legend, labels at the line ends, a crosshair with a
 * tooltip per month, and a table view.
 */
export function TrendChart({ months, mode, asTable }: { months: DashboardMonth[]; mode: TrendMode; asTable: boolean }) {
  const [hover, setHover] = useState<number | null>(null);
  const [box, width] = useWidth();
  const fmt = (v: number) => (mode === "count" ? String(v) : compactINR(v));
  const full = (v: number) => (mode === "count" ? String(v) : `₹ ${formatINR(v)}`);

  if (asTable) {
    return (
      <div className="overflow-x-auto">
        <table className="w-full min-w-[420px] text-left text-sm">
          <thead className="text-muted">
            <tr>
              <th className="py-1.5 font-medium">Month</th>
              {TREND_SERIES.map((s) => <th key={s.key} className="py-1.5 text-right font-medium">{s.label}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {months.map((m) => (
              <tr key={m.month}>
                <td className="py-1.5">{m.label} {m.year}</td>
                {TREND_SERIES.map((s) => <td key={s.key} className="py-1.5 text-right">{full(trendValue(m, s.key, mode))}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  const max = niceMax(Math.max(0, ...months.flatMap((m) => TREND_SERIES.map((s) => trendValue(m, s.key, mode)))));
  const plotW = width - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const step = months.length > 1 ? plotW / (months.length - 1) : plotW;
  const x = (i: number) => PAD.left + i * step;
  const y = (v: number) => PAD.top + plotH - (v / max) * plotH;
  const last = months.length - 1;
  const ends = spreadLabels(TREND_SERIES.map((s) => y(trendValue(months[last], s.key, mode))), 14, PAD.top, PAD.top + plotH);
  const everyOther = width < 560;

  return (
    <div ref={box} className="relative">
      <svg width={width} height={H} viewBox={`0 0 ${width} ${H}`} role="img"
        aria-label={`Last 12 months, ${mode === "count" ? "number of documents" : "value in rupees"} per month. Use the table view for the figures.`}>
        {[0, max / 2, max].map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={PAD.left + plotW} y1={y(t)} y2={y(t)} stroke="var(--color-line)" strokeWidth={1} />
            <text x={PAD.left - 8} y={y(t) + 4} textAnchor="end" fontSize={11} fill="var(--color-muted)">{fmt(t)}</text>
          </g>
        ))}
        <line x1={PAD.left} x2={PAD.left + plotW} y1={PAD.top + plotH} y2={PAD.top + plotH} stroke="var(--color-muted)" />
        {months.map((m, i) => (!everyOther || i % 2 === last % 2) && (
          <text key={m.month} x={x(i)} y={H - 8} textAnchor="middle" fontSize={11} fill="var(--color-muted)">
            {monthTick(m, i === 0)}
          </text>
        ))}
        {hover !== null && (
          <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={PAD.top + plotH} stroke="var(--color-muted)" strokeDasharray="3 3" />
        )}
        {TREND_SERIES.map((s) => (
          <polyline key={s.key} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round"
            points={months.map((m, i) => `${x(i)},${y(trendValue(m, s.key, mode))}`).join(" ")} />
        ))}
        {TREND_SERIES.map((s, k) => {
          const v = trendValue(months[last], s.key, mode);
          return (
            <g key={s.key}>
              <circle cx={x(last)} cy={y(v)} r={4} fill={s.color} stroke="#fff" strokeWidth={2} />
              <text x={x(last) + 10} y={ends[k] + 4} fontSize={11} fill="var(--color-ink)">
                <tspan fontWeight={600}>{fmt(v)}</tspan> {s.label}
              </text>
            </g>
          );
        })}
        {hover !== null && TREND_SERIES.map((s) => (
          <circle key={s.key} cx={x(hover)} cy={y(trendValue(months[hover], s.key, mode))} r={4.5} fill={s.color}
            stroke="#fff" strokeWidth={2} />
        ))}
        {months.map((m, i) => (
          <rect key={m.month} x={x(i) - step / 2} y={PAD.top} width={step} height={plotH} fill="transparent" tabIndex={0}
            aria-label={`${m.label} ${m.year}: ${TREND_SERIES.map((s) => `${s.label} ${full(trendValue(m, s.key, mode))}`).join(", ")}`}
            onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}
            onFocus={() => setHover(i)} onBlur={() => setHover(null)} />
        ))}
      </svg>
      {hover !== null && (
        <div role="status" className="pointer-events-none absolute top-0 z-10 w-48 rounded-md border border-line bg-white
          px-3 py-2 text-sm shadow-lg" style={{ left: Math.min(Math.max(x(hover) - 96, 0), width - 192) }}>
          <p className="font-semibold">{months[hover].label} {months[hover].year}</p>
          {TREND_SERIES.map((s) => (
            <p key={s.key} className="flex items-center gap-2">
              <Swatch color={s.color} line /><span className="flex-1 text-muted">{s.label}</span>
              <span className="font-semibold">{fmt(trendValue(months[hover], s.key, mode))}</span>
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

export interface BarRow {
  key: string;
  label: ReactNode;
  value: number;
  /** Text at the end of the bar; defaults to the value. */
  shown?: string;
  /** Extra line in the hover tooltip. */
  detail?: string;
  href?: string;
}

/**
 * Horizontal bars, one series in one colour, each labelled with its figure (so the bars read without colour).
 * Hovering or focusing a row shows its tooltip.
 */
export function HBars({ rows, color, empty = "Nothing yet" }: { rows: BarRow[]; color: string; empty?: string }) {
  const [hover, setHover] = useState<string | null>(null);
  const max = Math.max(0, ...rows.map((r) => r.value));
  if (!rows.length || max === 0) return <p className="py-2 text-sm text-muted">{empty}</p>;
  return (
    <ul className="space-y-0.5">
      {rows.map((r) => {
        const body = (
          <>
            <span className="w-28 shrink-0 truncate text-sm sm:w-36">{r.label}</span>
            <span className="relative flex h-6 flex-1 items-center">
              {r.value > 0 && (
                <span className="h-3.5 rounded-r" style={{ width: `${Math.max(1.5, (r.value / max) * 100)}%`, background: color,
                  opacity: hover === null || hover === r.key ? 1 : 0.55 }} />
              )}
              <span className="ml-2 whitespace-nowrap text-sm font-semibold">{r.shown ?? r.value}</span>
              {hover === r.key && r.detail && (
                <span role="status" className="pointer-events-none absolute bottom-full left-0 z-10 mb-1 whitespace-nowrap
                  rounded-md border border-line bg-white px-2.5 py-1.5 text-xs shadow-lg">{r.detail}</span>
              )}
            </span>
          </>
        );
        const cls = "flex items-center gap-3 rounded px-1 hover:bg-paper focus-visible:bg-paper";
        const events = { onMouseEnter: () => setHover(r.key), onMouseLeave: () => setHover(null),
          onFocus: () => setHover(r.key), onBlur: () => setHover(null) };
        return (
          <li key={r.key}>
            {r.href ? <Link to={r.href} className={cls} {...events}>{body}</Link>
              : <div className={cls} tabIndex={r.detail ? 0 : undefined} {...events}>{body}</div>}
          </li>
        );
      })}
    </ul>
  );
}

/** A single 0–100 % figure as a filled track, with the number written beside it. */
export function Meter({ value, color, label }: { value: number; color: string; label: string }) {
  return (
    <div>
      <div className="mb-1 flex justify-between text-sm"><span className="text-muted">{label}</span>
        <span className="font-semibold">{value}%</span></div>
      <div className="h-2.5 rounded-full bg-paper" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={value}
        aria-label={label}>
        <div className="h-full rounded-full" style={{ width: `${value}%`, background: color }} />
      </div>
    </div>
  );
}
