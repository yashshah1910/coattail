#!/usr/bin/env node
// Late-copy cost on Phoenix perps, measured from real mainnet fills.
//
// One command (Node 18+, no dependencies, no API key):
//   node research/late-copy/measure.mjs                 # SOL,BTC,ETH, last 14 days
//   node research/late-copy/measure.mjs --days 30 --symbols SOL
//   node research/late-copy/measure.mjs --end 2026-12-08T04:12:00Z   # pin the window (default end = now)
//   node research/late-copy/measure.mjs --end 2026-12-08T04:12:00Z --use-cache   # reuse fills cached in the OS temp dir
// Runtime: ~5 min for 3 markets x 14 days (~210k fills, ~210 requests).
//
// What it does:
//   1. Pages through GET https://perp-api.phoenix.trade/v1/trades/{SYM}/fills
//      (public, unaggregated fills, newest first; 1000/page, ~0.4 s between pages).
//      Each record is one maker/taker match; baseQty > 0 means the TAKER bought
//      (checked: positive-base fills print above negative-base fills, and multi-level
//      positive sweeps walk up the book).
//   2. Groups fills by transactionSignature into taker orders. A "call" is a taker
//      order from a user order instruction (PlaceMarketOrder[Delegated], PlaceLimitOrder*)
//      whose fills all have the same sign and whose notional is >= $1k (also >= $10k).
//   3. For each call (time t, direction d, caller's VWAP p0) and delay X in
//      {10s, 30s, 60s, 5min} it estimates what a copier would pay at t+X two ways:
//        A "last trade":   price of the last fill from ANY other tx in (t, t+X].
//                          Calls with no other trade in that window are skipped.
//        B "next same-side taker": VWAP of the first other taker order in the same
//                          direction with time in [t+X, t+X+max(10s, X/2)].
//      move_bps = d * (p_late - p0) / p0 * 1e4   (positive = copier pays more).
//      $ per $1,000 copied = move_bps / 10.
//   4. Writes results.json next to this file.
//
// Fees, funding and the copier's own price impact are NOT included.

import { writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const API = "https://perp-api.phoenix.trade";
const HERE = dirname(fileURLToPath(import.meta.url));

const args = process.argv.slice(2);
const arg = (k, d) => {
  const i = args.indexOf(k);
  return i >= 0 && args[i + 1] ? args[i + 1] : d;
};
const DAYS = Number(arg("--days", "14"));
const SYMBOLS = arg("--symbols", "SOL,BTC,ETH").split(",").map((s) => s.trim().toUpperCase());
const USE_CACHE = args.includes("--use-cache");
const DELAYS_S = [10, 30, 60, 300];
const THRESHOLDS = [1_000, 10_000];
const TAKER_TYPES = new Set([
  "PlaceMarketOrder",
  "PlaceMarketOrderDelegated",
  "PlaceLimitOrder",
  "PlaceLimitOrderWithConditionals",
]);

const END_MS = Math.floor((args.includes("--end") ? Date.parse(arg("--end")) : Date.now()) / 60_000) * 60_000;
const START_MS = END_MS - DAYS * 86_400_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJson(url) {
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const res = await fetch(url, { headers: { accept: "application/json" } });
      if (res.ok) return await res.json();
      if (res.status !== 429 && res.status < 500) throw new Error(`HTTP ${res.status} ${await res.text()}`);
    } catch (e) {
      if (attempt === 5 || /HTTP 4/.test(String(e))) throw e;
    }
    await sleep(1000 * 2 ** attempt);
  }
  throw new Error(`failed: ${url}`);
}

async function fetchFills(sym) {
  const cacheFile = join(tmpdir(), `phoenix-fills-${sym}-${START_MS}-${END_MS}.json`);
  if (USE_CACHE && existsSync(cacheFile)) return JSON.parse(readFileSync(cacheFile, "utf8"));
  const out = [];
  let cursor = null;
  let page = 0;
  for (;;) {
    const q = cursor
      ? `cursor=${encodeURIComponent(cursor)}&limit=1000`
      : `limit=1000&startTime=${START_MS}&endTime=${END_MS}`;
    const body = await getJson(`${API}/v1/trades/${sym}/fills?${q}`);
    out.push(...body.data);
    page++;
    const oldest = body.data.length ? body.data[body.data.length - 1].timestamp : "-";
    process.stderr.write(`\r${sym}: page ${page}, ${out.length} fills, back to ${oldest}   `);
    if (!body.hasMore || !body.nextCursor || !body.data.length) break;
    // stop if the cursor walked past the window start
    if (Date.parse(body.data[body.data.length - 1].timestamp) < START_MS) break;
    cursor = body.nextCursor;
    await sleep(400);
  }
  process.stderr.write("\n");
  writeFileSync(cacheFile, JSON.stringify(out));
  return out;
}

function quantile(sorted, q) {
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}
const r2 = (x) => (x == null ? null : Math.round(x * 100) / 100);

function summarize(moves, totalCalls) {
  const s = [...moves].sort((a, b) => a - b);
  const n = s.length;
  if (!n) return { n: 0, coverage: 0 };
  const mean = s.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(s.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, n - 1));
  const med = quantile(s, 0.5);
  const abs = s.map(Math.abs).sort((a, b) => a - b);
  return {
    n,
    coverage: r2(n / totalCalls),
    // |move|: how far the copier's price lands from the caller's, either way
    median_abs_bps: r2(quantile(abs, 0.5)),
    p90_abs_bps: r2(quantile(abs, 0.9)),
    p10_bps: r2(quantile(s, 0.1)),
    mean_bps: r2(mean),
    mean_bps_95ci: [r2(mean - (1.96 * sd) / Math.sqrt(n)), r2(mean + (1.96 * sd) / Math.sqrt(n))],
    median_bps: r2(med),
    p75_bps: r2(quantile(s, 0.75)),
    p90_bps: r2(quantile(s, 0.9)),
    usd_per_1000_mean: r2(mean / 10),
    usd_per_1000_median: r2(med / 10),
    usd_per_1000_p90: r2(quantile(s, 0.9) / 10),
    share_worse: r2(s.filter((x) => x > 0).length / n),
    share_better: r2(s.filter((x) => x < 0).length / n),
    share_same: r2(s.filter((x) => x === 0).length / n),
  };
}

function analyze(sym, raw) {
  // chronological order; API is newest-first, so reverse keeps intra-second order
  const fills = raw
    .filter((f) => {
      const t = Date.parse(f.timestamp);
      return t >= START_MS && t < END_MS;
    })
    .reverse()
    .map((f, i) => ({
      i,
      t: Date.parse(f.timestamp),
      base: Number(f.baseQty),
      quote: Number(f.quoteQty),
      price: Number(f.price),
      sig: f.transactionSignature,
      type: f.instructionType,
    }));

  // group into transactions (taker orders)
  const txMap = new Map();
  for (const f of fills) {
    let tx = txMap.get(f.sig);
    if (!tx) txMap.set(f.sig, (tx = { sig: f.sig, t: f.t, i: f.i, fills: [], types: new Set() }));
    tx.fills.push(f);
    tx.types.add(f.type);
  }
  const txs = [];
  for (const tx of txMap.values()) {
    const pos = tx.fills.every((f) => f.base > 0);
    const neg = tx.fills.every((f) => f.base < 0);
    if (!pos && !neg) continue;
    const absBase = tx.fills.reduce((a, f) => a + Math.abs(f.base), 0);
    const notional = tx.fills.reduce((a, f) => a + Math.abs(f.quote), 0);
    if (!(absBase > 0)) continue;
    txs.push({
      sig: tx.sig,
      t: tx.t,
      i: tx.i,
      dir: pos ? 1 : -1,
      notional,
      vwap: notional / absBase,
      taker: [...tx.types].every((ty) => TAKER_TYPES.has(ty)),
    });
  }
  txs.sort((a, b) => a.t - b.t || a.i - b.i);
  const takers = txs.filter((x) => x.taker);
  const sideTakers = { 1: takers.filter((x) => x.dir === 1), [-1]: takers.filter((x) => x.dir === -1) };

  const lowerBound = (arr, key, v) => {
    let lo = 0, hi = arr.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (arr[m][key] < v) lo = m + 1; else hi = m;
    }
    return lo;
  };

  // estimator A: last fill from another tx in (t, t+X]
  const lastTrade = (call, X) => {
    let j = lowerBound(fills, "t", call.t + X * 1000 + 1) - 1;
    for (; j >= 0 && fills[j].t > call.t; j--) if (fills[j].sig !== call.sig) return fills[j].price;
    return null;
  };
  // estimator B: first same-side taker order in [t+X, t+X+tol]
  const nextSameSide = (call, X) => {
    const arr = sideTakers[call.dir];
    const tol = Math.max(10, X / 2) * 1000;
    for (let j = lowerBound(arr, "t", call.t + X * 1000); j < arr.length && arr[j].t <= call.t + X * 1000 + tol; j++)
      if (arr[j].sig !== call.sig) return arr[j].vwap;
    return null;
  };

  const groups = {
    ...Object.fromEntries(THRESHOLDS.map((th) => [`>=$${th / 1000}k`, takers.filter((x) => x.notional >= th)])),
    "baseline <$1k": takers.filter((x) => x.notional < 1000),
  };
  const res = {};
  const rawMoves = {};
  for (const [g, calls] of Object.entries(groups)) {
    res[g] = { calls: calls.length, buys: calls.filter((c) => c.dir === 1).length, median_notional_usd: r2(quantile(calls.map((c) => c.notional).sort((a, b) => a - b), 0.5)), last_trade: {}, next_same_side_taker: {} };
    rawMoves[g] = { last_trade: {}, next_same_side_taker: {} };
    for (const X of DELAYS_S) {
      for (const [name, fn] of [["last_trade", lastTrade], ["next_same_side_taker", nextSameSide]]) {
        const moves = [];
        for (const c of calls) {
          const p = fn(c, X);
          if (p != null) moves.push((c.dir * (p - c.vwap) / c.vwap) * 1e4);
        }
        res[g][name][`${X}s`] = summarize(moves, calls.length);
        rawMoves[g][name][`${X}s`] = moves;
      }
    }
  }
  return {
    summary: {
      fills: fills.length,
      transactions: txs.length,
      taker_orders: takers.length,
      first_fill_utc: fills.length ? new Date(fills[0].t).toISOString() : null,
      last_fill_utc: fills.length ? new Date(fills[fills.length - 1].t).toISOString() : null,
      groups: res,
    },
    rawMoves,
  };
}

const out = {
  generated_utc: new Date().toISOString(),
  window_utc: { start: new Date(START_MS).toISOString(), end: new Date(END_MS).toISOString(), days: DAYS },
  sources: SYMBOLS.map((s) => `${API}/v1/trades/${s}/fills?limit=1000&startTime=${START_MS}&endTime=${END_MS} (paged via nextCursor)`),
  method: {
    call_definition: "taker order (fills grouped by transactionSignature) from PlaceMarketOrder/PlaceMarketOrderDelegated/PlaceLimitOrder/PlaceLimitOrderWithConditionals, all fills same direction; caller price = order VWAP",
    delays_seconds: DELAYS_S,
    move_bps: "direction * (late_price - caller_vwap) / caller_vwap * 1e4; positive = copier pays more",
    last_trade: "late_price = last fill from any other transaction with timestamp in (t, t+X]; skipped if none",
    next_same_side_taker: "late_price = VWAP of first other same-direction taker order with timestamp in [t+X, t+X+max(10s,X/2)]; skipped if none",
    timestamp_resolution: "1 second (API)",
    excluded: "fees, funding, copier's own price impact",
  },
  markets: {},
};
const pooled = {};
for (const sym of SYMBOLS) {
  const raw = await fetchFills(sym);
  const { summary, rawMoves } = analyze(sym, raw);
  out.markets[sym] = summary;
  for (const [g, ests] of Object.entries(rawMoves)) {
    pooled[g] ??= { calls: 0, last_trade: {}, next_same_side_taker: {} };
    pooled[g].calls += summary.groups[g].calls;
    for (const [e, byX] of Object.entries(ests))
      for (const [x, m] of Object.entries(byX)) (pooled[g][e][x] ??= []).push(...m);
  }
  await sleep(500);
}
out.pooled_all_markets = Object.fromEntries(
  Object.entries(pooled).map(([g, v]) => [
    g,
    {
      calls: v.calls,
      last_trade: Object.fromEntries(Object.entries(v.last_trade).map(([x, m]) => [x, summarize(m, v.calls)])),
      next_same_side_taker: Object.fromEntries(Object.entries(v.next_same_side_taker).map(([x, m]) => [x, summarize(m, v.calls)])),
    },
  ]),
);
writeFileSync(join(HERE, "results.json"), JSON.stringify(out, null, 2) + "\n");

// console table
for (const sym of [...SYMBOLS, "ALL"]) {
  const groups = sym === "ALL" ? out.pooled_all_markets : out.markets[sym].groups;
  for (const g of Object.keys(groups)) {
    for (const e of ["last_trade", "next_same_side_taker"]) {
      const row = DELAYS_S.map((X) => {
        const s = groups[g][e][`${X}s`];
        return `${X}s: n=${s.n} med=${s.median_bps} mean=${s.mean_bps} p75=${s.p75_bps} p90=${s.p90_bps} worse=${s.share_worse} |med|=${s.median_abs_bps}`;
      }).join(" | ");
      console.log(`${sym} ${g} [${groups[g].calls} calls] ${e}\n   ${row}`);
    }
  }
}
console.log(`\nwrote ${join(HERE, "results.json")}`);
