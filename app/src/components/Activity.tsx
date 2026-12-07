import { marketParamsFor } from "@/config";
import type { EventRecord } from "@/lib/events";
import { formatNav, formatNumber, formatShares, formatUsd, formatUsdc, shortAddress, timeAgo } from "@/lib/format";
import { lotsToUnits, ticksToUsd } from "@/lib/phoenix";
import { explorerTxUrl } from "@/lib/tx";
import type { Vault } from "@/lib/vault";

function describe(r: EventRecord, v: Vault): { title: string; detail: string } | null {
  const e = r.event;
  const m = marketParamsFor(v.phoenix.market);
  switch (e.name) {
    case "Deposited":
      return {
        title: `${e.isCaller ? "Caller" : "Follower"} deposited ${formatUsdc(e.amount)}`,
        detail: `${shortAddress(e.owner)} received ${formatShares(e.shares)} shares`,
      };
    case "Withdrawn":
      return {
        title: `${e.isCaller ? "Caller" : "Follower"} withdrew ${formatUsdc(e.amount)}`,
        detail: `${shortAddress(e.owner)} redeemed ${formatShares(e.shares)} shares`,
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
      };
    }
    case "ProfitSharePaid":
      return {
        title: `Caller earned ${formatShares(e.feeShares)} shares of profit share`,
        detail: `New high-water mark ${formatNav(Number(e.highWaterMark) / 1e12)} USDC per share`,
      };
    case "ExitRequested":
      return {
        title: "Caller announced an exit",
        detail: `Caller can withdraw after ${new Date(Number(e.unlockTs) * 1000).toLocaleString()}`,
      };
    case "ExitCancelled":
      return { title: "Caller cancelled their exit", detail: "Vault is active again" };
  }
}

export function Activity({ events, vault, limit = 12 }: { events: EventRecord[]; vault: Vault; limit?: number }) {
  const rows = [...events].reverse().slice(0, limit);
  if (rows.length === 0) {
    return <p className="rounded-lg bg-sunken px-4 py-6 text-sm text-ink-2">No activity yet.</p>;
  }
  return (
    <ol className="divide-y divide-line">
      {rows.map((r, i) => {
        const d = describe(r, vault);
        if (!d) return null;
        return (
          <li key={`${r.signature}-${i}`} className="flex items-start justify-between gap-4 py-3">
            <div className="min-w-0">
              <p className="text-sm font-medium text-ink">{d.title}</p>
              <p className="mt-0.5 text-xs leading-relaxed text-ink-2">{d.detail}</p>
            </div>
            <a
              href={explorerTxUrl(r.signature)}
              target="_blank"
              rel="noreferrer"
              className="shrink-0 text-xs text-ink-2 underline decoration-line underline-offset-2 hover:text-ink"
            >
              {timeAgo(r.blockTime) || "View"}
            </a>
          </li>
        );
      })}
    </ol>
  );
}
