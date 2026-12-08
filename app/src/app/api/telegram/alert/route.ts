import { PublicKey } from "@solana/web3.js";

import { SITE_URL, marketLabel, marketParamsFor } from "@/config";
import { parseEventsFromLogs, type CoattailEvent } from "@/lib/events";
import { lotsToUnits, ticksToUsd } from "@/lib/phoenix";
import { allowAlert, verifyAlertToken } from "@/lib/server/alerts";
import { sandboxTxDetails } from "@/lib/server/sandbox";
import { getProfile } from "@/lib/server/store";
import { SNAPSHOT } from "@/lib/snapshot";
import { tg, telegramEnabled } from "@/lib/telegram/bot";
import { alertText, type AlertEvent } from "@/lib/telegram/format";
import { decodeVault } from "@/lib/vault";

export const runtime = "nodejs";

/**
 * Hosted sandbox: after a transaction in the visitor's session, tell the Telegram chat that turned on
 * alerts for this vault what the transaction did. The text comes from the transaction's own program
 * events, replayed on the server; the request only says which transaction to look at. Sandbox
 * signatures aren't checked, so a token holder could replay made-up trades from their own session
 * into their chat (SECURITY.md); tokens are per chat and rate-limited.
 */
export async function POST(req: Request) {
  if (!SNAPSHOT || !telegramEnabled()) return Response.json({ error: "Alerts aren't available here." }, { status: 404 });
  const body = (await req.json().catch(() => null)) as { token?: unknown; vault?: unknown; signature?: unknown; sandbox?: unknown } | null;
  const token = typeof body?.token === "string" ? body.token : "";
  const vault = typeof body?.vault === "string" ? body.vault : "";
  const signature = typeof body?.signature === "string" ? body.signature : "";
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
  const who = { market: marketLabel(v.phoenix.market), callerName: profile?.name || null, address: vault, symbol: m.symbol };
  for (const a of alerts) {
    await tg("sendMessage", {
      chat_id: chatId,
      text: alertText(a, who, true),
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
      // Mini App buttons only work in private chats; groups get a plain link.
      reply_markup: { inline_keyboard: [[chatId > 0 ? { text: "Open the vault", web_app: { url: `${SITE_URL}/vault/${vault}` } } : { text: "Open the vault", url: `${SITE_URL}/vault/${vault}` }]] },
    });
  }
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
