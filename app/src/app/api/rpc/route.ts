import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";

import { READ_ONLY_MESSAGE, SNAPSHOT, fallbackResult, rpcKey } from "@/lib/snapshot";
import recorded from "@/snapshot/rpc.json";

export const runtime = "nodejs";

/**
 * JSON-RPC for the read-only demo.
 * - Replay (NEXT_PUBLIC_SNAPSHOT=1): answers from src/snapshot/rpc.json, recorded from a seeded fork.
 * - Record (also SNAPSHOT_RECORD_UPSTREAM=<fork RPC>): forwards each call to the fork and appends
 *   the answer to .snapshot/recording.jsonl, from which rpc.json is built.
 * Sending transactions is always refused.
 */
type Call = { jsonrpc?: string; id?: unknown; method: string; params?: unknown };

const RECORDED = recorded as Record<string, unknown>;
const UPSTREAM = process.env.SNAPSHOT_RECORD_UPSTREAM;
const REFUSED = new Set(["sendTransaction", "requestAirdrop"]);

async function record(call: Call): Promise<unknown> {
  const res = await fetch(UPSTREAM!, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: call.method, params: call.params }),
  });
  const body = (await res.json()) as { result?: unknown; error?: unknown };
  if (body.error === undefined) {
    const dir = path.join(process.cwd(), ".snapshot");
    await mkdir(dir, { recursive: true });
    await appendFile(path.join(dir, "recording.jsonl"), JSON.stringify({ key: rpcKey(call.method, call.params), result: body.result }) + "\n");
  }
  return body;
}

async function answer(call: Call): Promise<Record<string, unknown>> {
  const base = { jsonrpc: "2.0", id: call.id ?? null };
  if (REFUSED.has(call.method)) return { ...base, error: { code: -32003, message: READ_ONLY_MESSAGE } };
  if (UPSTREAM) {
    const body = (await record(call)) as Record<string, unknown>;
    return { ...base, ...("error" in body && body.error !== undefined ? { error: body.error } : { result: body.result }) };
  }
  const key = rpcKey(call.method, call.params);
  if (key in RECORDED) return { ...base, result: RECORDED[key] };
  const latest = Object.fromEntries(Object.entries(RECORDED).filter(([k]) => !k.includes(":")));
  const fallback = fallbackResult(call.method, call.params, latest);
  if (fallback !== undefined) return { ...base, result: fallback };
  return { ...base, error: { code: -32601, message: `Not in the demo recording: ${call.method}` } };
}

export async function POST(req: Request) {
  if (!SNAPSHOT) return Response.json({ error: "Snapshot mode is off" }, { status: 404 });
  let body: Call | Call[];
  try {
    body = await req.json();
  } catch {
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
  }
  const out = Array.isArray(body) ? await Promise.all(body.map(answer)) : await answer(body);
  return Response.json(out, { headers: { "cache-control": "no-store" } });
}
