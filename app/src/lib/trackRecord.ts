/**
 * A vault's track record from its own on-chain history: how far it has fallen from a high, how
 * often the caller traded, and how long it has run. Inputs are the NAV-per-share series (oldest
 * first, current value last) and the event log.
 */
import type { EventRecord } from "./events";

/** Largest fall from a running high, as a fraction (0.12 = 12% below the high). */
export function maxDrawdown(series: number[]): number {
  let peak = -Infinity;
  let worst = 0;
  for (const v of series) {
    if (!(v > 0)) continue;
    peak = Math.max(peak, v);
    worst = Math.max(worst, 1 - v / peak);
  }
  return worst;
}

export type TrackRecord = {
  trades: number;
  /** First event's block time (unix seconds), if known. */
  since: number | null;
  maxDrawdown: number;
  /** Times the caller was paid a profit share, i.e. the vault made a new high that was crystallized. */
  profitSharePaid: number;
  /** Fraction of filled trades that reduced the position (taking profit or cutting risk). */
  reducingShare: number | null;
};

export function trackRecord(events: EventRecord[], series: number[]): TrackRecord {
  let trades = 0;
  let reducing = 0;
  let paid = 0;
  let since: number | null = null;
  let prevPos = 0n;
  for (const r of events) {
    if (since === null && r.blockTime) since = r.blockTime;
    const e = r.event;
    if (e.name === "Traded" && e.filledBaseLots > 0n) {
      trades++;
      const abs = (x: bigint) => (x < 0n ? -x : x);
      if (abs(e.positionBaseLots) < abs(prevPos)) reducing++;
      prevPos = e.positionBaseLots;
    } else if (e.name === "ProfitSharePaid" && e.feeShares > 0n) {
      paid++;
    }
  }
  return { trades, since, maxDrawdown: maxDrawdown(series), profitSharePaid: paid, reducingShare: trades ? reducing / trades : null };
}
