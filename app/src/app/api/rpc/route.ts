import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";

import { IS_MAINNET, MAINNET_UPSTREAM } from "@/config";
import { SANDBOX_ALWAYS, sandboxAnswer } from "@/lib/server/sandbox";
import { READ_ONLY_MESSAGE, SNAPSHOT, fallbackResult, rpcKey } from "@/lib/snapshot";
import recorded from "@/snapshot/rpc.json";

export const runtime = "nodejs";

/**
 * JSON-RPC for the read-only demo.
 * - Replay (NEXT_PUBLIC_SNAPSHOT=1): answers from src/snapshot/rpc.json, recorded from a seeded fork.
 * - Record (also SNAPSHOT_RECORD_UPSTREAM=<fork RPC>): forwards each call to the fork and appends
 *   the answer to .snapshot/recording.jsonl, from which rpc.json is built.
 * - Sandbox: when the browser sends its demo session ({ sandbox: [tx...], call }), transactions run
 *   for real against a copy of the fork's state (see lib/server/sandbox.ts) and reads come from
 *   that state, falling back to the recording for anything the session didn't touch.
 */
type Call = { jsonrpc?: string; id?: unknown; method: string; params?: unknown };

const RECORDED = recorded as Record<string, unknown>;
const UPSTREAM = process.env.SNAPSHOT_RECORD_UPSTREAM;
const REFUSED = new Set(["sendTransaction", "requestAirdrop"]);

/** Reads answered from the sandbox's starting state while recording, so the two always agree. */
const STATE_METHODS = new Set(["getAccountInfo", "getMultipleAccounts", "simulateTransaction", "getProgramAccounts", "getBalance", "getTokenAccountBalance"]);

async function upstream(call: Call): Promise<{ result?: unknown; error?: unknown }> {
  const res = await fetch(UPSTREAM!, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: call.method, params: call.params }),
  });
  return (await res.json()) as { result?: unknown; error?: unknown };
}

async function record(call: Call): Promise<unknown> {
  let body: { result?: unknown; error?: unknown } | null = null;
  if (STATE_METHODS.has(call.method)) {
    const a = sandboxAnswer([], call as Parameters<typeof sandboxAnswer>[1]);
    if (a && "result" in a) body = { result: a.result };
    else if (a && "merge" in a) body = { result: a.merge((await upstream(call)).result) };
  }
  body ??= await upstream(call);
  if (body.error === undefined) {
    const dir = path.join(process.cwd(), ".snapshot");
    await mkdir(dir, { recursive: true });
    await appendFile(path.join(dir, "recording.jsonl"), JSON.stringify({ key: rpcKey(call.method, call.params), result: body.result }) + "\n");
  }
  return body;
}

function recordedResult(call: Call): { found: boolean; result: unknown } {
  const key = rpcKey(call.method, call.params);
  if (key in RECORDED) return { found: true, result: RECORDED[key] };
  const latest = Object.fromEntries(Object.entries(RECORDED).filter(([k]) => !k.includes(":")));
  const fallback = fallbackResult(call.method, call.params, latest);
  return { found: fallback !== undefined, result: fallback };
}

async function answer(call: Call, sandbox: string[] | null): Promise<Record<string, unknown>> {
  const base = { jsonrpc: "2.0", id: call.id ?? null };
  if (sandbox && !UPSTREAM && (sandbox.length > 0 || SANDBOX_ALWAYS.has(call.method))) {
    try {
      const a = sandboxAnswer(sandbox, call as Parameters<typeof sandboxAnswer>[1]);
      if (a && "result" in a) return { ...base, result: a.result };
      if (a && "error" in a) return { ...base, error: a.error };
      if (a && "merge" in a) return { ...base, result: a.merge(recordedResult(call).result) };
    } catch (err) {
      console.error("sandbox", call.method, err);
      return { ...base, error: { code: -32603, message: `Sandbox error: ${err instanceof Error ? err.message : String(err)}` } };
    }
  }
  if (REFUSED.has(call.method)) return { ...base, error: { code: -32003, message: READ_ONLY_MESSAGE } };
  if (UPSTREAM) {
    const body = (await record(call)) as Record<string, unknown>;
    return { ...base, ...("error" in body && body.error !== undefined ? { error: body.error } : { result: body.result }) };
  }
  const rec = recordedResult(call);
  if (rec.found) return { ...base, result: rec.result };
  // A read the recording missed: answer it from the sandbox's starting state.
  if (sandbox && STATE_METHODS.has(call.method)) {
    try {
      const a = sandboxAnswer(sandbox, call as Parameters<typeof sandboxAnswer>[1]);
      if (a && "result" in a) return { ...base, result: a.result };
    } catch (err) {
      console.error("sandbox fallback", call.method, err);
    }
  }
  return { ...base, error: { code: -32601, message: `Not in the demo recording: ${call.method}` } };
}

/** The JSON-RPC calls the app makes on mainnet; anything else is refused, so this isn't an open relay. */
const MAINNET_METHODS = new Set([
  "getAccountInfo", "getMultipleAccounts", "getProgramAccounts", "getBalance", "getTokenAccountBalance",
  "getTokenAccountsByOwner", "getTokenSupply", "getSignaturesForAddress", "getTransaction", "getSignatureStatuses",
  "getLatestBlockhash", "isBlockhashValid", "getSlot", "getBlockHeight", "getBlockTime", "getEpochInfo",
  "getMinimumBalanceForRentExemption", "getFeeForMessage", "getRecentPrioritizationFees", "simulateTransaction",
  "sendTransaction", "getHealth", "getVersion", "getGenesisHash",
]);

/** Mainnet: forward to the upstream RPC from the server, with no browser Origin header. */
async function mainnetProxy(req: Request): Promise<Response> {
  let body: Call | Call[];
  try {
    body = (await req.json()) as Call | Call[];
  } catch {
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
  }
  const calls = Array.isArray(body) ? body : [body];
  if (calls.length === 0 || calls.length > 50 || calls.some((c) => !c || !MAINNET_METHODS.has(c.method))) {
    const bad = calls.find((c) => !c || !MAINNET_METHODS.has(c.method));
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32601, message: `Method not allowed: ${bad?.method ?? "batch"}` } }, { status: 400 });
  }
  const res = await fetch(MAINNET_UPSTREAM, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return new Response(await res.text(), { status: res.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}

export async function POST(req: Request) {
  if (IS_MAINNET) return mainnetProxy(req);
  if (!SNAPSHOT) return Response.json({ error: "Snapshot mode is off" }, { status: 404 });
  let body: Call | Call[];
  let sandbox: string[] | null = null;
  try {
    const raw = (await req.json()) as Call | Call[] | { sandbox: unknown; call: Call | Call[] };
    if (raw && !Array.isArray(raw) && "sandbox" in raw) {
      sandbox = Array.isArray(raw.sandbox) ? raw.sandbox.filter((t): t is string => typeof t === "string") : [];
      body = raw.call;
    } else {
      body = raw as Call | Call[];
    }
  } catch {
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
  }
  const out = Array.isArray(body) ? await Promise.all(body.map((c) => answer(c, sandbox))) : await answer(body, sandbox);
  return Response.json(out, { headers: { "cache-control": "no-store" } });
}
