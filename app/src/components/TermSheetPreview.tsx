"use client";

import { motion } from "motion/react";

import { formatDuration } from "@/lib/format";
import { MANDATE_LIMITS, type Mandate } from "@/lib/vault";
import { cx } from "./ui";

/**
 * Live preview of the clauses followers will read on the vault page. Values update as the caller
 * types; anything the program would reject is marked.
 */
export function TermSheetPreview({ mandate, market }: { mandate: Mandate; market: string }) {
  const L = MANDATE_LIMITS;
  const ok = (v: number, lo: number, hi: number) => Number.isInteger(v) && v >= lo && v <= hi;
  const lev = mandate.maxLeverageBps / 10_000;
  const band = mandate.priceBandBps / 100;
  const stake = mandate.minCallerStakeBps / 100;
  const fee = mandate.profitShareBps / 100;
  const notice = Number(mandate.callerNoticeSecs);
  const capX = mandate.minCallerStakeBps > 0 ? 10_000 / mandate.minCallerStakeBps : 0;

  const clauses: { text: string; value: string; valid: boolean }[] = [
    { text: `Trades ${market} on Phoenix only`, value: market, valid: true },
    { text: "Position never worth more than this multiple of equity", value: `${fmt(lev)}x`, valid: ok(mandate.maxLeverageBps, L.maxLeverageBps.min, L.maxLeverageBps.max) },
    { text: "Order limit within this distance of the mark", value: `±${fmt(band)}%`, valid: ok(mandate.priceBandBps, L.priceBandBps.min, L.priceBandBps.max) },
    {
      text: `You always own at least this much; vault capped at ${capX ? fmt(capX) : "–"}x your stake`,
      value: `${fmt(stake)}%`,
      valid: ok(mandate.minCallerStakeBps, L.minCallerStakeBps.min, L.minCallerStakeBps.max),
    },
    { text: "Notice before you can withdraw", value: notice >= 60 ? formatDuration(notice) : "too short", valid: notice >= L.callerNoticeSecs.min },
    { text: "Your share of gains above the high-water mark", value: `${fmt(fee)}%`, valid: ok(mandate.profitShareBps, L.profitShareBps.min, L.profitShareBps.max) },
    { text: "Followers withdraw whenever the market can take their slice; you can't stop them", value: "No lockup", valid: true },
    { text: "One order for everyone; same fill as you", value: "Same fill", valid: true },
    { text: "No admin instruction can change these rules or move deposits (the program stays upgradeable through a timelocked multisig during the beta, then the authority is removed)", value: "No admin", valid: true },
  ];

  return (
    <section aria-labelledby="ts-title" className="rounded-lg border border-line bg-surface">
      <div className="px-5 pt-5">
        <h2 id="ts-title" className="text-base font-semibold">
          What followers will see
        </h2>
        <p className="mt-1 text-sm text-ink-2">These clauses are fixed once the vault is created.</p>
      </div>
      <ol className="mt-3 border-t border-line">
        {clauses.map((c, i) => (
          <li key={i} className="grid grid-cols-[1.75rem_minmax(0,1fr)_auto] items-baseline gap-2 border-b border-line px-5 py-2.5 text-sm last:border-b-0">
            <span className="tabular text-xs text-ink-3">§{i + 1}</span>
            <span className={cx("leading-snug", c.valid ? "text-ink-2" : "text-loss")}>{c.text}</span>
            <motion.span
              key={c.value}
              initial={{ opacity: 0.3, y: -3 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2 }}
              className={cx("text-right font-semibold tabular", c.valid ? "text-ink" : "text-loss")}
            >
              {c.value}
            </motion.span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function fmt(n: number): string {
  if (!Number.isFinite(n)) return "–";
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}
