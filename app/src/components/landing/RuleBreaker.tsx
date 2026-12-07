"use client";

import { useInView, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";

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
  { key: "budget", label: "New risk: fills away from the mark cost at most 0.5% of the vault over 24 hours", detail: "Used $6 of $25 in the last 24 hours" },
  { key: "month", label: "Every trade: fills away from the mark hand others at most 2% of the vault over 30 days", detail: "$31 of $100 in the last 30 days" },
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
    key: "drain",
    label: "Trade against your own orders all day",
    order: "Caller's 8th round trip at the band edge today",
    fail: { at: 5, errorName: "TradeBudgetExceeded", message: "This trade would push what fills away from the mark cost the vault in the last 24 hours past its limit" },
  },
  {
    key: "month",
    label: "Do it a little every day",
    order: "Caller closes against their own bids, 3rd day running",
    fail: { at: 6, errorName: "MonthlyBudgetExceeded", message: "This trade would push what fills away from the mark handed to counterparties in the last 30 days past 2% of the vault" },
  },
  {
    key: "signer",
    label: "Someone else trades the vault",
    order: "A stranger signs the order",
    fail: { at: 0, errorName: "NotCaller", message: "Only the vault's caller can do this" },
  },
];

export function RuleBreaker() {
  const reduce = useReducedMotion();
  const [picked, setPicked] = useState<Attempt | null>(null);
  const [state, setState] = useState<RailState>({ phase: "idle" });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const section = useRef<HTMLElement>(null);
  const rail = useRef<HTMLDivElement>(null);
  const inView = useInView(section, { once: true, margin: "-200px" });
  const touched = useRef(false);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const run = useCallback((a: Attempt) => {
    if (timer.current) clearTimeout(timer.current);
    setPicked(a);
    setState({ phase: "running" });
    timer.current = setTimeout(() => {
      setState(a.fail ? { phase: "failed", ...a.fail } : { phase: "passed" });
    }, 900);
  }, []);

  // Show what the rows do: the first time the section is on screen, run the fair trade once (a pass, not an error).
  useEffect(() => {
    if (!inView || touched.current) return;
    const t = setTimeout(() => {
      if (!touched.current) run(ATTEMPTS[0]);
    }, 500);
    return () => clearTimeout(t);
  }, [inView, run]);

  const pick = (a: Attempt) => {
    touched.current = true;
    run(a);
    // On narrow screens the checks sit below the list; bring them into view so the result is seen.
    // Wait two frames so the row's new label has laid out; a layout change mid-scroll cancels it.
    if (!window.matchMedia("(max-width: 1023px)").matches) return;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const el = rail.current;
        if (!el) return;
        const r = el.getBoundingClientRect();
        if (r.top < 0 || r.bottom > window.innerHeight) el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
      }),
    );
  };

  return (
    <section
      ref={section}
      aria-labelledby="break-title"
      className="mt-24 grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,28rem)] lg:items-start"
    >
      <div>
        <h2 id="break-title" className="text-3xl font-semibold sm:text-4xl">
          Try to break the rules.
        </h2>
        <p className="mt-4 max-w-[46ch] text-[1.0625rem] leading-relaxed text-ink-2">
          Every trade runs through the same checks inside one Solana transaction. If any check fails, the whole
          transaction is undone, including a Phoenix fill that already happened.
        </p>
        <p className="mt-8 text-sm text-ink-2">Run one of these and see where the program stops it.</p>
        <ul className="mt-3 grid gap-2" aria-label="Attempts">
          {ATTEMPTS.map((a) => {
            const on = picked?.key === a.key;
            const outcome = on && state.phase !== "idle" ? state : null;
            return (
              <li key={a.key}>
                <button
                  type="button"
                  onClick={() => pick(a)}
                  aria-pressed={on}
                  className={cx(
                    "group flex w-full cursor-pointer items-center justify-between gap-4 rounded-md border px-4 py-3 text-left transition-[background-color,border-color,transform] duration-150 active:scale-[0.99]",
                    on ? "border-accent bg-accent-soft" : "border-line hover:border-line-strong hover:bg-surface",
                  )}
                >
                  <span className="min-w-0">
                    <span className="block font-medium text-ink">{a.label}</span>
                    <span className="block text-sm text-ink-2">{a.order}</span>
                  </span>
                  <Outcome state={outcome} />
                </button>
              </li>
            );
          })}
        </ul>
      </div>
      <div ref={rail} className="scroll-mt-24 lg:sticky lg:top-24">
        <ConstraintRail
          steps={STEPS}
          state={state}
          title={picked ? `Simulated: ${picked.order.charAt(0).toLowerCase()}${picked.order.slice(1)}` : "Run an attempt to see the checks"}
        />
        <p className="mt-3 text-xs leading-relaxed text-ink-2">
          A simulation of the program&rsquo;s checks with example numbers. The same rail runs against real
          transactions in the caller console.
        </p>
      </div>
    </section>
  );
}

/** Right side of a row: a Run control, then the result of that run. */
function Outcome({ state }: { state: RailState | null }) {
  if (state?.phase === "running") {
    return (
      <span className="flex shrink-0 items-center gap-2 text-xs text-ink-2">
        <span aria-hidden className="size-3 animate-spin rounded-full border-2 border-accent border-t-transparent" />
        Checking
      </span>
    );
  }
  if (state?.phase === "passed") return <span className="shrink-0 rounded-full bg-gain-soft px-2.5 py-1 text-xs font-medium text-gain">Passed</span>;
  if (state?.phase === "failed") {
    return <span className="shrink-0 rounded-full bg-loss-soft px-2.5 py-1 text-xs font-medium text-loss">Stopped at check {state.at + 1}</span>;
  }
  return (
    <span className="flex shrink-0 items-center gap-1.5 rounded-full border border-line-strong py-1 pl-2 pr-3 text-xs font-medium text-ink transition-colors duration-150 group-hover:border-accent group-hover:bg-accent-fill group-hover:text-on-accent">
      <svg aria-hidden viewBox="0 0 12 12" className="size-3">
        <path d="M3.5 2.2v7.6L9.6 6z" fill="currentColor" />
      </svg>
      Run
    </span>
  );
}
