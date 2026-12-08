import { PublicKey, Transaction } from "@solana/web3.js";
import { describe, expect, it } from "vitest";

import { computeBudgetIx, findStop, parseStop, setStopIx } from "@/lib/coattail";
import { decodeVault } from "@/lib/vault";
import meta from "@/snapshot/meta.json";

import { sandboxAnswer } from "./sandbox";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const call = (txs: string[], method: string, params: unknown[] = []) => sandboxAnswer(txs, { jsonrpc: "2.0", id: 1, method, params }) as any;

function account(txs: string[], key: string): Buffer | null {
  const v = call(txs, "getAccountInfo", [key, { encoding: "base64" }])?.result?.value;
  return v ? Buffer.from(v.data[0], "base64") : null;
}

/** Sets a stop on the demo vault's long in a fresh sandbox, then moves SOL down 5%. */
function stopThenDrop(triggerTicks: bigint) {
  const vaultKey = meta.vaults[0];
  let txs: string[] = [];
  const v = decodeVault(new PublicKey(vaultKey), account(txs, vaultKey)!);
  const tx = new Transaction().add(computeBudgetIx(200_000), setStopIx(v, triggerTicks, true));
  tx.feePayer = v.caller;
  tx.recentBlockhash = call(txs, "getLatestBlockhash").result.value.blockhash;
  const raw = tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64");
  expect(call(txs, "sendTransaction", [raw, { encoding: "base64" }]).result).toBeTypeOf("string");
  txs = [...txs, `1:${raw}`];
  const moved = call(txs, "sandbox_movePrice", [-500]).result;
  txs = [...txs, ...moved.entries.map((e: string) => `2:${e}`)];
  return { moved, stop: parseStop(account(txs, findStop(v.address).toBase58())) };
}

describe("sandbox keeper", () => {
  it("fires a stop once a price move reaches it, and the position closes", () => {
    const { moved, stop } = stopThenDrop(6_200n); // $62, under the recorded mark (about $64.61); 5% down passes it
    expect(moved.entries).toEqual(["move:-500", "keeper"]);
    expect(moved.stopFired).toBeTypeOf("string");
    expect(stop).toBeNull(); // cleared once the vault is flat
  });

  it("leaves a stop that hasn't been reached", () => {
    const { moved, stop } = stopThenDrop(100n); // $1
    expect(moved.entries).toEqual(["move:-500"]);
    expect(moved.stopFired).toBeNull();
    expect(stop?.triggerPriceTicks).toBe(100n);
  });
});
