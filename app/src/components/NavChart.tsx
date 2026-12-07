"use client";

import { motion } from "motion/react";
import { useState } from "react";

import type { NavPoint } from "@/lib/events";
import { formatNav } from "@/lib/format";

const W = 640;
const H = 200;
const PAD = { l: 8, r: 8, t: 16, b: 24 };

/** NAV per share over time, with the high-water mark as a reference line. */
export function NavChart({ points, current, hwm }: { points: NavPoint[]; current: number | null; hwm: number }) {
  const series = current !== null ? [...points.map((p) => p.navPerShare), current] : points.map((p) => p.navPerShare);
  const [hover, setHover] = useState<number | null>(null);

  if (series.length < 2) {
    return (
      <p className="rounded-md border border-dashed border-line-strong px-4 py-8 text-center text-sm text-ink-2">
        The NAV history fills in as the vault takes deposits and trades.
      </p>
    );
  }

  // Keep at least a 2% window so a 0.1% move reads as small, not as a crash.
  const minSpan = Math.max(...series, hwm) * 0.02;
  const rawLo = Math.min(...series, hwm);
  const rawHi = Math.max(...series, hwm);
  const mid = (rawLo + rawHi) / 2;
  const span = Math.max(rawHi - rawLo, minSpan);
  const lo = Math.min(rawLo, mid - span / 2);
  const x = (i: number) => PAD.l + (i / (series.length - 1)) * (W - PAD.l - PAD.r);
  const y = (v: number) => PAD.t + (1 - (v - (lo - span * 0.1)) / (span * 1.2)) * (H - PAD.t - PAD.b);
  const d = series.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const area = `${d} L${x(series.length - 1).toFixed(1)},${H - PAD.b} L${x(0).toFixed(1)},${H - PAD.b} Z`;
  const first = series[0];
  const last = series[series.length - 1];
  const change = first ? (last - first) / first : 0;
  const shown = hover ?? series.length - 1;
  const tone = change >= 0 ? "var(--gain)" : "var(--loss)";

  return (
    <figure>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <p className="tabular text-sm text-ink-2">
          <span className="text-2xl font-semibold text-ink">{formatNav(series[shown])}</span> USDC per share
          {hover !== null && hover < points.length ? `, ${points[hover].source.toLowerCase()}` : ", now"}
        </p>
        <p className={`tabular text-sm font-medium ${change >= 0 ? "text-gain" : "text-loss"}`}>
          {change >= 0 ? "+" : ""}
          {(change * 100).toFixed(2)}% since the first deposit
        </p>
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-auto w-full touch-none"
        role="img"
        aria-label={`NAV per share from ${formatNav(first)} to ${formatNav(last)} USDC`}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const rel = ((e.clientX - r.left) / r.width) * W;
          const i = Math.round(((rel - PAD.l) / (W - PAD.l - PAD.r)) * (series.length - 1));
          setHover(Math.max(0, Math.min(series.length - 1, i)));
        }}
        onPointerLeave={() => setHover(null)}
      >
        <line x1={PAD.l} x2={W - PAD.r} y1={y(hwm)} y2={y(hwm)} stroke="var(--ink-3)" strokeDasharray="3 4" strokeWidth="1" />
        <text x={W - PAD.r} y={y(hwm) - 6} textAnchor="end" fontSize="11" fill="var(--ink-2)">
          High-water mark {formatNav(hwm)}
        </text>
        <motion.path d={area} fill={tone} initial={{ opacity: 0 }} animate={{ opacity: 0.08 }} transition={{ duration: 0.6, delay: 0.5 }} />
        <motion.path
          d={d}
          fill="none"
          stroke={tone}
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
          initial={{ pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
        />
        <circle cx={x(shown)} cy={y(series[shown])} r="4" fill="var(--surface)" stroke={tone} strokeWidth="2" />
        <line x1={PAD.l} x2={W - PAD.r} y1={H - PAD.b} y2={H - PAD.b} stroke="var(--line)" />
      </svg>
      <figcaption className="mt-2 text-xs text-ink-2">
        From the vault&rsquo;s own deposit, withdrawal and trade events on Solana. Trade points use Phoenix equity right
        after the fill.
      </figcaption>
    </figure>
  );
}
