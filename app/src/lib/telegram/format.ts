/**
 * Message text for the Telegram bot. Pure functions, so the wording is testable without Telegram.
 * Messages use Telegram's HTML parse mode; everything that came from the chain or a profile is escaped.
 */
import { bpsToMultiple, bpsToPercent, formatDuration, formatUsd, shortAddress } from "@/lib/format";

export type VaultSummary = {
  address: string;
  market: string;
  /** The caller's wallet, shown when they have no profile name. */
  caller: string;
  callerName: string | null;
  status: "Active" | "WindingDown" | "Closed";
  /** Value per share minus 1, or null when Phoenix couldn't be read. */
  sinceLaunch: number | null;
  valueUsd: number | null;
  callerStake: number;
  followers: number | null;
  position: string | null;
  mandate: { maxLeverageBps: number; priceBandBps: number; profitShareBps: number; minCallerStakeBps: number; callerNoticeSecs: number };
};

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

const pct = (f: number) => `${f > 0 ? "+" : ""}${(f * 100).toFixed(2)}%`;

function who(v: VaultSummary): string {
  return v.callerName ? escapeHtml(v.callerName) : `caller ${shortAddress(v.caller)}`;
}

/** One line per vault for /vaults. */
export function vaultLine(v: VaultSummary, i: number): string {
  const perf = v.sinceLaunch === null ? "value unavailable" : `${pct(v.sinceLaunch)} since launch`;
  const value = v.valueUsd === null ? "" : `, ${formatUsd(v.valueUsd)} in the vault`;
  const closed = v.status === "WindingDown" ? " (closing)" : v.status === "Closed" ? " (closed)" : "";
  return `${i + 1}. <b>${escapeHtml(v.market)}</b> by ${who(v)}${closed}: ${perf}${value}`;
}

export function vaultList(vaults: VaultSummary[]): string {
  if (vaults.length === 0) return "No vaults yet. Callers create them on Coattail.";
  return [
    "<b>Coattail vaults</b>",
    "Every follower gets the caller's exact fill, and the rules are enforced by a Solana program.",
    "",
    ...vaults.map(vaultLine),
    "",
    "Tap a vault below for its rules and numbers.",
  ].join("\n");
}

/** The card for one vault: numbers first, then the rules that protect a follower. */
export function vaultCard(v: VaultSummary): string {
  const m = v.mandate;
  const lines = [
    `<b>${escapeHtml(v.market)} vault by ${who(v)}</b>${v.status === "WindingDown" ? "\nThe caller announced an exit; no new deposits." : v.status === "Closed" ? "\nClosed for good; followers can withdraw." : ""}`,
    "",
    v.valueUsd === null ? "Value: unavailable right now" : `Value: ${formatUsd(v.valueUsd)}`,
    v.sinceLaunch === null ? null : `Since launch: ${pct(v.sinceLaunch)} per share`,
    v.position ? `Position: ${escapeHtml(v.position)}` : null,
    `Caller's own money in it: ${(v.callerStake * 100).toFixed(1)}%`,
    v.followers === null ? null : `Followers: ${v.followers}`,
    "",
    "<b>Rules the program enforces</b>",
    `• At most ${bpsToMultiple(m.maxLeverageBps)} leverage after any trade`,
    `• Orders within ${bpsToPercent(m.priceBandBps)} of the mark`,
    `• Caller keeps at least ${bpsToPercent(m.minCallerStakeBps)} of the vault`,
    `• Caller earns ${bpsToPercent(m.profitShareBps)} of gains above the high-water mark`,
    `• Caller gives ${formatDuration(m.callerNoticeSecs)} notice before taking their stake out`,
    "• You can withdraw your share any time",
  ];
  return lines.filter((l) => l !== null).join("\n");
}

/** What a follower is told about one on-chain event, or null for events that don't warrant an alert. */
export type AlertEvent =
  | { name: "Traded"; side: number; units: number; avgPrice: number | null; markPrice: number; positionUnits: number }
  | { name: "ExitRequested"; unlockTs: number }
  | { name: "ExitCancelled" }
  | { name: "VaultClosed" }
  | { name: "StopTriggered"; markPrice: number; units: number; positionUnits: number };

export function alertText(e: AlertEvent, vault: { market: string; caller: string; callerName: string | null; address: string; symbol: string }, sandbox: boolean): string {
  const by = vault.callerName ? escapeHtml(vault.callerName) : `caller ${shortAddress(vault.caller)}`;
  const head = `<b>${escapeHtml(vault.market)} vault by ${by}</b>${sandbox ? " (sandbox)" : ""}`;
  const units = (n: number) => `${Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: 4 })} ${escapeHtml(vault.symbol)}`;
  switch (e.name) {
    case "Traded": {
      const pos = e.positionUnits === 0 ? "flat" : `${e.positionUnits > 0 ? "long" : "short"} ${units(e.positionUnits)}`;
      if (e.units === 0) return `${head}\nAn order didn't fill. Position unchanged: ${pos}.`;
      const verb = e.side === 0 ? "Bought" : "Sold";
      const price = e.avgPrice ? ` at ${formatUsd(e.avgPrice)}` : "";
      return `${head}\n${verb} ${units(e.units)}${price} (mark ${formatUsd(e.markPrice)}). Every follower got the same fill.\nPosition now: ${pos}.`;
    }
    case "ExitRequested":
      return `${head}\n⚠️ The caller announced an exit. From now the vault only reduces risk and takes no deposits. Their stake unlocks ${new Date(e.unlockTs * 1000).toUTCString().replace(/:\d\d GMT$/, " UTC")}. You can withdraw your share any time.`;
    case "ExitCancelled":
      return `${head}\nThe caller cancelled their exit. The vault trades normally again.`;
    case "VaultClosed":
      return `${head}\nThe vault is closed for good: no more trades or deposits. Withdraw your share whenever you like.`;
    case "StopTriggered": {
      const pos = e.positionUnits === 0 ? "flat" : `${e.positionUnits > 0 ? "long" : "short"} ${units(e.positionUnits)}`;
      return `${head}\n🛑 The stop-loss fired at ${formatUsd(e.markPrice)} and closed ${units(e.units)}. Every follower got the same fill.\nPosition now: ${pos}.`;
    }
  }
}

export const HELP = [
  "<b>Coattail</b> lets you follow a perps trader without handing them your money: one Phoenix order for the whole vault, so you get the caller's exact fill, and a Solana program enforces the rules.",
  "",
  "/vaults: list vaults with their performance",
  "/vault &lt;address&gt;: rules and numbers for one vault",
  "/ask &lt;address&gt; &lt;question&gt;: ask about a vault, answered from its on-chain data",
  "/alerts &lt;address&gt;: a message here when the caller trades, announces an exit or closes the vault",
  "",
  "You can also paste a vault link or address.",
].join("\n");

/** A Solana address in free text, a Coattail vault link, or a /start deep-link payload. */
export function findAddress(text: string): string | null {
  const m = text.match(/\/vault\/([1-9A-HJ-NP-Za-km-z]{32,44})/) ?? text.match(/\b([1-9A-HJ-NP-Za-km-z]{32,44})\b/);
  return m ? m[1] : null;
}

/** Parse "/cmd@BotName rest" into its parts. */
export function parseCommand(text: string): { cmd: string; rest: string } | null {
  const m = text.trim().match(/^\/([a-z_]+)(?:@\w+)?(?:\s+([\s\S]*))?$/i);
  return m ? { cmd: m[1].toLowerCase(), rest: (m[2] ?? "").trim() } : null;
}
