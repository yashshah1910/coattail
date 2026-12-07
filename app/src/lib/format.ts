import { PublicKey } from "@solana/web3.js";

import { nowSeconds } from "./clock";

export function shortAddress(k: PublicKey | string, n = 4): string {
  const s = typeof k === "string" ? k : k.toBase58();
  return s.length <= n * 2 + 1 ? s : `${s.slice(0, n)}…${s.slice(-n)}`;
}

const usdFmt = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
const usdCompact = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  notation: "compact",
  maximumFractionDigits: 1,
});

/** micro-USDC (6 decimals) to "$1,234.56". */
export function formatUsdc(micro: bigint, compact = false): string {
  const v = Number(micro) / 1e6;
  return compact && Math.abs(v) >= 10_000 ? usdCompact.format(v) : usdFmt.format(v);
}

export function formatUsd(v: number, digits = 2): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(v);
}

export function formatNumber(v: number, digits = 2): string {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: digits }).format(v);
}

/** Shares have 6 decimals, like USDC. */
export function formatShares(raw: bigint): string {
  return formatNumber(Number(raw) / 1e6, 4);
}

export function bpsToPercent(bps: number): string {
  const p = bps / 100;
  return `${Number.isInteger(p) ? p : p.toFixed(2).replace(/0+$/, "")}%`;
}

export function bpsToMultiple(bps: number): string {
  const x = bps / 10_000;
  return `${Number.isInteger(x) ? x : x.toFixed(2).replace(/0+$/, "")}x`;
}

export function percent(fraction: number, digits = 1): string {
  return `${(fraction * 100).toFixed(digits)}%`;
}

/** Human duration, e.g. "24 hours", "1 hour 30 minutes", "45 seconds". */
export function formatDuration(totalSecs: number): string {
  const s = Math.max(0, Math.round(totalSecs));
  const d = Math.floor(s / 86_400);
  const h = Math.floor((s % 86_400) / 3_600);
  const m = Math.floor((s % 3_600) / 60);
  const sec = s % 60;
  const parts: string[] = [];
  const add = (n: number, unit: string) => n && parts.push(`${n} ${unit}${n === 1 ? "" : "s"}`);
  if (d && h === 0 && m === 0 && sec === 0 && d < 7) {
    // "48 hours" reads better than "2 days" for exit notice periods.
    return `${d * 24} hours`;
  }
  add(d, "day");
  add(h, "hour");
  add(m, "minute");
  if (!d && !h) add(sec, "second");
  return parts.slice(0, 2).join(" ") || "0 seconds";
}

/** Countdown "03:12:09" or "2d 03:12:09". */
export function formatCountdown(secs: number): string {
  const s = Math.max(0, Math.floor(secs));
  const d = Math.floor(s / 86_400);
  const hh = String(Math.floor((s % 86_400) / 3_600)).padStart(2, "0");
  const mm = String(Math.floor((s % 3_600) / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return `${d ? `${d}d ` : ""}${hh}:${mm}:${ss}`;
}

/** Parse a decimal string into integer base units with `decimals` places. Returns null if invalid. */
export function parseUnits(input: string, decimals: number): bigint | null {
  const t = input.trim().replace(/,/g, "");
  if (!/^\d*(\.\d*)?$/.test(t) || t === "" || t === ".") return null;
  const [whole, frac = ""] = t.split(".");
  if (frac.length > decimals) return null;
  return BigInt(whole || "0") * 10n ** BigInt(decimals) + BigInt((frac + "0".repeat(decimals)).slice(0, decimals) || "0");
}

export function formatUnits(raw: bigint, decimals: number, maxFrac = decimals): string {
  const neg = raw < 0n;
  const v = neg ? -raw : raw;
  const base = 10n ** BigInt(decimals);
  const whole = v / base;
  let frac = (v % base).toString().padStart(decimals, "0").slice(0, maxFrac).replace(/0+$/, "");
  if (frac) frac = "." + frac;
  return `${neg ? "-" : ""}${whole.toString()}${frac}`;
}

export function timeAgo(unix: number | null): string {
  if (!unix) return "";
  const s = nowSeconds() - unix;
  if (s < 60) return "just now";
  if (s < 3_600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3_600)} h ago`;
  return new Date(unix * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

/** NAV per share and high-water mark: always four decimals so values line up. */
export function formatNav(v: number): string {
  return v.toFixed(4);
}
