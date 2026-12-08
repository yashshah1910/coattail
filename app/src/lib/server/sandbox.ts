/**
 * The hosted demo's sandbox: real transactions against a copy of the seeded fork's state.
 *
 * src/snapshot/sandbox.bin.gz holds a LiteSVM state built by scripts/build-sandbox.ts: the Coattail
 * program, Phoenix's mainnet programs, and every account the demo vaults' deposits, trades and
 * withdrawals touch, with the fork's clock and restart slot. The browser keeps the transactions it
 * has sent (its "session") and includes them with each RPC call; the server replays them on a fresh
 * copy of that state and answers from the result. Nothing is shared between visitors and nothing
 * persists on the server, so every visitor starts from the same recorded vaults.
 *
 * Signatures are not checked (the demo wallets hold no keys); everything else is the real runtime.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";

import { address, getTransactionDecoder, lamports } from "@solana/kit";
import { PublicKey, Transaction, VersionedTransaction } from "@solana/web3.js";
import bs58 from "bs58";
import { Clock, FailedTransactionMetadata, LiteSVM, type TransactionMetadata } from "litesvm";

import { PROGRAM_ID, SANDBOX_KEEPER } from "@/config";
import { HAWKEYE_DISCRIMINATORS, decodeAssetView, hawkeyeIx } from "@/lib/phoenix";
import { decodeVault, type Vault } from "@/lib/vault";

import { computeBudgetIx, findTradeBudget, parseStop, tradeBudgetUsed, tradeIx, triggerStopIx } from "@/lib/coattail";

import { priceMoveInstructions, splineShiftInstructions } from "./sandboxPrice";

export const MAX_SESSION_TXS = 40;

/** Calls the sandbox answers even before the session has any transactions. */
export const SANDBOX_ALWAYS = new Set(["sendTransaction", "requestAirdrop", "getLatestBlockhash", "sandbox_movePrice", "sandbox_warp", "sandbox_selfDeal", "getSlot", "getBlockTime"]);

type Record = {
  signature: string;
  raw: string;
  keys: string[];
  ok: boolean;
  logs: string[];
  err: unknown;
  slot: number;
  blockTime: number;
  unitsConsumed: number;
};
type Session = { svm: LiteSVM; records: Record[]; slot: number; time: number };

let base: Uint8Array | null = null;
function baseState(): Uint8Array {
  if (!base) base = gunzipSync(readFileSync(path.join(process.cwd(), "src/snapshot/sandbox.bin.gz")));
  return base;
}

/** A stable id for the n-th transaction of a session (the demo transactions carry no signatures). */
function sandboxSignature(message: Uint8Array, index: number): string {
  const h = createHash("sha512").update(message).update(String(index)).digest();
  return bs58.encode(h);
}

const json = (v: unknown) => JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? Number(x) : x)));

/** Session entries are "<unix seconds sent>:<base64 transaction>". */
function parseEntry(entry: string): { sentAt: number | null; raw: string } {
  const i = entry.indexOf(":");
  if (i < 0) return { sentAt: null, raw: entry };
  const t = Number(entry.slice(0, i));
  return { sentAt: Number.isFinite(t) ? t : null, raw: entry.slice(i + 1) };
}

/** The SOL mark (ticks) as Phoenix computes it, read through the first vault's margin view. */
function markTicks(s: Session): { ticks: bigint; vault: Vault } {
  const acct = s.svm.getProgramAccounts(address(PROGRAM_ID.toBase58()))
    .map((a) => { try { return decodeVault(new PublicKey(a.address), Buffer.from(a.data)); } catch { return null; } })
    .find((v): v is Vault => v !== null);
  if (!acct) throw new Error("No vault in the sandbox");
  return { ticks: assetView(s, acct).markPriceTicks, vault: acct };
}

/** A vault's position and the mark, from Hawkeye's margin view. */
function assetView(s: Session, acct: Vault) {
  const data = Buffer.alloc(16);
  Buffer.from(HAWKEYE_DISCRIMINATORS.view_margin_for_asset).copy(data, 0);
  data.writeUInt32LE(acct.phoenix.assetId, 8);
  const tx = new Transaction().add(hawkeyeIx(acct, data));
  tx.feePayer = acct.caller;
  tx.recentBlockhash = s.svm.latestBlockhash();
  const r = s.svm.simulateTransaction(getTransactionDecoder().decode(tx.serialize({ requireAllSignatures: false, verifySignatures: false })));
  if (r instanceof FailedTransactionMetadata) throw new Error("Couldn't read the mark price");
  return decodeAssetView(r.meta().returnData().data(), acct.phoenix.assetId);
}

/** A "move:<bps>" entry: every SOL oracle reports the new price and makers' splines follow it. */
function priceMoveTxs(s: Session, bps: number, at: { ticks: bigint; vault: Vault } = markTicks(s)): string[] {
  const { ticks, vault } = at;
  const to = (ticks * BigInt(10_000 + bps)) / 10_000n;
  const ixs = priceMoveInstructions(
    s.svm,
    { perpAssetMap: vault.phoenix.perpAssetMap, spline: vault.phoenix.spline, symbol: "SOL", usdPerTick: 0.01 },
    ticks,
    to,
    BigInt(s.time) * 1000n,
  );
  return ixs.map((group) => {
    const tx = new Transaction().add(...group);
    tx.feePayer = vault.caller;
    tx.recentBlockhash = s.svm.latestBlockhash();
    return tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64");
  });
}

// SANDBOX_KEEPER is a wallet that is neither the caller nor a follower, standing in for the bot that
// watches stops on mainnet (scripts/keeper.ts). Signatures aren't checked, so it holds no key here.
const STOP_ACCOUNT_SIZE = 50;

/** A "keeper" entry: fire every reached stop, through Flight first as the app does. */
function keeperTxs(s: Session): string[] {
  s.svm.setAccount({
    address: address(SANDBOX_KEEPER.toBase58()),
    data: new Uint8Array(),
    executable: false,
    lamports: lamports(1_000_000_000n),
    programAddress: address("11111111111111111111111111111111"),
    space: 0n,
  });
  const out: string[] = [];
  for (const a of s.svm.getProgramAccounts(address(PROGRAM_ID.toBase58()))) {
    if (a.data.length !== STOP_ACCOUNT_SIZE || !parseStop(a.data as Uint8Array)) continue;
    const vaultKey = new PublicKey((a.data as Uint8Array).subarray(8, 40));
    const acct = s.svm.getAccount(address(vaultKey.toBase58()));
    if (!acct.exists) continue;
    const vault = decodeVault(vaultKey, Buffer.from(acct.data));
    // Like scripts/keeper.ts: the whole position, then pieces if one order is too much for the caps.
    const lots = assetView(s, vault).baseLots;
    const held = lots < 0n ? -lots : lots;
    try_: for (const maxBaseLots of [0n, held / 2n, held / 4n, held / 8n]) {
      for (const viaFlight of [true, false]) {
        const tx = new Transaction().add(computeBudgetIx(1_400_000), triggerStopIx(vault, SANDBOX_KEEPER, { viaFlight, maxBaseLots }));
        tx.feePayer = SANDBOX_KEEPER;
        tx.recentBlockhash = s.svm.latestBlockhash();
        const raw = tx.serialize({ requireAllSignatures: false, verifySignatures: false });
        if (!(s.svm.simulateTransaction(getTransactionDecoder().decode(raw)) instanceof FailedTransactionMetadata)) {
          out.push(raw.toString("base64"));
          break try_;
        }
      }
      if (held / 2n === 0n) break;
    }
  }
  return out;
}

function execute(s: Session, entry: string): Record {
  const parsed = parseEntry(entry);
  const index = s.records.length;
  // Each transaction lands a little later than the last, as it would on a real network.
  s.slot += 3;
  s.time += 2;
  const c = s.svm.getClock();
  s.svm.setClock(new Clock(BigInt(s.slot), c.epochStartTimestamp, c.epoch, c.leaderScheduleEpoch, BigInt(s.time)));
  s.svm.expireBlockhash();
  const move = /^move:(-?\d+)$/.exec(parsed.raw);
  const warp = /^warp:(\d+)$/.exec(parsed.raw);
  const quote = /^quote:(\d+)$/.exec(parsed.raw);
  let raw = parsed.raw;
  if (parsed.raw === "keeper") {
    const txs = keeperTxs(s);
    if (!txs.length) return { signature: "", raw: "", keys: [], ok: false, logs: ["No stop has been reached."], err: "NoStop", slot: s.slot, blockTime: s.time, unitsConsumed: 0 };
    for (const t of txs.slice(0, -1)) {
      s.svm.sendTransaction(getTransactionDecoder().decode(Buffer.from(t, "base64")));
      s.svm.expireBlockhash();
    }
    raw = txs[txs.length - 1];
  } else if (quote) {
    // Every market maker re-centres its quotes on this price (ticks), without any oracle report.
    const { vault } = markTicks(s);
    const tx = new Transaction().add(...splineShiftInstructions(s.svm, vault.phoenix.spline, () => BigInt(quote[1])));
    tx.feePayer = vault.caller;
    tx.recentBlockhash = s.svm.latestBlockhash();
    raw = tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64");
  } else if (move || warp) {
    let txs: string[];
    if (warp) {
      // Time passes: read the mark, move the clock, then the oracles report the same price again so
      // Phoenix doesn't treat it as stale, and the makers refresh their quotes.
      const at = markTicks(s);
      const secs = Math.max(60, Math.min(7 * 86_400, Number(warp[1])));
      s.time += secs;
      s.slot += Math.floor(secs * 2.5);
      const c2 = s.svm.getClock();
      s.svm.setClock(new Clock(BigInt(s.slot), c2.epochStartTimestamp, c2.epoch, c2.leaderScheduleEpoch, BigInt(s.time)));
      s.svm.expireBlockhash();
      txs = priceMoveTxs(s, 0, at);
    } else {
      txs = priceMoveTxs(s, Math.max(-2_000, Math.min(2_000, Number(move![1]))));
    }
    // The oracle reports land first, then the makers' quotes follow; only the last is recorded.
    for (const t of txs.slice(0, -1)) {
      const r = s.svm.sendTransaction(getTransactionDecoder().decode(Buffer.from(t, "base64")));
      if (r instanceof FailedTransactionMetadata) {
        return { signature: "", raw: t, keys: [], ok: false, logs: r.meta().logs(), err: json(r.err()), slot: s.slot, blockTime: s.time, unitsConsumed: 0 };
      }
      s.svm.expireBlockhash();
    }
    raw = txs[txs.length - 1];
  }
  const bytes = Buffer.from(raw, "base64");
  const vtx = VersionedTransaction.deserialize(bytes);
  const result = s.svm.sendTransaction(getTransactionDecoder().decode(bytes));
  const failed = result instanceof FailedTransactionMetadata;
  const meta: TransactionMetadata = failed ? result.meta() : result;
  const rec: Record = {
    signature: sandboxSignature(vtx.message.serialize(), index),
    raw,
    keys: vtx.message.staticAccountKeys.map((k) => k.toBase58()),
    ok: !failed,
    logs: meta.logs(),
    err: failed ? json(result.err()) : null,
    slot: s.slot,
    // On the sandbox's own clock, like the seeded history (the app's "now" follows the same clock).
    blockTime: s.time,
    unitsConsumed: Number(meta.computeUnitsConsumed()),
  };
  return rec;
}

/** Replay a session's transactions on a fresh copy of the recorded state. Cached per instance. */
const cache = new Map<string, Session>();
function session(txs: string[]): Session {
  const key = createHash("sha256").update(txs.join(",")).digest("hex");
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  // Reuse the longest cached prefix so each new transaction costs one execution, not a full replay.
  let s: Session | null = null;
  for (let n = txs.length - 1; n >= 0 && !s; n--) {
    const prev = cache.get(createHash("sha256").update(txs.slice(0, n).join(",")).digest("hex"));
    if (prev && n > 0) {
      s = { svm: LiteSVM.fromBytes(prev.svm.toBytes()), records: [...prev.records], slot: prev.slot, time: prev.time };
    }
  }
  if (!s) {
    const svm = LiteSVM.fromBytes(baseState());
    const c = svm.getClock();
    s = { svm, records: [], slot: Number(c.slot), time: Number(c.unixTimestamp) };
  }
  for (const raw of txs.slice(s.records.length)) {
    // Only transactions that succeeded are kept in a session, so replaying them succeeds again.
    const rec = execute(s, raw);
    if (rec.ok) s.records.push(rec);
  }
  cache.set(key, s);
  while (cache.size > 24) cache.delete(cache.keys().next().value!);
  return s;
}

// ---------- JSON-RPC answers ----------

type Call = { jsonrpc?: string; id?: unknown; method: string; params?: unknown[] };
export type SandboxAnswer =
  | { result: unknown }
  | { error: { code: number; message: string; data?: unknown } }
  /** Combine with the recording's answer (accounts or history the session didn't touch). */
  | { merge: (recorded: unknown) => unknown }
  | null;

function encodeAccount(s: Session, key: string): unknown | undefined {
  const a = s.svm.getAccount(address(key));
  if (!a.exists) return undefined;
  return {
    data: [Buffer.from(a.data).toString("base64"), "base64"],
    executable: a.executable,
    lamports: Number(a.lamports),
    owner: a.programAddress,
    rentEpoch: 0,
    space: a.data.length,
  };
}

function matches(data: Uint8Array, filters: unknown[]): boolean {
  for (const f of filters as { memcmp?: { offset: number; bytes: string; encoding?: string }; dataSize?: number }[]) {
    if (f.dataSize !== undefined && data.length !== f.dataSize) return false;
    if (f.memcmp) {
      const want = f.memcmp.encoding === "base64" ? Buffer.from(f.memcmp.bytes, "base64") : Buffer.from(bs58.decode(f.memcmp.bytes));
      const got = data.subarray(f.memcmp.offset, f.memcmp.offset + want.length);
      if (Buffer.compare(Buffer.from(got), want) !== 0) return false;
    }
  }
  return true;
}

function txResponse(s: Session, r: Record) {
  const vtx = VersionedTransaction.deserialize(Buffer.from(r.raw, "base64"));
  const m = vtx.message;
  const zeros = r.keys.map(() => 0);
  return {
    slot: r.slot,
    blockTime: r.blockTime,
    version: "legacy",
    transaction: {
      signatures: [r.signature],
      message: {
        accountKeys: r.keys,
        header: m.header,
        recentBlockhash: m.recentBlockhash,
        instructions: m.compiledInstructions.map((ix) => ({
          programIdIndex: ix.programIdIndex,
          accounts: ix.accountKeyIndexes,
          data: bs58.encode(ix.data),
          stackHeight: null,
        })),
      },
    },
    meta: {
      err: r.err,
      fee: 5000,
      preBalances: zeros,
      postBalances: zeros,
      innerInstructions: [],
      logMessages: r.logs,
      preTokenBalances: [],
      postTokenBalances: [],
      rewards: [],
      loadedAddresses: { writable: [], readonly: [] },
      computeUnitsConsumed: r.unitsConsumed,
      status: r.err ? { Err: r.err } : { Ok: null },
    },
  };
}

/**
 * Answer one call from the session, or return null to fall back to the recording (accounts the
 * sandbox doesn't hold, history from before the session, and so on).
 */
/** Logs and the vault account of one successful transaction in a session, for Telegram alerts. */
export function sandboxTxDetails(txs: string[], signature: string, vault: string): { logs: string[]; vaultData: Uint8Array | null } | null {
  const s = session(txs.slice(0, MAX_SESSION_TXS));
  const r = s.records.find((x) => x.signature === signature);
  if (!r || !r.ok) return null;
  const acct = s.svm.getAccount(address(vault));
  return { logs: r.logs, vaultData: acct.exists ? (acct.data as Uint8Array) : null };
}

export function sandboxAnswer(txs: string[], call: Call): SandboxAnswer {
  const s = session(txs.slice(0, MAX_SESSION_TXS));
  const params = (call.params ?? []) as unknown[];
  const ctx = { context: { slot: s.slot } };
  const bySig = new Map(s.records.map((r) => [r.signature, r]));

  switch (call.method) {
    case "sendTransaction": {
      if (txs.length >= MAX_SESSION_TXS) {
        return { error: { code: -32003, message: `This demo session has ${MAX_SESSION_TXS} transactions. Reset the sandbox to keep going.` } };
      }
      const raw = String(params[0]);
      const opts = (params[1] ?? {}) as { encoding?: string };
      const b64 = opts.encoding === "base58" ? Buffer.from(bs58.decode(raw)).toString("base64") : raw;
      const fork: Session = { svm: LiteSVM.fromBytes(s.svm.toBytes()), records: [...s.records], slot: s.slot, time: s.time };
      const entry = `${Math.floor(Date.now() / 1000)}:${b64}`;
      const rec = execute(fork, entry);
      if (!rec.ok) {
        return {
          error: {
            code: -32002,
            message: `Transaction simulation failed: ${JSON.stringify(rec.err)}`,
            data: { err: rec.err, logs: rec.logs, accounts: null, unitsConsumed: rec.unitsConsumed },
          },
        };
      }
      fork.records.push(rec);
      // The browser stores its own timestamped entry, so the next call's key won't match this one
      // exactly; the prefix lookup in session() still reuses this state's parent.
      cache.set(createHash("sha256").update([...txs, entry].join(",")).digest("hex"), fork);
      return { result: rec.signature };
    }
    case "simulateTransaction": {
      const raw = Buffer.from(String(params[0]), "base64");
      const r = s.svm.simulateTransaction(getTransactionDecoder().decode(raw));
      const failed = r instanceof FailedTransactionMetadata;
      const meta = r.meta();
      const rd = meta.returnData();
      const data = rd.data();
      return {
        result: {
          ...ctx,
          value: {
            err: failed ? json((r as FailedTransactionMetadata).err()) : null,
            logs: meta.logs(),
            accounts: null,
            unitsConsumed: Number(meta.computeUnitsConsumed()),
            returnData: data.length ? { programId: new PublicKey(rd.programId()).toBase58(), data: [Buffer.from(data).toString("base64"), "base64"] } : null,
          },
        },
      };
    }
    case "getAccountInfo": {
      const v = encodeAccount(s, String(params[0]));
      return v === undefined ? null : { result: { ...ctx, value: v } };
    }
    case "getMultipleAccounts": {
      const keys = (params[0] as string[]) ?? [];
      const vals = keys.map((k) => encodeAccount(s, k));
      if (vals.every((v) => v === undefined)) return null;
      return {
        merge: (recorded) => {
          const rec = ((recorded as { value?: unknown[] } | null)?.value ?? []) as unknown[];
          return { ...ctx, value: vals.map((v, i) => (v === undefined ? (rec[i] ?? null) : v)) };
        },
      };
    }
    case "getBalance": {
      const a = s.svm.getAccount(address(String(params[0])));
      return a.exists ? { result: { ...ctx, value: Number(a.lamports) } } : null;
    }
    case "getTokenAccountBalance": {
      const a = s.svm.getAccount(address(String(params[0])));
      if (!a.exists || a.data.length < 72) return null;
      const amount = Buffer.from(a.data).readBigUInt64LE(64);
      const mint = s.svm.getAccount(address(new PublicKey(a.data.subarray(0, 32)).toBase58()));
      const decimals = mint.exists ? mint.data[44] : 6;
      return { result: { ...ctx, value: { amount: amount.toString(), decimals, uiAmount: Number(amount) / 10 ** decimals, uiAmountString: (Number(amount) / 10 ** decimals).toString() } } };
    }
    case "getProgramAccounts": {
      const program = String(params[0]);
      const opts = (params[1] ?? {}) as { filters?: unknown[]; withContext?: boolean };
      const accounts = s.svm.getProgramAccounts(address(program));
      if (accounts.length === 0) return null;
      const list = accounts
        .filter((a) => matches(a.data as Uint8Array, opts.filters ?? []))
        .map((a) => ({ pubkey: a.address, account: encodeAccount(s, a.address) }));
      return { result: opts.withContext ? { ...ctx, value: list } : list };
    }
    case "getSignaturesForAddress": {
      if (s.records.length === 0) return null;
      const who = String(params[0]);
      const mine = s.records
        .filter((r) => r.keys.includes(who))
        .reverse()
        .map((r) => ({ signature: r.signature, slot: r.slot, err: null, memo: null, blockTime: r.blockTime, confirmationStatus: "confirmed" }));
      if (!mine.length) return null;
      return { merge: (recorded) => [...mine, ...((recorded as unknown[] | null) ?? [])] };
    }
    case "getTransaction": {
      const r = bySig.get(String(params[0]));
      return r ? { result: txResponse(s, r) } : null;
    }
    case "getSignatureStatuses": {
      const sigs = (params[0] as string[]) ?? [];
      if (!sigs.some((x) => bySig.has(x))) return null;
      return {
        result: {
          ...ctx,
          value: sigs.map((x) => {
            const r = bySig.get(x);
            return r ? { slot: r.slot, confirmations: null, err: null, status: { Ok: null }, confirmationStatus: "confirmed" } : null;
          }),
        },
      };
    }
    case "sandbox_movePrice": {
      if (txs.length >= MAX_SESSION_TXS) {
        return { error: { code: -32003, message: `This demo session has ${MAX_SESSION_TXS} transactions. Reset the sandbox to keep going.` } };
      }
      const bps = Math.trunc(Number(params[0]));
      if (!Number.isFinite(bps) || bps === 0 || Math.abs(bps) > 2_000) return { error: { code: -32602, message: "Move by -20% to +20%." } };
      const fork: Session = { svm: LiteSVM.fromBytes(s.svm.toBytes()), records: [...s.records], slot: s.slot, time: s.time };
      const entry = `${Math.floor(Date.now() / 1000)}:move:${bps}`;
      const rec = execute(fork, entry);
      if (!rec.ok) return { error: { code: -32002, message: "The price move failed.", data: { logs: rec.logs } } };
      fork.records.push(rec);
      // The keeper watches every price: once the move reaches a vault's stop, it fires it.
      const stamp = entry.slice(0, entry.indexOf(":"));
      const kept = execute(fork, `${stamp}:keeper`);
      const entries = [entry];
      if (kept.ok) {
        fork.records.push(kept);
        entries.push(`${stamp}:keeper`);
      }
      cache.set(createHash("sha256").update([...txs, ...entries].join(",")).digest("hex"), fork);
      return {
        result: { signature: rec.signature, entry: `move:${bps}`, entries: entries.map((e) => e.slice(e.indexOf(":") + 1)), stopFired: kept.ok ? kept.signature : null },
      };
    }
    case "sandbox_selfDeal": {
      // The caller trades the vault against "their own" quotes: before each buy, the market makers
      // re-quote 0.9% above the mark (inside the 1% band), as a colluding maker would, and the vault
      // buys at the band edge. Repeats until the program refuses. Runs on a copy of the session.
      const vaultKey = String(params[0]);
      const fork: Session = { svm: LiteSVM.fromBytes(s.svm.toBytes()), records: [...s.records], slot: s.slot, time: s.time };
      const acct = fork.svm.getAccount(address(vaultKey));
      if (!acct.exists) return { error: { code: -32602, message: "No such vault in the sandbox." } };
      const vault = decodeVault(new PublicKey(vaultKey), Buffer.from(acct.data));
      const entries: string[] = [];
      const stamp = Math.floor(Date.now() / 1000);
      const push = (entry: string) => {
        const rec = execute(fork, `${stamp}:${entry}`);
        if (rec.ok) {
          fork.records.push(rec);
          entries.push(entry);
        }
        return rec;
      };
      const start = markTicks(fork).ticks;
      let rounds = 0;
      let stopped: string | null = null;
      const band = BigInt(vault.mandate.priceBandBps);
      for (let i = 0; i < 12 && txs.length + entries.length < MAX_SESSION_TXS - 2; i++) {
        const m = markTicks(fork).ticks;
        push(`quote:${(m * 10_090n) / 10_000n}`);
        const m2 = markTicks(fork).ticks;
        const buy = new Transaction().add(
          computeBudgetIx(1_400_000),
          tradeIx(vault, { signer: vault.caller, side: 0, baseLots: 1_000n, limitPriceTicks: (m2 * (10_000n + band)) / 10_000n, reduceOnly: false }),
        );
        buy.feePayer = vault.caller;
        buy.recentBlockhash = fork.svm.latestBlockhash();
        const rec = push(buy.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64"));
        if (!rec.ok) {
          stopped = /Error Code: (\w+)/.exec(rec.logs.join("\n"))?.[1] ?? rec.logs.filter((l) => /log:|failed/.test(l)).slice(-1)[0] ?? "refused";
          break;
        }
        rounds++;
      }
      push(`quote:${start}`);
      const budget = fork.svm.getAccount(address(findTradeBudget(vault.address).toBase58()));
      const used = budget.exists ? Number(tradeBudgetUsed(budget.data as Uint8Array, fork.time)) / 1e6 : 0;
      // A dry run: the visitor's sandbox is left as it was. (Keeping it would leave Phoenix's mark
      // dragged up by the band-edge fills, which would make later withdrawals in the session fail.)
      void entries;
      return { result: { entries: [], rounds, stopped, usedUsd: used } };
    }
    case "sandbox_warp": {
      if (txs.length >= MAX_SESSION_TXS) {
        return { error: { code: -32003, message: `This demo session has ${MAX_SESSION_TXS} transactions. Reset the sandbox to keep going.` } };
      }
      const secs = Math.trunc(Number(params[0]));
      if (!Number.isFinite(secs) || secs < 60 || secs > 7 * 86_400) return { error: { code: -32602, message: "Skip ahead by a minute to a week." } };
      const fork: Session = { svm: LiteSVM.fromBytes(s.svm.toBytes()), records: [...s.records], slot: s.slot, time: s.time };
      const entry = `${Math.floor(Date.now() / 1000)}:warp:${secs}`;
      const rec = execute(fork, entry);
      if (!rec.ok) return { error: { code: -32002, message: "Skipping ahead failed.", data: { logs: rec.logs } } };
      fork.records.push(rec);
      cache.set(createHash("sha256").update([...txs, entry].join(",")).digest("hex"), fork);
      return { result: { signature: rec.signature, entry: `warp:${secs}`, time: fork.time } };
    }
    case "getLatestBlockhash":
      return { result: { ...ctx, value: { blockhash: s.svm.latestBlockhash(), lastValidBlockHeight: s.slot + 150 } } };
    case "requestAirdrop":
      return { error: { code: -32003, message: "The demo wallets are already funded." } };
    default:
      return null;
  }
}
