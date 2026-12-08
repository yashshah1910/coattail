"use client";

import { AnimatePresence, motion } from "motion/react";

import { SANDBOX_KEEPER, marketParamsFor } from "@/config";
import type { EventRecord } from "@/lib/events";
import { formatNav, formatNumber, formatShares, formatUsd, formatUsdc, shortAddress, timeAgo } from "@/lib/format";
import { lotsToUnits, ticksToUsd } from "@/lib/phoenix";
import { SNAPSHOT } from "@/lib/snapshot";
import { explorerTxUrl } from "@/lib/tx";
import type { Vault } from "@/lib/vault";

type Kind = "buy" | "sell" | "in" | "out" | "fee" | "exit";

function describe(r: EventRecord, v: Vault): { title: string; detail: string; kind: Kind } | null {
  const e = r.event;
  const m = marketParamsFor(v.phoenix.market);
  switch (e.name) {
    case "Deposited":
      return {
        title: `${e.isCaller ? "Caller" : "Follower"} deposited ${formatUsdc(e.amount)}`,
        detail: `${shortAddress(e.owner)} received ${formatShares(e.shares)} shares`,
        kind: "in",
      };
    case "Withdrawn":
      return {
        title: `${e.isCaller ? "Caller" : "Follower"} withdrew ${formatUsdc(e.amount)}`,
        detail: `${shortAddress(e.owner)} redeemed ${formatShares(e.shares)} shares`,
        kind: "out",
      };
    case "Traded": {
      const filled = lotsToUnits(e.filledBaseLots, m);
      const avg = e.filledBaseLots > 0n ? Number(e.filledQuoteLots) / 1e6 / filled : 0;
      const side = e.side === 0 ? "Bought" : "Sold";
      return {
        title:
          filled > 0
            ? `${side} ${formatNumber(filled, 4)} ${m.symbol} at ${formatUsd(avg)}`
            : `${side === "Bought" ? "Buy" : "Sell"} order for ${formatNumber(lotsToUnits(e.requestedBaseLots, m), 4)} ${m.symbol} did not fill`,
        detail: `Limit ${formatUsd(ticksToUsd(e.limitPriceTicks, m))}, mark ${formatUsd(ticksToUsd(e.markPriceTicks, m))}. Position after: ${formatNumber(lotsToUnits(e.positionBaseLots, m), 4)} ${m.symbol}`,
        kind: e.side === 0 ? "buy" : "sell",
      };
    }
    case "ProfitSharePaid":
      return {
        title: `Caller earned ${formatShares(e.feeShares)} shares of profit share`,
        detail: `New high-water mark ${formatNav(Number(e.highWaterMark) / 1e12)} USDC per share`,
        kind: "fee",
      };
    case "ExitRequested":
      return {
        title: "Caller announced an exit",
        detail: `Caller can withdraw after ${new Date(Number(e.unlockTs) * 1000).toLocaleString()}`,
        kind: "exit",
      };
    case "ExitCancelled":
      return { title: "Caller cancelled their exit", detail: "Vault is active again", kind: "exit" };
    case "VaultClosed":
      return { title: "Vault closed for good", detail: "No more trades or deposits; followers can still withdraw", kind: "exit" };
    case "StopSet":
      return e.triggerPriceTicks === 0n
        ? { title: "Caller removed the stop-loss", detail: "No stop on the position", kind: "exit" }
        : {
            title: `Caller set a stop-loss at ${formatUsd(ticksToUsd(e.triggerPriceTicks, m))}`,
            detail: `Closes the ${e.below ? "long" : "short"} once ${m.symbol} ${e.below ? "falls" : "rises"} to it; anyone can fire it`,
            kind: "exit",
          };
    case "StopTriggered":
      return {
        title: `Stop-loss fired at ${formatUsd(ticksToUsd(e.markPriceTicks, m))}`,
        detail: `Closed ${formatNumber(lotsToUnits(e.filledBaseLots, m), 4)} ${m.symbol}, sent by ${e.keeper.equals(SANDBOX_KEEPER) ? "Coattail's keeper" : shortAddress(e.keeper)}. Position after: ${formatNumber(lotsToUnits(e.positionBaseLots, m), 4)} ${m.symbol}`,
        kind: "exit",
      };
  }
}

const MARK: Record<Kind, string> = {
  buy: "bg-gain",
  sell: "bg-loss",
  in: "bg-ink-2",
  out: "bg-ink-3",
  fee: "bg-accent",
  exit: "bg-caution",
};

export function Activity({ events, vault, limit = 12 }: { events: EventRecord[]; vault: Vault; limit?: number }) {
  const rows = [...events].reverse().slice(0, limit);
  if (rows.length === 0) {
    return <p className="rounded-md border border-dashed border-line-strong px-4 py-6 text-sm text-ink-2">No activity yet.</p>;
  }
  return (
    <ol className="border-t border-line">
      <AnimatePresence initial={false}>
        {rows.map((r, i) => {
          const d = describe(r, vault);
          if (!d) return null;
          return (
            <motion.li
              key={`${r.signature}-${r.event.name}-${i === 0 ? "top" : i}`}
              layout
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
              className="grid grid-cols-[0.375rem_minmax(0,1fr)_auto] items-start gap-3 border-b border-line py-3 last:border-b-0"
            >
              <span aria-hidden className={`mt-1.5 h-3 w-1 rounded-sm ${MARK[d.kind]}`} />
              <div className="min-w-0">
                <p className="text-sm font-medium tabular text-ink">{d.title}</p>
                <p className="mt-0.5 text-xs leading-relaxed tabular text-ink-2">{d.detail}</p>
              </div>
              <a
                // Fork and sandbox transactions aren't on a public explorer.
                href={SNAPSHOT ? undefined : explorerTxUrl(r.signature)}
                target="_blank"
                rel="noreferrer"
                className="shrink-0 text-right text-xs text-ink-2 hover:text-ink"
              >
                <span className="block">{timeAgo(r.blockTime) || "View"}</span>
                <span className="chain block text-ink-3">{shortAddress(r.signature, 4)}</span>
              </a>
            </motion.li>
          );
        })}
      </AnimatePresence>
    </ol>
  );
}
