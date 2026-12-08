import { Connection, PublicKey } from "@solana/web3.js";

import { IS_MAINNET, MAINNET_UPSTREAM, PROGRAM_ID, SITE_URL, marketLabel, marketParamsFor } from "@/config";
import { parseEventsFromLogs, type CoattailEvent } from "@/lib/events";
import { lotsToUnits, ticksToUsd } from "@/lib/phoenix";
import { MAINNET_ALERT_TOKEN_TTL_SECS, allowAlert, verifyAlertToken } from "@/lib/server/alerts";
import { sandboxTxDetails } from "@/lib/server/sandbox";
import { getProfile } from "@/lib/server/store";
import { SNAPSHOT } from "@/lib/snapshot";
import { tg, telegramEnabled } from "@/lib/telegram/bot";
import { alertText, type AlertEvent } from "@/lib/telegram/format";
import { decodeVault, fetchVault } from "@/lib/vault";

export const runtime = "nodejs";

/** Signatures already announced to a chat, so two reports of one transaction send one message. */
const announced = new Set<string>();

/**
 * Mainnet: the browser holding a chat's token reports a transaction signature. The server reads that
 * transaction from the chain, keeps only this vault's events from the Coattail program, and tells the
 * chat what happened. A report can only point at a real, successful transaction.
 */
async function mainnetAlerts(token: string, vault: string, signature: string): Promise<Response> {
  const chatId = verifyAlertToken(token, vault, undefined, MAINNET_ALERT_TOKEN_TTL_SECS);
  if (chatId === null) return Response.json({ error: "Unknown alert token" }, { status: 401 });
  const key = `${chatId}:${signature}`;
  if (announced.has(key)) return Response.json({ sent: 0 });
  const connection = new Connection(MAINNET_UPSTREAM, "confirmed");
  const tx = await connection.getTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 }).catch(() => null);
  if (!tx || tx.meta?.err) return Response.json({ sent: 0 });
  const keys = tx.transaction.message.getAccountKeys({ accountKeysFromLookups: tx.meta?.loadedAddresses }).staticAccountKeys;
  if (!keys.some((k) => k.equals(PROGRAM_ID))) return Response.json({ sent: 0 });
  const v = await fetchVault(connection, new PublicKey(vault));
  if (!v) return Response.json({ sent: 0 });
  const m = marketParamsFor(v.phoenix.market);
  const alerts = parseEventsFromLogs(tx.meta?.logMessages ?? [])
    .filter((e) => e.vault.toBase58() === vault)
    .map((e) => toAlert(e, m))
    .filter((a): a is AlertEvent => a !== null);
  if (alerts.length === 0) return Response.json({ sent: 0 });
  if (!allowAlert(token)) return Response.json({ error: "Too many alerts; try again in a few minutes." }, { status: 429 });
  announced.add(key);
  if (announced.size > 20_000) announced.clear();
  const profile = await getProfile(vault).catch(() => null);
  const who = { market: marketLabel(v.phoenix.market), caller: v.caller.toBase58(), callerName: profile?.name || null, address: vault, symbol: m.symbol };
  await sendAlerts(chatId, vault, alerts, who, false);
  return Response.json({ sent: alerts.length });
}

async function sendAlerts(chatId: number, vault: string, alerts: AlertEvent[], who: Parameters<typeof alertText>[1], sandbox: boolean) {
  for (const a of alerts) {
    await tg("sendMessage", {
      chat_id: chatId,
      text: alertText(a, who, sandbox),
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
      // Mini App buttons only work in private chats; groups get a plain link.
      reply_markup: { inline_keyboard: [[chatId > 0 ? { text: "Open the vault", web_app: { url: `${SITE_URL}/vault/${vault}` } } : { text: "Open the vault", url: `${SITE_URL}/vault/${vault}` }]] },
    });
  }
}

/**
 * Hosted sandbox: after a transaction in the visitor's session, tell the Telegram chat that turned on
 * alerts for this vault what the transaction did. The text comes from the transaction's own program
 * events, replayed on the server; the request only says which transaction to look at. Sandbox
 * signatures aren't checked, so a token holder could replay made-up trades from their own session
 * into their chat (SECURITY.md); tokens are per chat and rate-limited.
 */
export async function POST(req: Request) {
  if (!(SNAPSHOT || IS_MAINNET) || !telegramEnabled()) return Response.json({ error: "Alerts aren't available here." }, { status: 404 });
  const body = (await req.json().catch(() => null)) as { token?: unknown; vault?: unknown; signature?: unknown; sandbox?: unknown } | null;
  const token = typeof body?.token === "string" ? body.token : "";
  const vault = typeof body?.vault === "string" ? body.vault : "";
  const signature = typeof body?.signature === "string" ? body.signature : "";
  if (IS_MAINNET) {
    if (!token || !vault || !/^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(signature)) return Response.json({ error: "Bad request" }, { status: 400 });
    return mainnetAlerts(token, vault, signature);
  }
  const sandbox = Array.isArray(body?.sandbox) ? body.sandbox.filter((t): t is string => typeof t === "string") : null;
  if (!token || !vault || !signature || !sandbox) return Response.json({ error: "Bad request" }, { status: 400 });

  const chatId = verifyAlertToken(token, vault);
  if (chatId === null) return Response.json({ error: "Unknown alert token" }, { status: 401 });

  const tx = sandboxTxDetails(sandbox, signature, vault);
  if (!tx || !tx.vaultData) return Response.json({ sent: 0 });
  const v = decodeVault(new PublicKey(vault), tx.vaultData);
  const m = marketParamsFor(v.phoenix.market);
  const alerts = parseEventsFromLogs(tx.logs)
    .filter((e) => e.vault.toBase58() === vault)
    .map((e) => toAlert(e, m))
    .filter((a): a is AlertEvent => a !== null);
  if (alerts.length === 0) return Response.json({ sent: 0 });
  if (!allowAlert(token)) return Response.json({ error: "Too many alerts; try again in a few minutes." }, { status: 429 });

  const profile = await getProfile(vault).catch(() => null);
  const who = { market: marketLabel(v.phoenix.market), caller: v.caller.toBase58(), callerName: profile?.name || null, address: vault, symbol: m.symbol };
  await sendAlerts(chatId, vault, alerts, who, true);
  return Response.json({ sent: alerts.length });
}

function toAlert(e: CoattailEvent, m: ReturnType<typeof marketParamsFor>): AlertEvent | null {
  switch (e.name) {
    case "Traded": {
      const units = lotsToUnits(e.filledBaseLots, m);
      return {
        name: "Traded",
        side: e.side,
        units,
        avgPrice: units > 0 ? Number(e.filledQuoteLots) / 1e6 / units : null,
        markPrice: ticksToUsd(e.markPriceTicks, m),
        positionUnits: lotsToUnits(e.positionBaseLots, m),
      };
    }
    case "ExitRequested":
      return { name: "ExitRequested", unlockTs: Number(e.unlockTs) };
    case "ExitCancelled":
      return { name: "ExitCancelled" };
    case "VaultClosed":
      return { name: "VaultClosed" };
    case "StopTriggered":
      return {
        name: "StopTriggered",
        markPrice: ticksToUsd(e.markPriceTicks, m),
        units: lotsToUnits(e.filledBaseLots, m),
        positionUnits: lotsToUnits(e.positionBaseLots, m),
      };
    default:
      return null;
  }
}
