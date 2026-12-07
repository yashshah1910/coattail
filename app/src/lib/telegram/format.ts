/**
 * Message text for the Telegram bot. Pure functions, so the wording is testable without Telegram.
 * Messages use Telegram's HTML parse mode; everything that came from the chain or a profile is escaped.
 */
import { bpsToMultiple, bpsToPercent, formatDuration, formatUsd, shortAddress } from "@/lib/format";

export type VaultSummary = {
  address: string;
  market: string;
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
  return v.callerName ? escapeHtml(v.callerName) : `caller ${shortAddress(v.address)}`;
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

export const HELP = [
  "<b>Coattail</b> lets you follow a perps trader without handing them your money: one Phoenix order for the whole vault, so you get the caller's exact fill, and a Solana program enforces the rules.",
  "",
  "/vaults: list vaults with their performance",
  "/vault &lt;address&gt;: rules and numbers for one vault",
  "/ask &lt;address&gt; &lt;question&gt;: ask about a vault, answered from its on-chain data",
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
