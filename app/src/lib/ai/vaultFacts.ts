/**
 * A plain-text snapshot of one vault, read from the chain on the server, for the vault assistant.
 * Everything the assistant may cite comes from here; nothing is taken from the browser except
 * the vault address and, optionally, the asking wallet's public address.
 */
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { Connection, PublicKey } from "@solana/web3.js";

import { RPC_URL, marketLabel, marketParamsFor } from "@/config";
import { fetchVaultEvents, type EventRecord } from "@/lib/events";
import { bpsToPercent, formatDuration, formatUsd } from "@/lib/format";
import { loadMarket } from "@/lib/markets";
import { fetchLiveState, lotsToUnits, ticksToUsd } from "@/lib/phoenix";
import { followerCount, holderFlows, holderPnl } from "@/lib/positions";
import { callerStakeFraction, capacityUsed, fetchVault, highWaterMark, remainingCapacityShares } from "@/lib/vault";

const pct = (f: number, d = 2) => `${(f * 100).toFixed(d)}%`;

function describeEvent(r: EventRecord, symbol: string, m: ReturnType<typeof marketParamsFor>): string | null {
  const e = r.event;
  const when = r.blockTime ? new Date(r.blockTime * 1000).toISOString() : `slot ${r.slot}`;
  switch (e.name) {
    case "Deposited":
      return `${when}: ${e.isCaller ? "caller" : "a follower"} deposited ${formatUsd(Number(e.amount) / 1e6)}`;
    case "Withdrawn":
      return `${when}: ${e.isCaller ? "caller" : "a follower"} withdrew ${formatUsd(Number(e.amount) / 1e6)}`;
    case "Traded": {
      const size = lotsToUnits(e.filledBaseLots, m);
      const pos = lotsToUnits(e.positionBaseLots, m);
      const avg = size > 0 ? Number(e.filledQuoteLots) / 1e6 / size : 0;
      return `${when}: ${e.side === 0 ? "bought" : "sold"} ${size} ${symbol}${avg ? ` at about ${formatUsd(avg)}` : ""}; position after: ${pos} ${symbol}; equity after ${formatUsd(Number(e.equity) / 1e6)}`;
    }
    case "ProfitSharePaid":
      return `${when}: caller's profit share was paid in new shares`;
    case "ExitRequested":
      return `${when}: caller announced an exit`;
    case "ExitCancelled":
      return `${when}: caller cancelled their exit`;
    case "VaultClosed":
      return `${when}: the vault was closed for good`;
    case "StopSet":
      return e.triggerPriceTicks === 0n
        ? `${when}: caller removed the stop-loss`
        : `${when}: caller set a stop-loss at ${formatUsd(ticksToUsd(e.triggerPriceTicks, m))} (closes the ${e.below ? "long" : "short"}; anyone can fire it once reached)`;
    case "StopTriggered":
      return `${when}: the stop-loss fired at ${formatUsd(ticksToUsd(e.markPriceTicks, m))}, closing ${lotsToUnits(e.filledBaseLots, m)} ${symbol}; position after: ${lotsToUnits(e.positionBaseLots, m)} ${symbol}`;
  }
}

export async function vaultFacts(address: PublicKey, wallet: PublicKey | null, sandbox: string[] | null = null): Promise<string | null> {
  const connection = new Connection(RPC_URL, {
    commitment: "confirmed",
    // Hosted demo: read through the visitor's sandbox session (see lib/server/sandbox.ts).
    ...(sandbox?.length
      ? { fetch: (url: string | URL | Request, init?: RequestInit) => fetch(url, { ...init, body: JSON.stringify({ sandbox, call: JSON.parse(String(init?.body ?? "null")) }) }) }
      : {}),
  });
  const vault = await fetchVault(connection, address);
  if (!vault) return null;
  await loadMarket(connection, vault.phoenix.market);
  const m = marketParamsFor(vault.phoenix.market);
  const [live, events] = await Promise.all([
    fetchLiveState(connection, vault).catch(() => null),
    fetchVaultEvents(connection, address).catch(() => [] as EventRecord[]),
  ]);

  const md = vault.mandate;
  const lines: string[] = [];
  lines.push(`Vault ${address.toBase58()} on ${marketLabel(vault.phoenix.market)} (Phoenix perpetual futures).`);
  lines.push(
    `Status: ${vault.status === "Active" ? "active, taking deposits" : vault.status === "Closed" ? "closed for good after the caller's exit: flat, no trading, no deposits; followers withdraw whenever they like" : "winding down: the caller announced an exit; reduce-only trading, no new deposits"}.`,
  );
  if (vault.status === "WindingDown") {
    lines.push(`Caller may withdraw after ${new Date(Number(vault.callerUnlockTs) * 1000).toISOString()}.`);
  }
  lines.push(`Caller wallet: ${vault.caller.toBase58()}.`);
  lines.push(
    `Mandate (fixed forever): max leverage ${md.maxLeverageBps / 10_000}x; limit price within ±${bpsToPercent(md.priceBandBps)} of the mark taken before each order; caller keeps at least ${bpsToPercent(md.minCallerStakeBps)} of shares (vault capped at ${10_000 / md.minCallerStakeBps}x the caller's stake); caller profit share ${bpsToPercent(md.profitShareBps)} of gains above the high-water mark; caller exit notice ${formatDuration(Number(md.callerNoticeSecs))}.`,
  );
  lines.push(`High-water mark: ${highWaterMark(vault).toFixed(4)} USDC per share.`);

  if (live) {
    if (!live.navKnown) lines.push(`Vault value: unavailable right now (Phoenix data could not be read${live.phoenixError ? `: ${live.phoenixError}` : ""}).`);
    else {
      lines.push(`Vault value (NAV): ${formatUsd(Number(live.nav) / 1e6)}; NAV per share ${live.navPerShare.toFixed(4)} USDC; since launch ${pct(live.navPerShare - 1)} (shares started at 1.0000).`);
    }
    lines.push(`Caller owns ${pct(callerStakeFraction(vault, live.followerSupply), 1)} of shares; capacity used ${pct(capacityUsed(vault, live.followerSupply), 1)}.`);
    const roomUsd = (Number(remainingCapacityShares(vault, live.followerSupply)) / 1e6) * live.navPerShare;
    lines.push(vault.status === "Active" ? `Room left for follower deposits: about ${formatUsd(roomUsd)}.` : "No room for deposits: winding down.");
    if (live.asset && live.margin) {
      const size = lotsToUnits(live.asset.baseLots, m);
      const mark = ticksToUsd(live.asset.markPriceTicks, m);
      const equity = Number(live.margin.equity) / 1e6;
      const notional = Math.abs(size) * mark;
      lines.push(
        size === 0
          ? `Open position: none (flat). Mark price ${formatUsd(mark)}.`
          : `Open position: ${size > 0 ? "long" : "short"} ${Math.abs(size)} ${m.symbol} at mark ${formatUsd(mark)}, worth ${formatUsd(notional)}; leverage ${(equity > 0 ? notional / equity : 0).toFixed(2)}x; unrealized profit and loss ${formatUsd(Number(live.margin.unrealizedPnl) / 1e6)}.`,
      );
      // Scenario numbers computed here, so the assistant quotes them instead of doing arithmetic.
      if (size !== 0 && equity > 0) {
        const rows = [-20, -10, -5, 5, 10, 20].map((movePct) => {
          const newMark = mark * (1 + movePct / 100);
          const newEquity = equity + size * (newMark - mark);
          const lev = newEquity > 0 ? (Math.abs(size) * newMark) / newEquity : Infinity;
          return `${m.symbol} ${movePct > 0 ? "+" : ""}${movePct}% (to ${formatUsd(newMark)}): vault value ${formatUsd(newEquity)} (${pct(newEquity / equity - 1)}), leverage ${Number.isFinite(lev) ? `${lev.toFixed(2)}x` : "n/a (equity gone)"}, a $1,000 stake becomes ${formatUsd((1_000 * newEquity) / equity)}`;
        });
        lines.push(`Price scenarios for the current position (computed by the app; ignores fees, funding, slippage and profit share):\n- ${rows.join("\n- ")}`);
      }
    }
  }
  lines.push(`Followers currently holding shares: ${followerCount(events, vault.caller)}.`);

  if (wallet && live?.navKnown) {
    const ata = getAssociatedTokenAddressSync(vault.shareMint, wallet, true);
    const info = await connection.getAccountInfo(ata).catch(() => null);
    const tokenShares = info && info.data.length >= 72 ? info.data.readBigUInt64LE(64) : 0n;
    const isCaller = wallet.equals(vault.caller);
    const shares = tokenShares + (isCaller ? vault.callerShares : 0n);
    if (shares > 0n) {
      const p = holderPnl(holderFlows(events, wallet), shares, live.navPerShare);
      lines.push(
        `The person asking${isCaller ? " is this vault's caller and" : ""} holds ${pct(Number(shares) / Number(live.totalShares), 1)} of the vault, worth ${formatUsd(p.value)}; deposited ${formatUsd(p.deposited)} in total; profit and loss ${formatUsd(p.pnl)}${p.pnlFraction !== null ? ` (${pct(p.pnlFraction)})` : ""}.`,
      );
    } else {
      lines.push(`The person asking has no shares in this vault${isCaller ? " (they are its caller, with no stake yet)" : ""}.`);
    }
  }

  const recent = events.slice(-12).map((r) => describeEvent(r, m.symbol, m)).filter(Boolean);
  lines.push(recent.length ? `Recent activity, oldest first:\n- ${recent.join("\n- ")}` : "No activity yet.");
  return lines.join("\n");
}
