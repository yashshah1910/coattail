/**
 * Anchor events emitted by the program with `emit!`. Each appears in the transaction logs as
 * "Program data: <base64>" while the Coattail program is executing; the payload is the 8-byte
 * event discriminator sha256("event:<Name>")[..8] followed by the borsh-encoded fields.
 */
import { Connection, PublicKey } from "@solana/web3.js";
import { Buffer } from "buffer";

import { PROGRAM_ID } from "@/config";
import { Reader, bytesEqual } from "./bytes";

export const EVENT_DISCRIMINATORS = {
  Deposited: [111, 141, 26, 45, 161, 35, 100, 57],
  Withdrawn: [20, 89, 223, 198, 194, 124, 219, 13],
  Traded: [225, 202, 73, 175, 147, 43, 160, 150],
  ProfitSharePaid: [106, 203, 82, 172, 56, 117, 244, 113],
  ExitRequested: [92, 125, 6, 23, 233, 196, 149, 70],
  ExitCancelled: [88, 212, 4, 149, 172, 64, 137, 232],
  VaultClosed: [238, 129, 38, 228, 227, 118, 249, 215],
  StopSet: [17, 203, 150, 9, 44, 241, 158, 63],
  StopTriggered: [60, 210, 41, 185, 225, 181, 204, 130],
} as const;

export type EventName = keyof typeof EVENT_DISCRIMINATORS;

export type DepositedEvent = {
  name: "Deposited";
  vault: PublicKey;
  owner: PublicKey;
  isCaller: boolean;
  amount: bigint;
  shares: bigint;
  navBefore: bigint;
  totalSharesAfter: bigint;
};

export type WithdrawnEvent = {
  name: "Withdrawn";
  vault: PublicKey;
  owner: PublicKey;
  isCaller: boolean;
  shares: bigint;
  amount: bigint;
  navBefore: bigint;
  totalSharesAfter: bigint;
};

export type TradedEvent = {
  name: "Traded";
  vault: PublicKey;
  side: number;
  requestedBaseLots: bigint;
  filledBaseLots: bigint;
  filledQuoteLots: bigint;
  limitPriceTicks: bigint;
  markPriceTicks: bigint;
  positionBaseLots: bigint;
  equity: bigint;
};

export type ProfitSharePaidEvent = {
  name: "ProfitSharePaid";
  vault: PublicKey;
  feeShares: bigint;
  highWaterMark: bigint;
};

export type ExitRequestedEvent = { name: "ExitRequested"; vault: PublicKey; unlockTs: bigint };
export type ExitCancelledEvent = { name: "ExitCancelled"; vault: PublicKey };
export type VaultClosedEvent = { name: "VaultClosed"; vault: PublicKey };
/** The caller set the stop (trigger 0 = removed). `below`: protects a long. */
export type StopSetEvent = { name: "StopSet"; vault: PublicKey; triggerPriceTicks: bigint; below: boolean };
/** Someone fired a reached stop: one reduce-only order closed the position. */
export type StopTriggeredEvent = {
  name: "StopTriggered";
  vault: PublicKey;
  triggerPriceTicks: bigint;
  markPriceTicks: bigint;
  filledBaseLots: bigint;
  positionBaseLots: bigint;
  equity: bigint;
  keeper: PublicKey;
};

export type CoattailEvent =
  | DepositedEvent
  | WithdrawnEvent
  | TradedEvent
  | ProfitSharePaidEvent
  | ExitRequestedEvent
  | ExitCancelledEvent
  | VaultClosedEvent
  | StopSetEvent
  | StopTriggeredEvent;

export type EventRecord = {
  event: CoattailEvent;
  signature: string;
  slot: number;
  blockTime: number | null;
};

export function decodeEvent(data: Uint8Array): CoattailEvent | null {
  if (data.length < 8) return null;
  const head = data.subarray(0, 8);
  const name = (Object.keys(EVENT_DISCRIMINATORS) as EventName[]).find((n) =>
    bytesEqual(head, Uint8Array.from(EVENT_DISCRIMINATORS[n])),
  );
  if (!name) return null;
  const r = new Reader(data).skip(8);
  try {
    switch (name) {
      case "Deposited":
        return {
          name,
          vault: r.pubkey(),
          owner: r.pubkey(),
          isCaller: r.bool(),
          amount: r.u64(),
          shares: r.u64(),
          navBefore: r.u64(),
          totalSharesAfter: r.u64(),
        };
      case "Withdrawn":
        return {
          name,
          vault: r.pubkey(),
          owner: r.pubkey(),
          isCaller: r.bool(),
          shares: r.u64(),
          amount: r.u64(),
          navBefore: r.u64(),
          totalSharesAfter: r.u64(),
        };
      case "Traded":
        return {
          name,
          vault: r.pubkey(),
          side: r.u8(),
          requestedBaseLots: r.u64(),
          filledBaseLots: r.u64(),
          filledQuoteLots: r.u64(),
          limitPriceTicks: r.u64(),
          markPriceTicks: r.u64(),
          positionBaseLots: r.i64(),
          equity: r.i64(),
        };
      case "ProfitSharePaid":
        return { name, vault: r.pubkey(), feeShares: r.u64(), highWaterMark: r.u128() };
      case "ExitRequested":
        return { name, vault: r.pubkey(), unlockTs: r.i64() };
      case "ExitCancelled":
        return { name, vault: r.pubkey() };
      case "VaultClosed":
        return { name, vault: r.pubkey() };
      case "StopSet":
        return { name, vault: r.pubkey(), triggerPriceTicks: r.u64(), below: r.bool() };
      case "StopTriggered":
        return {
          name,
          vault: r.pubkey(),
          triggerPriceTicks: r.u64(),
          markPriceTicks: r.u64(),
          filledBaseLots: r.u64(),
          positionBaseLots: r.i64(),
          equity: r.i64(),
          keeper: r.pubkey(),
        };
    }
  } catch {
    return null;
  }
}

const INVOKE = /^Program (\w+) invoke \[\d+\]$/;
const EXIT = /^Program (\w+) (success|failed)/;
const DATA = "Program data: ";

/**
 * Pull Coattail events out of a transaction's logs. Tracks the invocation stack so only
 * "Program data:" lines written while Coattail itself is executing are considered (Phoenix and
 * Ember CPIs can log their own data).
 */
export function parseEventsFromLogs(logs: string[], programId = PROGRAM_ID): CoattailEvent[] {
  const id = programId.toBase58();
  const stack: string[] = [];
  const out: CoattailEvent[] = [];
  for (const line of logs) {
    const inv = INVOKE.exec(line);
    if (inv) {
      stack.push(inv[1]);
      continue;
    }
    if (EXIT.test(line)) {
      stack.pop();
      continue;
    }
    if (line.startsWith(DATA) && stack[stack.length - 1] === id) {
      for (const part of line.slice(DATA.length).trim().split(" ")) {
        const ev = decodeEvent(Buffer.from(part, "base64"));
        if (ev) out.push(ev);
      }
    }
  }
  return out;
}

/**
 * Recent events for one vault, oldest first. Reads up to `limit` successful transactions that
 * touched the vault account.
 */
export async function fetchVaultEvents(
  connection: Connection,
  vault: PublicKey,
  limit = 200,
): Promise<EventRecord[]> {
  const sigs = (await connection.getSignaturesForAddress(vault, { limit })).filter((s) => s.err === null);
  const records: (EventRecord & { order: number })[] = [];
  const CHUNK = 25;
  let emitted = 0;
  for (let i = 0; i < sigs.length; i += CHUNK) {
    const chunk = sigs.slice(i, i + CHUNK);
    const txs = await connection.getTransactions(
      chunk.map((s) => s.signature),
      { maxSupportedTransactionVersion: 0, commitment: "confirmed" },
    );
    txs.forEach((tx, j) => {
      const logs = tx?.meta?.logMessages;
      if (!tx || !logs) return;
      for (const event of parseEventsFromLogs(logs)) {
        if (!event.vault.equals(vault)) continue;
        // order: older signatures (later in the newest-first list) first; emission order within a tx.
        records.push({
          event,
          signature: chunk[j].signature,
          slot: tx.slot,
          blockTime: tx.blockTime ?? null,
          order: (sigs.length - (i + j)) * 1_000 + emitted++,
        });
      }
    });
  }
  // Oldest first by slot; within a slot by signature age, then emission order.
  return records
    .sort((a, b) => a.slot - b.slot || a.order - b.order)
    .map((r): EventRecord => ({ event: r.event, signature: r.signature, slot: r.slot, blockTime: r.blockTime }));
}

export type NavPoint = { time: number | null; slot: number; nav: number; navPerShare: number; source: EventName };

/**
 * NAV-per-share history from events.
 * - Deposited/Withdrawn carry the vault NAV before the flow and the share count after it, so the
 *   share count the NAV was priced against is `after - shares` (deposit) or `after + shares` (withdraw).
 * - Traded carries Phoenix equity after the trade; it is divided by the last known share count.
 */
export function navHistory(records: EventRecord[]): NavPoint[] {
  const points: NavPoint[] = [];
  let lastTotal: bigint | null = null;
  for (const r of records) {
    const e = r.event;
    if (e.name === "Deposited" || e.name === "Withdrawn") {
      const before = e.name === "Deposited" ? e.totalSharesAfter - e.shares : e.totalSharesAfter + e.shares;
      if (before > 0n) {
        points.push({
          time: r.blockTime,
          slot: r.slot,
          nav: Number(e.navBefore) / 1e6,
          navPerShare: Number(e.navBefore) / Number(before),
          source: e.name,
        });
      } else if (e.name === "Deposited" && points.length === 0) {
        // The first deposit opens the vault at exactly 1 USDC per share: the start of the record.
        points.push({ time: r.blockTime, slot: r.slot, nav: Number(e.amount) / 1e6, navPerShare: 1, source: e.name });
      }
      lastTotal = e.totalSharesAfter;
    } else if (e.name === "ProfitSharePaid") {
      if (lastTotal !== null) lastTotal += e.feeShares;
    } else if (e.name === "Traded" && lastTotal && lastTotal > 0n) {
      points.push({
        time: r.blockTime,
        slot: r.slot,
        nav: Number(e.equity) / 1e6,
        navPerShare: Number(e.equity) / Number(lastTotal),
        source: e.name,
      });
    }
  }
  return points;
}
