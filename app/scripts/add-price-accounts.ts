/**
 * Add the accounts the sandbox's price moves need (oracle permissions, market makers' trader
 * accounts) to the existing sandbox state. The app never reads them, so the recording stays valid.
 *
 * Usage (from app/): RPC_URL=http://127.0.0.1:8999 npx jiti scripts/add-price-accounts.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";

import { Connection, PublicKey } from "@solana/web3.js";
import { LiteSVM } from "litesvm";

import { addPriceAccounts } from "./sandboxPriceAccounts";
import meta from "../src/snapshot/meta.json";
import { fetchVault } from "../src/lib/vault";

const FILE = fileURLToPath(new URL("../src/snapshot/sandbox.bin.gz", import.meta.url));

async function main() {
  const connection = new Connection(process.env.RPC_URL ?? "http://127.0.0.1:8999", "confirmed");
  const v = await fetchVault(connection, new PublicKey((meta as { vaults: string[] }).vaults[0]));
  if (!v) throw new Error("vault missing");
  const svm = LiteSVM.fromBytes(gunzipSync(readFileSync(FILE)));
  const n = await addPriceAccounts(svm, connection, v.phoenix.spline);
  writeFileSync(FILE, gzipSync(svm.toBytes(), { level: 9 }));
  console.log(`added ${n} accounts`);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
