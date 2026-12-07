/**
 * Builds the sandbox state for the hosted demo: the Coattail and Phoenix programs plus every account
 * the demo's deposits, trades and withdrawals touch, copied from the seeded mainnet fork, saved as one
 * LiteSVM state file. The hosted app then runs real transactions against it (src/lib/server/sandbox.ts).
 *
 * Usage (from app/): RPC_URL=http://127.0.0.1:8999 npx jiti scripts/build-sandbox.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

import { address, getTransactionDecoder, lamports } from "@solana/kit";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { Connection, PublicKey, Transaction, type TransactionInstruction } from "@solana/web3.js";
import { Clock, FailedTransactionMetadata, FeatureSet, LiteSVM } from "litesvm";

import {
  callerDepositIx,
  computeBudgetIx,
  createAtaIdempotentIx,
  depositIx,
  findTradeBudget,
  findMonthlyBudget,
  tradeIx,
  withdrawIx,
} from "../src/lib/coattail";
import { hawkeyeIx } from "../src/lib/phoenix";
import { fetchVault } from "../src/lib/vault";
import meta from "../src/snapshot/meta.json";
import { SANDBOX_PROGRAMS } from "../src/lib/sandboxPrograms";
import { addPriceAccounts } from "./sandboxPriceAccounts";

const RPC = process.env.RPC_URL ?? "http://127.0.0.1:8999";
const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const OUT = fileURLToPath(new URL("../src/snapshot/sandbox.bin.gz", import.meta.url));

async function main() {
  const connection = new Connection(RPC, "confirmed");
  const caller = new PublicKey(meta.caller);
  const follower = new PublicKey(meta.follower);
  const keys = new Set<string>([caller.toBase58(), follower.toBase58()]);
  const add = (ixs: TransactionInstruction[]) => ixs.forEach((ix) => ix.keys.forEach((k) => keys.add(k.pubkey.toBase58())));

  const vaults = (meta as { vaults: string[] }).vaults.map((v) => new PublicKey(v));
  for (const a of vaults) {
    const v = await fetchVault(connection, a);
    if (!v) throw new Error(`vault ${a.toBase58()} missing on ${RPC}`);
    keys.add(a.toBase58());
    keys.add(findTradeBudget(a).toBase58());
    keys.add(findMonthlyBudget(a).toBase58());
    for (const owner of [caller, follower]) {
      keys.add(getAssociatedTokenAddressSync(v.shareMint, owner, true).toBase58());
      keys.add(getAssociatedTokenAddressSync(v.usdcMint, owner, true).toBase58());
    }
    add([
      computeBudgetIx(1),
      createAtaIdempotentIx(follower, follower, v.shareMint),
      depositIx(v, follower, 1n),
      withdrawIx(v, follower, 1n, 0n),
      callerDepositIx(v, 1n),
      tradeIx(v, { signer: v.caller, side: 0, baseLots: 1n, limitPriceTicks: 1n, reduceOnly: false }),
      hawkeyeIx(v, Buffer.alloc(8)),
    ]);
  }

  const list = [...keys].map((k) => new PublicKey(k));
  // Match mainnet's runtime: start from every feature LiteSVM knows and turn off the ones mainnet
  // hasn't activated (read from the feature accounts through the fork).
  const features = FeatureSet.allEnabled();
  const ids = features.getActiveFeatures().map((b) => new PublicKey(b));
  let off = 0;
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    const infos = await connection.getMultipleAccountsInfo(chunk);
    infos.forEach((info, j) => {
      // A feature account holds Option<u64> activation slot: [1, slot] once active.
      const active = info && info.data.length >= 9 && info.data[0] === 1;
      if (!active) {
        features.deactivate(chunk[j].toBytes());
        off++;
      }
    });
  }
  console.log(`features: ${ids.length - off} active, ${off} not yet on mainnet`);
  const svm = new LiteSVM().withFeatureSet(features).withSigverify(false).withBlockhashCheck(false).withTransactionHistory(0n);
  const programIds = new Set<string>(SANDBOX_PROGRAMS.map((p) => p.id));
  for (const p of SANDBOX_PROGRAMS) svm.addProgram(address(p.id), readFileSync(`${ROOT}/${p.file}`));

  let copied = 0;
  for (let i = 0; i < list.length; i += 100) {
    const chunk = list.slice(i, i + 100);
    const infos = await connection.getMultipleAccountsInfo(chunk);
    infos.forEach((info, j) => {
      const key = chunk[j].toBase58();
      if (!info || info.executable || programIds.has(key)) return;
      svm.setAccount({
        address: address(key),
        data: new Uint8Array(info.data),
        executable: false,
        lamports: lamports(BigInt(info.lamports)),
        programAddress: address(info.owner.toBase58()),
        space: BigInt(info.data.length),
      });
      copied++;
    });
  }

  // Oracle permissions and market makers' accounts, so the sandbox can move SOL's price.
  const first = await fetchVault(connection, vaults[0]);
  if (first) console.log(`price-move accounts: ${await addPriceAccounts(svm, connection, first.phoenix.spline)}`);

  // The fork's own Clock sysvar: slot, epoch start, epoch, leader schedule epoch, unix time.
  const clockInfo = await connection.getAccountInfo(new PublicKey("SysvarC1ock11111111111111111111111111111111"));
  if (!clockInfo) throw new Error("no clock sysvar");
  const cd = Buffer.from(clockInfo.data);
  const clock = new Clock(cd.readBigUInt64LE(0), cd.readBigInt64LE(8), cd.readBigUInt64LE(16), cd.readBigUInt64LE(24), cd.readBigInt64LE(32));
  svm.setClock(clock);
  // Phoenix only trades while its acknowledged restart slot equals the cluster's LastRestartSlot.
  const restart = await connection.getAccountInfo(new PublicKey("SysvarLastRestartS1ot1111111111111111111111"));
  if (restart) svm.setLastRestartSlot(Buffer.from(restart.data).readBigUInt64LE(0));
  console.log("last restart slot", svm.getLastRestartSlot());
  const slot = Number(clock.slot);
  const time = Number(clock.unixTimestamp);
  console.log("clock", clock.slot, clock.unixTimestamp, clock.epoch);

  // Sanity check before saving: a follower deposit must go through.
  {
    const v = (await fetchVault(connection, vaults[0]))!;
    const tx = new Transaction().add(computeBudgetIx(1_400_000), createAtaIdempotentIx(follower, follower, v.shareMint), depositIx(v, follower, 100_000_000n));
    tx.feePayer = follower;
    tx.recentBlockhash = svm.latestBlockhash();
    const r = svm.simulateTransaction(getTransactionDecoder().decode(tx.serialize({ requireAllSignatures: false, verifySignatures: false })));
    const logs = r.meta().logs();
    const failed = r instanceof FailedTransactionMetadata;
    console.log(`check deposit: ${failed ? "FAILED" : "ok"}`);
    if (failed) console.log(logs.filter((l) => /log:/.test(l)).slice(-4).join("\n"));
  }

  const bytes = svm.toBytes();
  const gz = gzipSync(bytes, { level: 9 });
  writeFileSync(OUT, gz);
  writeFileSync(OUT.replace("sandbox.bin.gz", "sandbox.json"), JSON.stringify({ slot, time, accounts: copied }, null, 2) + "\n");
  console.log(`copied ${copied} accounts; state ${(bytes.length / 1e6).toFixed(1)} MB, gzipped ${(gz.length / 1e6).toFixed(1)} MB; slot ${slot}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
