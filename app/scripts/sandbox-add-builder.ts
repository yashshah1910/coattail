/**
 * Adds Coattail's Flight builder to the existing sandbox state without touching anything else, so it
 * stays consistent with the recording in src/snapshot/rpc.json: copies Flight's global state and the
 * builder's state and Phoenix trader account from the seeded fork (after `demo -- builder`), swaps in
 * the latest program binaries, then checks a builder-routed trade and a stop on a copy.
 *
 * Usage (from app/): RPC_URL=http://127.0.0.1:8999 npx jiti scripts/sandbox-add-builder.ts [--check]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";

import { address, getTransactionDecoder, lamports } from "@solana/kit";
import { Connection, PublicKey, Transaction, type TransactionInstruction } from "@solana/web3.js";
import { FailedTransactionMetadata, LiteSVM } from "litesvm";

import { COATTAIL_BUILDER_STATE, COATTAIL_BUILDER_TRADER, FLIGHT_GLOBAL_STATE } from "../src/config";
import { SIDE_ASK, computeBudgetIx, setStopIx, tradeIx, triggerStopIx } from "../src/lib/coattail";
import { SANDBOX_PROGRAMS } from "../src/lib/sandboxPrograms";
import { fetchVault } from "../src/lib/vault";
import meta from "../src/snapshot/meta.json";

const RPC = process.env.RPC_URL ?? "http://127.0.0.1:8999";
const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const FILE = fileURLToPath(new URL("../src/snapshot/sandbox.bin.gz", import.meta.url));
const CHECK_ONLY = process.argv.includes("--check");

async function main() {
  const connection = new Connection(RPC, "confirmed");
  const svm = LiteSVM.fromBytes(gunzipSync(readFileSync(FILE)));
  for (const p of SANDBOX_PROGRAMS) svm.addProgram(address(p.id), readFileSync(`${ROOT}/${p.file}`));
  const keys = [FLIGHT_GLOBAL_STATE, COATTAIL_BUILDER_STATE, COATTAIL_BUILDER_TRADER];
  const infos = await connection.getMultipleAccountsInfo(keys);
  infos.forEach((info, i) => {
    if (!info) throw new Error(`${keys[i].toBase58()} missing on ${RPC}: run demo -- builder first`);
    svm.setAccount({
      address: address(keys[i].toBase58()),
      data: new Uint8Array(info.data),
      executable: false,
      lamports: lamports(BigInt(info.lamports)),
      programAddress: address(info.owner.toBase58()),
      space: BigInt(info.data.length),
    });
  });
  console.log("copied Flight global state, builder state and builder trader account");

  // Checks on a copy, so the saved state is untouched by them.
  const check = LiteSVM.fromBytes(svm.toBytes());
  const reader = {
    getAccountInfo: async (k: PublicKey) => {
      const a = check.getAccount(address(k.toBase58()));
      return a?.exists ? { data: Buffer.from(a.data), owner: new PublicKey(a.programAddress), lamports: Number(a.lamports), executable: a.executable } : null;
    },
  } as unknown as Connection;
  const v = await fetchVault(reader, new PublicKey(meta.vaults[0]));
  if (!v) throw new Error("vault missing in sandbox");
  const follower = new PublicKey(meta.follower);

  const send = (ixs: TransactionInstruction[], payer: PublicKey) => {
    const tx = new Transaction().add(computeBudgetIx(1_400_000), ...ixs);
    tx.feePayer = payer;
    tx.recentBlockhash = check.latestBlockhash();
    const r = check.sendTransaction(getTransactionDecoder().decode(tx.serialize({ requireAllSignatures: false, verifySignatures: false })));
    check.expireBlockhash();
    return r instanceof FailedTransactionMetadata ? { ok: false, logs: r.meta().logs() } : { ok: true, logs: r.logs() };
  };
  const report = (label: string, r: { ok: boolean; logs: string[] }) => {
    console.log(`${label}: ${r.ok ? "ok" : "FAILED"}`);
    const pick = r.ok ? /Flight|fee|Transfer Collateral/i : /log:|failed/;
    console.log(r.logs.filter((l) => pick.test(l)).slice(-6).join("\n"));
  };

  // The sandbox's mark isn't known here: walk a 0.1 SOL sell up from $40 until it lands inside the
  // band, which is its lower edge, so it fills.
  for (let ticks = 4_000n; ticks <= 8_000n; ticks += 10n) {
    const r = send([tradeIx(v, { signer: v.caller, side: SIDE_ASK, baseLots: 10n, limitPriceTicks: ticks, reduceOnly: true, viaFlight: true })], v.caller);
    if (r.logs.some((l) => l.includes("OutsidePriceBand"))) continue;
    report(`sell 0.1 SOL through Flight at $${Number(ticks) / 100}`, r);
    if (process.env.VERBOSE) console.log(r.logs.join("\n"));
    break;
  }
  report("set a stop at $50 under the long", send([setStopIx(v, 5_000n, true)], v.caller));
  report("fire it while SOL is above $50 (expect StopNotTriggered)", send([triggerStopIx(v, follower)], follower));
  report("remove it while it protects the long (expect StopCanOnlyTighten)", send([setStopIx(v, 0n, true)], v.caller));

  if (!CHECK_ONLY) {
    writeFileSync(FILE, gzipSync(svm.toBytes(), { level: 9 }));
    console.log("sandbox state saved");
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
