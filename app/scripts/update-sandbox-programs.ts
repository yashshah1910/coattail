/**
 * Swap freshly built program binaries into the existing sandbox state without touching any account,
 * so it stays consistent with the recording in src/snapshot/rpc.json.
 *
 * Usage (from app/): npx jiti scripts/update-sandbox-programs.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";

import { address } from "@solana/kit";
import { LiteSVM } from "litesvm";

import { SANDBOX_PROGRAMS } from "../src/lib/sandboxPrograms";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const FILE = fileURLToPath(new URL("../src/snapshot/sandbox.bin.gz", import.meta.url));

const svm = LiteSVM.fromBytes(gunzipSync(readFileSync(FILE)));
for (const p of SANDBOX_PROGRAMS) svm.addProgram(address(p.id), readFileSync(`${ROOT}/${p.file}`));
writeFileSync(FILE, gzipSync(svm.toBytes(), { level: 9 }));
console.log("programs updated");
