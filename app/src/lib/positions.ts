/**
 * A holder's money in a vault, from the program's own Deposited and Withdrawn events: what they put in,
 * what they took out, and what their shares are worth now. Profit and loss is
 * value now + withdrawn - deposited, so it includes gains already taken out.
 */
import type { PublicKey } from "@solana/web3.js";

import type { EventRecord } from "./events";

export type HolderFlows = {
  /** USDC (micro) deposited, caller stake included. */
  deposited: bigint;
  /** USDC (micro) paid out on withdrawals. */
  withdrawn: bigint;
  /** First deposit's block time, if known. */
  since: number | null;
};

export function holderFlows(events: EventRecord[], owner: PublicKey): HolderFlows {
  let deposited = 0n;
  let withdrawn = 0n;
  let since: number | null = null;
  for (const r of events) {
    const e = r.event;
    if (e.name === "Deposited" && e.owner.equals(owner)) {
      deposited += e.amount;
      if (since === null) since = r.blockTime;
    } else if (e.name === "Withdrawn" && e.owner.equals(owner)) {
      withdrawn += e.amount;
    }
  }
  return { deposited, withdrawn, since };
}

export type HolderPnl = {
  /** Current value of the holder's shares, in USD. */
  value: number;
  /** USD deposited in total. */
  deposited: number;
  /** Net USD still in: deposited minus withdrawn. */
  netIn: number;
  /** value + withdrawn - deposited, in USD. */
  pnl: number;
  /** pnl as a fraction of deposits, or null with no deposits on record. */
  pnlFraction: number | null;
};

export function holderPnl(flows: HolderFlows, shares: bigint, navPerShare: number): HolderPnl {
  const value = (Number(shares) / 1e6) * navPerShare;
  const deposited = Number(flows.deposited) / 1e6;
  const withdrawn = Number(flows.withdrawn) / 1e6;
  const pnl = value + withdrawn - deposited;
  return { value, deposited, netIn: deposited - withdrawn, pnl, pnlFraction: deposited > 0 ? pnl / deposited : null };
}

/** Distinct followers (not the caller) who still hold shares, from net share flows in events. */
export function followerCount(events: EventRecord[], caller: PublicKey): number {
  const net = new Map<string, bigint>();
  for (const r of events) {
    const e = r.event;
    if ((e.name === "Deposited" || e.name === "Withdrawn") && !e.isCaller && !e.owner.equals(caller)) {
      const k = e.owner.toBase58();
      net.set(k, (net.get(k) ?? 0n) + (e.name === "Deposited" ? e.shares : -e.shares));
    }
  }
  let n = 0;
  for (const v of net.values()) if (v > 0n) n++;
  return n;
}

/** Follower shares a wallet should hold according to the event log (deposits minus withdrawals). */
export function followerSharesFromEvents(events: EventRecord[], owner: PublicKey): bigint {
  let n = 0n;
  for (const r of events) {
    const e = r.event;
    if ((e.name === "Deposited" || e.name === "Withdrawn") && !e.isCaller && e.owner.equals(owner)) {
      n += e.name === "Deposited" ? e.shares : -e.shares;
    }
  }
  return n;
}
