"use client";

/**
 * Browser half of the hosted demo's sandbox (see lib/server/sandbox.ts). The transactions this
 * browser has sent are kept in localStorage, so a caller tab and a follower tab share one sandbox,
 * and every RPC call carries them so the server can replay them on the recorded state.
 */

import { nowSeconds } from "./clock";

const KEY = "coattail.sandbox.v1";
export const SANDBOX_EVENT = "coattail-sandbox";

export function sandboxTxs(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const v = JSON.parse(window.localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((t): t is string => typeof t === "string") : [];
  } catch {
    return [];
  }
}

function save(txs: string[]) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(txs));
  } catch {
    // Storage full or blocked: the session lasts until the page reloads.
  }
  window.dispatchEvent(new Event(SANDBOX_EVENT));
}

/**
 * The sandbox's chain clock (unix seconds), matching the server: the recorded start time, plus two
 * seconds per transaction, plus any time skipped. Countdowns (exit notice, the cost cap's window)
 * use this so "+24h" really ends a notice period.
 */
export function sandboxChainTime(): number {
  return nowSeconds();
}

/** Skip the sandbox's clock ahead. Returns an error message on failure. */
export async function skipTime(secs: number): Promise<string | null> {
  return action("sandbox_warp", [secs]);
}

async function action(method: string, params: unknown[]): Promise<string | null> {
  return (await sandboxAction(method, params)).error;
}

type ActionResult = { error: string | null; stopFired: string | null };

async function sandboxAction(method: string, params: unknown[]): Promise<ActionResult> {
  const res = await fetch("/api/rpc", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sandbox: sandboxTxs(), call: { jsonrpc: "2.0", id: 1, method, params } }),
  });
  const body = (await res.json().catch(() => null)) as
    | { result?: { entry?: string; entries?: string[]; stopFired?: string | null }; error?: { message?: string } }
    | null;
  if (!body?.result?.entry) return { error: body?.error?.message ?? "That didn't work. Try again.", stopFired: null };
  const stamp = Math.floor(Date.now() / 1000);
  save([...sandboxTxs(), ...(body.result.entries ?? [body.result.entry]).map((e) => `${stamp}:${e}`)]);
  const stopFired = body.result.stopFired ?? null;
  if (stopFired) notifyAlerts(stopFired);
  return { error: null, stopFired };
}

export type SelfDealResult = { rounds: number; stopped: string | null; usedUsd: number };

/**
 * Play the dishonest caller on `vault`: makers re-quote 0.9% above the mark before each buy and the
 * vault buys at the band edge, until the program refuses. Returns what happened, or an error.
 */
export async function selfDeal(vault: string): Promise<SelfDealResult | string> {
  const res = await fetch("/api/rpc", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sandbox: sandboxTxs(), call: { jsonrpc: "2.0", id: 1, method: "sandbox_selfDeal", params: [vault] } }),
  });
  const body = (await res.json().catch(() => null)) as
    | { result?: SelfDealResult & { entries: string[] }; error?: { message?: string } }
    | null;
  if (!body?.result) return body?.error?.message ?? "That didn't work. Try again.";
  save([...sandboxTxs(), ...body.result.entries]);
  const { rounds, stopped, usedUsd } = body.result;
  return { rounds, stopped, usedUsd };
}

/** Start over from the recorded vaults. */
export function resetSandbox() {
  save([]);
}

type RpcCall = { method?: string; params?: unknown[] };

/**
 * Move SOL's price in this browser's sandbox by `bps` (500 = +5%): Phoenix's oracles report the new
 * price and the market makers re-centre their quotes on it. Returns an error message on failure.
 */
export async function movePrice(bps: number): Promise<ActionResult> {
  return sandboxAction("sandbox_movePrice", [bps]);
}

// ---------- Telegram alerts ----------

const ALERTS_KEY = "coattail.alerts.v1";
export const ALERTS_EVENT = "coattail-alerts";

/** Alert tokens the bot issued to this browser, by vault address. */
export function alertTokens(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const v = JSON.parse(window.localStorage.getItem(ALERTS_KEY) ?? "{}") as unknown;
    return v && typeof v === "object" ? (v as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function setAlertToken(vault: string, token: string | null) {
  const all = alertTokens();
  if (token) all[vault] = token;
  else delete all[vault];
  try {
    window.localStorage.setItem(ALERTS_KEY, JSON.stringify(all));
  } catch {
    // Storage blocked: alerts stay off.
  }
  window.dispatchEvent(new Event(ALERTS_EVENT));
}

/** Ask the server to tell each connected Telegram chat what this transaction did (if it was about their vault). */
function notifyAlerts(signature: string) {
  const sandbox = sandboxTxs();
  for (const [vault, token] of Object.entries(alertTokens())) {
    void fetch("/api/telegram/alert", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token, vault, signature, sandbox }),
    })
      // An expired or unknown token: show alerts as off, so the bot's link can be used again.
      .then((res) => {
        if (res.status === 401) setAlertToken(vault, null);
      })
      .catch(() => {});
  }
}

/** fetch for web3.js's Connection: wraps each JSON-RPC body with the session and records sends. */
export const sandboxFetch: typeof fetch = async (input, init) => {
  const call = JSON.parse(String(init?.body ?? "null")) as RpcCall | RpcCall[];
  const res = await fetch(input, { ...init, body: JSON.stringify({ sandbox: sandboxTxs(), call }) });
  const single = !Array.isArray(call) ? call : null;
  if (single?.method === "sendTransaction") {
    const body = (await res.clone().json()) as { result?: unknown };
    const raw = single.params?.[0];
    if (typeof body.result === "string" && typeof raw === "string") {
      save([...sandboxTxs(), `${Math.floor(Date.now() / 1000)}:${raw}`]);
      notifyAlerts(body.result);
    }
  }
  return res;
};
