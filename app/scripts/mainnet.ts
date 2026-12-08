/**
 * Mainnet operations for Coattail's first live vault. Every command simulates first and only sends
 * with --send. Keys are read from target/mainnet/ (never committed): ops.json pays and is the
 * caller and upgrade authority; builder.json is Coattail's Flight builder.
 *
 * Usage (from app/), with RPC_URL set to a mainnet RPC:
 *   npx jiti scripts/mainnet.ts status
 *   npx jiti scripts/mainnet.ts onboard <authority> [--send]   Phoenix's no-referral onboarding API (PDAs allowed)
 *   npx jiti scripts/mainnet.ts builder [--send]               register Coattail's Flight builder at 2 bps
 *   npx jiti scripts/mainnet.ts create [--send]                create vault #1 with the ops wallet as caller
 *   npx jiti scripts/mainnet.ts deposit <usdc> [--send]        caller stake
 *   npx jiti scripts/mainnet.ts trade <buy|sell> <sol> [--reduce] [--send]   through Flight, at the band edge
 *   npx jiti scripts/mainnet.ts stop <usd|0> [--send]          set or remove the stop (protects a long)
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { createHash } from "node:crypto";
import {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  VersionedTransaction,
  type AccountMeta,
} from "@solana/web3.js";

import { COATTAIL_BUILDER, COATTAIL_BUILDER_FEE_BPS, COATTAIL_BUILDER_STATE, COATTAIL_BUILDER_TRADER, FLIGHT_GLOBAL_STATE, FLIGHT_PROGRAM_ID, PHOENIX_PROGRAM_ID, marketParamsFor } from "../src/config";
import {
  SIDE_ASK,
  SIDE_BID,
  callerDepositIx,
  computeBudgetIx,
  createVaultIx,
  findTraderAccount,
  findVaultAddress,
  setStopIx,
  tradeIx,
} from "../src/lib/coattail";
import { loadMarket } from "../src/lib/markets";
import { fetchLiveState, priceBandTicks, unitsToLots, usdToTicks } from "../src/lib/phoenix";
import { fetchVault, type Mandate } from "../src/lib/vault";
import meta from "../src/snapshot/meta.json";

const RPC = process.env.RPC_URL ?? "https://api.mainnet-beta.solana.com";
const FORK = process.env.FORK_RPC_URL ?? "http://127.0.0.1:8999";
const API = "https://perp-api.phoenix.trade";
const KEYS = fileURLToPath(new URL("../../target/mainnet/", import.meta.url));
const USDC_MINT = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const VAULT_ID = 1n;
const MANDATE: Mandate = { maxLeverageBps: 30_000, priceBandBps: 100, minCallerStakeBps: 1_000, profitShareBps: 2_000, callerNoticeSecs: 86_400n };

const args = process.argv.slice(2);
const SEND = args.includes("--send");
const key = (name: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(`${KEYS}${name}.json`, "utf8"))));
const ops = key("ops");
const connection = new Connection(RPC, "confirmed");
const vaultAddress = findVaultAddress(ops.publicKey, VAULT_ID);

async function run(label: string, ixs: TransactionInstruction[], signers: Keypair[]) {
  const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 20_000 }), ...ixs);
  tx.feePayer = ops.publicKey;
  tx.recentBlockhash = (await connection.getLatestBlockhash("confirmed")).blockhash;
  tx.sign(ops, ...signers.filter((s) => !s.publicKey.equals(ops.publicKey)));
  const sim = await connection.simulateTransaction(tx);
  const logs = sim.value.logs ?? [];
  console.log(`${label}: simulation ${sim.value.err ? `FAILED ${JSON.stringify(sim.value.err)}` : "ok"} (${sim.value.unitsConsumed} CU)`);
  if (sim.value.err) console.log(logs.filter((l) => /log:|failed|Error/.test(l)).slice(-8).join("\n"));
  if (sim.value.err || !SEND) return null;
  const sig = await connection.sendRawTransaction(tx.serialize(), { skipPreflight: true, maxRetries: 5 });
  await connection.confirmTransaction(sig, "confirmed");
  const status = await connection.getSignatureStatus(sig);
  console.log(`${label}: ${status.value?.err ? `FAILED ${JSON.stringify(status.value.err)}` : "confirmed"} https://solscan.io/tx/${sig}`);
  return sig;
}

async function status() {
  const ks = { ops: ops.publicKey, builder: COATTAIL_BUILDER, vault: vaultAddress };
  for (const [name, k] of Object.entries(ks)) console.log(`${name.padEnd(8)} ${k.toBase58()}  ${(await connection.getBalance(k)) / 1e9} SOL`);
  const usdc = await connection.getTokenAccountsByOwner(ops.publicKey, { mint: USDC_MINT });
  for (const a of usdc.value) console.log(`ops USDC ${Number(Buffer.from(a.account.data).readBigUInt64LE(64)) / 1e6}`);
  const program = await connection.getAccountInfo(new PublicKey("7JZsEEpHFbjE6RpmwcWzoucuL6vuhP9h72VfM5WAJ4Cc"));
  console.log(`program deployed: ${!!program}`);
  for (const [name, k] of Object.entries({ builderTrader: COATTAIL_BUILDER_TRADER, builderState: COATTAIL_BUILDER_STATE, vaultTrader: findTraderAccount(vaultAddress) }))
    console.log(`${name} ${k.toBase58()}: ${(await connection.getAccountInfo(k)) ? "exists" : "missing"}`);
}

/** Phoenix's no-referral onboarding: the API returns the instructions, we sign as fee payer, the API co-signs and sends. */
async function onboard(authority: PublicKey) {
  const body = { traderAuthority: authority.toBase58(), txFeePayer: ops.publicKey.toBase58(), maxPositions: 128 };
  const built = await (await fetch(`${API}/v1/exchange/build-register-ixs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();
  const ixs: TransactionInstruction[] = built.instructions.map(
    (ix: { programId: string; data: number[]; keys: { pubkey: string; isSigner: boolean; isWritable: boolean }[] }) =>
      new TransactionInstruction({
        programId: new PublicKey(ix.programId),
        data: Buffer.from(ix.data),
        keys: ix.keys.map((k): AccountMeta => ({ pubkey: new PublicKey(k.pubkey), isSigner: k.isSigner, isWritable: k.isWritable })),
      }),
  );
  console.log(`onboarding ${authority.toBase58()}: ${ixs.length} instructions, trader account ${findTraderAccount(authority).toBase58()}`);
  if (!SEND) return;
  const tx = new Transaction().add(...ixs);
  tx.feePayer = ops.publicKey;
  tx.recentBlockhash = (await connection.getLatestBlockhash("finalized")).blockhash;
  tx.partialSign(ops);
  const wire = tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64");
  const res = await fetch(`${API}/v1/exchange/send-register-ixs`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...body, transaction: wire, traderPdaIndex: 0, traderSubaccountIndex: 0 }),
  });
  const out = await res.text();
  console.log(`send-register-ixs ${res.status}: ${out}`);
  void VersionedTransaction;
}

async function builder() {
  const b = key("builder");
  const disc = createHash("sha256").update("global:register_builder").digest().subarray(0, 8);
  const data = Buffer.concat([disc, Buffer.from([0, 0]), Buffer.from(new BigUint64Array([BigInt(COATTAIL_BUILDER_FEE_BPS)]).buffer)]);
  const ix = new TransactionInstruction({
    programId: FLIGHT_PROGRAM_ID,
    keys: [
      { pubkey: FLIGHT_GLOBAL_STATE, isSigner: false, isWritable: false },
      { pubkey: PHOENIX_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: b.publicKey, isSigner: true, isWritable: true },
      { pubkey: COATTAIL_BUILDER_TRADER, isSigner: false, isWritable: true },
      { pubkey: COATTAIL_BUILDER_STATE, isSigner: false, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data,
  });
  // The builder pays its own state's rent: fund it from the ops wallet in the same transaction.
  await run("register builder", [SystemProgram.transfer({ fromPubkey: ops.publicKey, toPubkey: b.publicKey, lamports: 20_000_000 }), ix], [b]);
}

async function create() {
  // Same Phoenix and Ember accounts as the demo vaults, which were created against a mainnet fork.
  const demo = await fetchVault(new Connection(FORK, "confirmed"), new PublicKey(meta.vaults[0]));
  if (!demo) throw new Error(`demo vault not found on ${FORK}`);
  console.log(`vault ${vaultAddress.toBase58()}, market ${demo.phoenix.market.toBase58()}`);
  await run("create vault", [computeBudgetIx(400_000), createVaultIx({ caller: ops.publicKey, vaultId: VAULT_ID, usdcMint: USDC_MINT, mandate: MANDATE, config: demo.phoenix })], []);
}

async function vault() {
  const v = await fetchVault(connection, vaultAddress);
  if (!v) throw new Error("vault not created yet");
  await loadMarket(connection, v.phoenix.market);
  return v;
}

async function deposit(usdc: number) {
  const v = await vault();
  await run(`caller deposit ${usdc} USDC`, [computeBudgetIx(1_400_000), callerDepositIx(v, BigInt(Math.round(usdc * 1e6)))], []);
}

async function trade(side: "buy" | "sell", sol: number, reduce: boolean) {
  const v = await vault();
  const m = marketParamsFor(v.phoenix.market);
  const live = await fetchLiveState(connection, v, { withPosition: true });
  if (!live.asset) throw new Error("no mark from Phoenix");
  const band = priceBandTicks(live.asset.markPriceTicks, v.mandate.priceBandBps);
  // Half the band from the mark: room for the mark to move before the transaction lands.
  const limit = side === "buy" ? (live.asset.markPriceTicks + band.hi) / 2n : (live.asset.markPriceTicks + band.lo) / 2n;
  console.log(`mark ticks ${live.asset.markPriceTicks}, limit ${limit}, equity ${Number(live.margin?.equity ?? 0n) / 1e6}`);
  await run(
    `${side} ${sol} SOL through Flight`,
    [computeBudgetIx(1_400_000), tradeIx(v, { signer: ops.publicKey, side: side === "buy" ? SIDE_BID : SIDE_ASK, baseLots: unitsToLots(sol, m), limitPriceTicks: limit, reduceOnly: reduce, viaFlight: true })],
    [],
  );
}

async function stop(usd: number) {
  const v = await vault();
  const m = marketParamsFor(v.phoenix.market);
  await run(usd > 0 ? `stop at $${usd}` : "remove stop", [setStopIx(v, usd > 0 ? usdToTicks(usd, m) : 0n, true)], []);
}

async function main() {
  const [cmd, a1, a2] = args.filter((a) => !a.startsWith("--"));
  if (cmd === "status") return status();
  if (cmd === "onboard") return onboard(new PublicKey(a1 === "vault" ? vaultAddress.toBase58() : a1 === "builder" ? COATTAIL_BUILDER.toBase58() : a1));
  if (cmd === "builder") return builder();
  if (cmd === "create") return create();
  if (cmd === "deposit") return deposit(Number(a1));
  if (cmd === "trade") return trade(a1 as "buy" | "sell", Number(a2), args.includes("--reduce"));
  if (cmd === "stop") return stop(Number(a1));
  console.log(readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(1, 15).join("\n"));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
