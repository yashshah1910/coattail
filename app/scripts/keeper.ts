/**
 * Coattail's stop keeper: watches every vault's stop-loss and fires the ones the mark has reached.
 * Anyone can run one (trigger_stop is permissionless; the keeper only pays the transaction fee), so
 * followers don't depend on the caller, or on Coattail, being online. Orders go through Phoenix
 * Flight first, like the app's, and fall back to the direct route only when Phoenix refuses that one.
 * A position too big for one order closes in pieces.
 *
 * Usage (from app/), with RPC_URL set:
 *   KEEPER_KEY=path/to/keypair.json npx jiti scripts/keeper.ts [--send] [--once] [--every 5]
 * Without --send it only simulates and reports what it would fire.
 */
import { readFileSync } from "node:fs";

import { ComputeBudgetProgram, Connection, Keypair, PublicKey, Transaction, type TransactionInstruction } from "@solana/web3.js";

import { PROGRAM_ID, marketParamsFor } from "../src/config";
import { computeBudgetIx, parseStop, stopReached, triggerStopIx } from "../src/lib/coattail";
import { loadMarket } from "../src/lib/markets";
import { fetchLiveState, ticksToUsd } from "../src/lib/phoenix";
import { fetchVault } from "../src/lib/vault";

const STOP_ACCOUNT_SIZE = 50;
const STOP_NOT_TRIGGERED = 6027;
const args = process.argv.slice(2);
const SEND = args.includes("--send");
const ONCE = args.includes("--once");
const EVERY = Number(args[args.indexOf("--every") + 1]) || 5;
const connection = new Connection(process.env.RPC_URL ?? "http://127.0.0.1:8899", "confirmed");
const keeper = process.env.KEEPER_KEY
  ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(process.env.KEEPER_KEY, "utf8"))))
  : Keypair.generate(); // simulation only

/** Simulates, then sends if asked. Returns the signature, "simulated", or the failure. */
async function fire(ix: TransactionInstruction): Promise<{ ok: true; sig: string } | { ok: false; code: number | null; logs: string[] }> {
  const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 20_000 }), computeBudgetIx(1_400_000), ix);
  tx.feePayer = keeper.publicKey;
  tx.recentBlockhash = (await connection.getLatestBlockhash("confirmed")).blockhash;
  tx.sign(keeper);
  const sim = await connection.simulateTransaction(tx);
  const logs = sim.value.logs ?? [];
  if (sim.value.err) {
    const m = /Error Number: (\d+)/.exec(logs.join("\n")) ?? /"Custom":(\d+)/.exec(JSON.stringify(sim.value.err));
    return { ok: false, code: m ? Number(m[1]) : null, logs };
  }
  if (!SEND) return { ok: true, sig: "simulated" };
  const sig = await connection.sendRawTransaction(tx.serialize(), { skipPreflight: true, maxRetries: 5 });
  const res = await connection.confirmTransaction(sig, "confirmed");
  if (res.value.err) return { ok: false, code: null, logs: [`landed and failed: ${JSON.stringify(res.value.err)}`] };
  return { ok: true, sig };
}

async function sweep() {
  const stops = await connection.getProgramAccounts(PROGRAM_ID, { filters: [{ dataSize: STOP_ACCOUNT_SIZE }] });
  for (const { account } of stops) {
    const stop = parseStop(new Uint8Array(account.data));
    if (!stop) continue;
    const vault = await fetchVault(connection, new PublicKey(account.data.subarray(8, 40)));
    if (!vault || vault.status === "Closed") continue;
    await loadMarket(connection, vault.phoenix.market);
    const live = await fetchLiveState(connection, vault, { withPosition: true });
    if (!live.asset || !stopReached(stop, live.asset.baseLots, live.asset.markPriceTicks)) continue;
    const m = marketParamsFor(vault.phoenix.market);
    const label = `vault ${vault.address.toBase58()}: stop $${ticksToUsd(stop.triggerPriceTicks, m)} reached at $${ticksToUsd(live.asset.markPriceTicks, m)}`;
    // The whole position first; if the caps or the book can't take it in one order, close it in
    // pieces (a half, a quarter, an eighth), and the next sweep fires again for the rest.
    const held = live.asset.baseLots < 0n ? -live.asset.baseLots : live.asset.baseLots;
    let r: Awaited<ReturnType<typeof fire>> = { ok: false, code: null, logs: [] };
    let piece = 0n;
    for (const maxBaseLots of [0n, held / 2n, held / 4n, held / 8n]) {
      if (maxBaseLots === 0n && piece !== 0n) break;
      piece = maxBaseLots || held;
      r = await fire(triggerStopIx(vault, keeper.publicKey, { viaFlight: true, maxBaseLots }));
      // Coattail's own errors (6000-6099) fail the same way on the direct route; a Phoenix refusal
      // of the Flight route (e.g. collateral held after a deposit) doesn't.
      if (!r.ok && r.code !== null && (r.code < 6000 || r.code >= 6100)) r = await fire(triggerStopIx(vault, keeper.publicKey, { maxBaseLots }));
      if (r.ok || r.code === STOP_NOT_TRIGGERED) break;
    }
    if (r.ok) console.log(`${label}: fired for ${piece === held ? "the whole position" : `${piece} of ${held} lots`} ${r.sig === "simulated" ? "(simulated; pass --send)" : `https://solscan.io/tx/${r.sig}`}`);
    else console.log(`${label}: not fired (${r.code ?? "?"})\n  ${r.logs.filter((l) => /log:|failed/.test(l)).slice(-3).join("\n  ")}`);
  }
}

async function main() {
  // Only the host: a keyed RPC URL carries its API key in the query string.
  console.log(`keeper ${keeper.publicKey.toBase58()} on ${new URL(connection.rpcEndpoint).host}${SEND ? "" : " (simulating)"}`);
  for (;;) {
    await sweep().catch((e) => console.error(`sweep failed: ${e instanceof Error ? e.message : e}`));
    if (ONCE) return;
    await new Promise((r) => setTimeout(r, EVERY * 1000));
  }
}

void main();
