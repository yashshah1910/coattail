"use client";

import NumberFlow from "@number-flow/react";
import { useState } from "react";

import { marketParamsFor } from "@/config";
import { formatUsd } from "@/lib/format";
import { lotsToUnits, ticksToUsd, type LiveState } from "@/lib/phoenix";
import { navPerShareAfterFee, type Vault } from "@/lib/vault";
import { Panel, cx } from "./ui";

/**
 * "If SOL moves X%": what the open position does to the vault's value and to a holder's slice.
 * Plain arithmetic on the live position: equity change = position size x price change. Ignores
 * fees, funding and slippage, and says so.
 */
export function WhatIf({ vault, live, myShares }: { vault: Vault; live: LiveState | null; myShares: bigint | null }) {
  const [move, setMove] = useState(-10);
  const m = marketParamsFor(vault.phoenix.market);
  if (!live?.navKnown || !live.asset || live.totalShares === 0n) return null;

  const size = lotsToUnits(live.asset.baseLots, m);
  const mark = ticksToUsd(live.asset.markPriceTicks, m);
  const nav = Number(live.nav) / 1e6;
  const newMark = mark * (1 + move / 100);
  const newNav = Math.max(0, nav + size * (newMark - mark));
  const change = nav > 0 ? newNav / nav - 1 : 0;
  // Priced like a withdrawal: after the caller's profit share, so it matches the deposit box.
  const mine = myShares && myShares > 0n ? (Number(myShares) / 1e6) * navPerShareAfterFee(vault, live.nav, live.totalShares) : null;
  const mineAfter = mine !== null ? mine * (1 + change) : null;
  const wiped = newNav <= 0 && size !== 0;

  return (
    <Panel
      title={`If ${m.symbol} moves`}
      description="What the vault's open position does to its value, and to yours. Drag to try a price move."
    >
      {size === 0 ? (
        <p className="text-sm text-ink-2">The vault is flat right now, so a price move doesn&rsquo;t change its value. That changes when the caller opens a position.</p>
      ) : (
        <>
          <div className="flex items-center gap-4">
            <label htmlFor="whatif" className="shrink-0 text-sm text-ink-2">
              {m.symbol} price
            </label>
            <input
              id="whatif"
              type="range"
              min={-30}
              max={30}
              step={1}
              value={move}
              onChange={(e) => setMove(Number(e.target.value))}
              aria-valuetext={`${move > 0 ? "+" : ""}${move}%, ${formatUsd(newMark)}`}
              className="h-2 min-w-0 flex-1 cursor-pointer accent-[var(--accent)]"
            />
            <span className={cx("w-28 shrink-0 text-right tabular font-semibold", move > 0 ? "text-gain" : move < 0 ? "text-loss" : "text-ink")}>
              {move > 0 ? "+" : ""}
              {move}% <span className="font-normal text-ink-2">{formatUsd(newMark)}</span>
            </span>
          </div>

          <dl className="mt-5 grid gap-px overflow-hidden rounded-md border border-line bg-line text-sm sm:grid-cols-2">
            <div className="bg-sunken px-4 py-3">
              <dt className="text-ink-2">Vault value</dt>
              <dd className="mt-0.5 tabular text-lg font-semibold">
                <NumberFlow value={newNav} format={{ style: "currency", currency: "USD", maximumFractionDigits: 0 }} />{" "}
                <span className={cx("text-sm font-medium", change > 0 ? "text-gain" : change < 0 ? "text-loss" : "text-ink-2")}>
                  <NumberFlow value={change} format={{ style: "percent", maximumFractionDigits: 1, signDisplay: "exceptZero" }} />
                </span>
              </dd>
            </div>
            <div className="bg-sunken px-4 py-3">
              <dt className="text-ink-2">{mine !== null ? "Your share" : "A $1,000 deposit"}</dt>
              <dd className="mt-0.5 tabular text-lg font-semibold">
                <NumberFlow value={mineAfter ?? 1000 * (1 + change)} format={{ style: "currency", currency: "USD" }} />{" "}
                <span className="text-sm font-normal text-ink-2">from {formatUsd(mine ?? 1000)}</span>
              </dd>
            </div>
          </dl>
          <p className="mt-3 text-xs leading-relaxed text-ink-2">
            {wiped
              ? `At this price the position would have lost more than the vault holds; in practice Phoenix would liquidate it before then. `
              : `The vault is ${size > 0 ? "long" : "short"} ${Math.abs(size)} ${m.symbol}, so it moves about ${(Math.abs(size * mark) / nav).toFixed(1)}x as much as ${m.symbol} does. `}
            Ignores trading fees, funding and slippage. The caller can change the position at any time, within the rules.
          </p>
        </>
      )}
    </Panel>
  );
}
