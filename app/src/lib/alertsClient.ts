/**
 * Telegram alerts on mainnet, without a database. The chat's alert token lives in the browser that
 * connected it (usually the caller's). That browser reports each Coattail transaction it sends, and
 * any vault event it sees on the vault page that it hasn't reported yet (a stop fired by the keeper,
 * say). The server reads the transaction from the chain itself, so a report can't invent a trade.
 */
import type { EventRecord } from "./events";
import { alertTokens } from "./sandboxClient";

const SENT_KEY = "coattail.alerts.sent.v1";
const ALERTABLE = new Set(["Traded", "ExitRequested", "ExitCancelled", "VaultClosed", "StopTriggered"]);

type Sent = Record<string, { since: number; sigs: string[] }>;

function readSent(): Sent {
  try {
    const v = JSON.parse(window.localStorage.getItem(SENT_KEY) ?? "{}") as unknown;
    return v && typeof v === "object" ? (v as Sent) : {};
  } catch {
    return {};
  }
}

function writeSent(s: Sent) {
  try {
    window.localStorage.setItem(SENT_KEY, JSON.stringify(s));
  } catch {
    // Storage blocked: the server's own de-duplication still applies.
  }
}

/** Called when a chat connects: only events after this moment are reported to it. */
export function markAlertsConnected(vault: string) {
  const s = readSent();
  s[vault] = { since: Math.floor(Date.now() / 1000), sigs: [] };
  writeSent(s);
}

function post(vault: string, token: string, signature: string) {
  void fetch("/api/telegram/alert", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token, vault, signature }),
  }).catch(() => {});
}

function report(vault: string, token: string, signature: string) {
  const s = readSent();
  const entry = s[vault] ?? { since: Math.floor(Date.now() / 1000), sigs: [] };
  if (entry.sigs.includes(signature)) return;
  entry.sigs = [...entry.sigs, signature].slice(-200);
  s[vault] = entry;
  writeSent(s);
  post(vault, token, signature);
}

/** After this browser sends a transaction: tell every connected chat (the server skips unrelated ones). */
export function reportSentTransaction(signature: string) {
  if (typeof window === "undefined") return;
  for (const [vault, token] of Object.entries(alertTokens())) report(vault, token, signature);
}

/** On the vault page: report alertable events since the chat connected that nobody here reported yet. */
export function reportNewEvents(vault: string, events: EventRecord[]) {
  if (typeof window === "undefined") return;
  const token = alertTokens()[vault];
  if (!token) return;
  const since = readSent()[vault]?.since ?? Math.floor(Date.now() / 1000);
  const fresh = new Set<string>();
  for (const e of events) {
    if (!ALERTABLE.has(e.event.name) || e.blockTime === null || e.blockTime < since) continue;
    fresh.add(e.signature);
  }
  for (const sig of fresh) report(vault, token, sig);
}
