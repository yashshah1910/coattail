"use client";

import { useEffect, useRef, useState } from "react";

import { ConstraintRail, type RailState, type RailStep } from "../ConstraintRail";
import { cx } from "../ui";

/**
 * "Try to break the rules": the same checks the program runs on every trade (trade.rs), simulated
 * here so visitors can see exactly where each attempt is stopped. Error names are the program's.
 */

const STEPS: RailStep[] = [
  { key: "caller", label: "Signer is this vault's caller" },
  { key: "market", label: "Market is SOL-PERP, the only one this vault may trade" },
  { key: "band", label: "Limit price within 1% of the mark, read before the order", detail: "Mark $62.00, allowed $61.38 to $62.62" },
  { key: "fill", label: "Phoenix fills one order for the whole vault, or cancels it" },
  { key: "leverage", label: "Leverage after the fill is at most 3x", detail: "Vault equity $5,000" },
];

type Attempt = {
  key: string;
  label: string;
  order: string;
  fail?: { at: number; errorName: string; message: string };
};

const ATTEMPTS: Attempt[] = [
  {
    key: "fair",
    label: "A fair trade",
    order: "Caller buys 40 SOL, limit $62.20",
  },
  {
    key: "lev",
    label: "Go 4x leveraged",
    order: "Caller buys 320 SOL, limit $62.20",
    fail: { at: 4, errorName: "LeverageTooHigh", message: "Trade would exceed the vault's leverage cap" },
  },
  {
    key: "band",
    label: "Buy 3% above the mark",
    order: "Caller buys 40 SOL, limit $63.86",
    fail: { at: 2, errorName: "OutsidePriceBand", message: "Order price is outside the allowed band around the mark price" },
  },
  {
    key: "market",
    label: "Trade a thin market instead",
    order: "Caller buys a small-cap perp",
    fail: { at: 1, errorName: "MarketNotAllowed", message: "Market is not allowed by this vault's mandate" },
  },
  {
    key: "signer",
    label: "Someone else trades the vault",
    order: "A stranger signs the order",
    fail: { at: 0, errorName: "NotCaller", message: "Only the vault's caller can do this" },
  },
];

export function RuleBreaker() {
  const [picked, setPicked] = useState<Attempt | null>(null);
  const [state, setState] = useState<RailState>({ phase: "idle" });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const run = (a: Attempt) => {
    if (timer.current) clearTimeout(timer.current);
    setPicked(a);
    setState({ phase: "running" });
    timer.current = setTimeout(() => {
      setState(a.fail ? { phase: "failed", ...a.fail } : { phase: "passed" });
    }, 900);
  };

  return (
    <section aria-labelledby="break-title" className="mt-24 grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,28rem)] lg:items-start">
      <div>
        <h2 id="break-title" className="text-3xl font-semibold sm:text-4xl">
          Try to break the rules.
        </h2>
        <p className="mt-4 max-w-[46ch] text-[1.0625rem] leading-relaxed text-ink-2">
          Every trade runs through the same checks inside one Solana transaction. If any check fails, the whole
          transaction is undone, including a Phoenix fill that already happened. Pick something a bad caller might try.
        </p>
        <ul className="mt-8 grid gap-2" aria-label="Attempts">
          {ATTEMPTS.map((a) => {
            const on = picked?.key === a.key;
            return (
              <li key={a.key}>
                <button
                  type="button"
                  onClick={() => run(a)}
                  aria-pressed={on}
                  className={cx(
                    "flex w-full items-center justify-between gap-4 rounded-md border px-4 py-3 text-left transition-colors",
                    on ? "border-accent bg-accent-soft" : "border-line hover:border-line-strong hover:bg-surface",
                  )}
                >
                  <span>
                    <span className="block font-medium text-ink">{a.label}</span>
                    <span className="block text-sm text-ink-2">{a.order}</span>
                  </span>
                  <span className={cx("shrink-0 text-xs", a.fail ? "text-ink-3" : "text-gain")}>
                    {a.fail ? "Try it" : "Should pass"}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
      <div className="lg:sticky lg:top-24">
        <ConstraintRail
          steps={STEPS}
          state={state}
          title={picked ? `Simulated: ${picked.order.charAt(0).toLowerCase()}${picked.order.slice(1)}` : "Pick an attempt to run the checks"}
        />
        <p className="mt-3 text-xs leading-relaxed text-ink-3">
          A simulation of the program&rsquo;s checks with example numbers. The same rail runs against real
          transactions in the caller console.
        </p>
      </div>
    </section>
  );
}
