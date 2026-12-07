/**
 * Read-only demo mode. The app runs against recorded answers from a seeded Solana mainnet fork
 * (src/snapshot/rpc.json), served by /api/rpc, so it can be hosted without a validator. Nothing can
 * be signed or sent; the demo wallets only look at the app as a seeded caller or follower.
 */
import { VersionedTransaction } from "@solana/web3.js";
import { Buffer } from "buffer";

import meta from "@/snapshot/meta.json";

export const SNAPSHOT = process.env.NEXT_PUBLIC_SNAPSHOT === "1";
export const SNAPSHOT_META = meta as { caller: string; follower: string; recordedAt: string; slot: number };

export const READ_ONLY_MESSAGE =
  "This hosted demo runs transactions only from its demo wallets, in a sandbox copied from a Solana mainnet fork. Open the app with ?as=follower or ?as=caller to try deposits, trades and withdrawals; profiles, comments and Blink deposits are read-only here.";

/** Methods whose answer changes every slot: one recorded answer stands in for all of them. */
const LATEST = new Set([
  "getSlot",
  "getBlockHeight",
  "getLatestBlockhash",
  "getEpochInfo",
  "getHealth",
  "getVersion",
  "getRecentPrioritizationFees",
  "getGenesisHash",
]);

function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v as Record<string, unknown>)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v);
}

/**
 * The lookup key for one JSON-RPC call. Simulations are keyed by what they run (programs, accounts,
 * data), not by the blockhash or fee payer signature, which differ on every call.
 */
export function rpcKey(method: string, params: unknown): string {
  if (LATEST.has(method)) return method;
  if (method === "simulateTransaction" && Array.isArray(params) && typeof params[0] === "string") {
    try {
      const tx = VersionedTransaction.deserialize(Buffer.from(params[0], "base64"));
      const keys = tx.message.staticAccountKeys.map((k) => k.toBase58());
      const ixs = tx.message.compiledInstructions.map((ix) => ({
        p: keys[ix.programIdIndex],
        a: ix.accountKeyIndexes.map((i) => keys[i]),
        d: Buffer.from(ix.data).toString("base64"),
      }));
      return `simulateTransaction:${stable(ixs)}`;
    } catch {
      return `simulateTransaction:unparsed`;
    }
  }
  return `${method}:${stable(params ?? [])}`;
}

/** Answer for a call the recording never saw: empty, so pages show their empty states. */
export function fallbackResult(method: string, params: unknown, latest: Record<string, unknown>): unknown {
  if (method in latest) return latest[method];
  const ctx = { context: { slot: SNAPSHOT_META.slot || 0 }, value: null as unknown };
  switch (method) {
    case "getAccountInfo":
    case "getTokenAccountBalance":
      return ctx;
    case "getMultipleAccounts":
      return { ...ctx, value: Array.isArray(params) && Array.isArray(params[0]) ? params[0].map(() => null) : [] };
    case "getBalance":
      return { ...ctx, value: 0 };
    case "getProgramAccounts":
    case "getSignaturesForAddress":
    case "getTokenAccountsByOwner":
      return method === "getTokenAccountsByOwner" ? { ...ctx, value: [] } : [];
    case "getTransaction":
      return null;
    case "getMinimumBalanceForRentExemption":
      return 2_039_280;
    default:
      return undefined;
  }
}
