"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";

import { SNAPSHOT } from "@/lib/snapshot";
import { explorerTxUrl } from "@/lib/tx";
import { cx } from "./ui";

/**
 * The checks the Coattail program runs on every trade, in the order it runs them (see
 * programs/coattail/src/instructions/trade.rs). The final state always comes from the chain.
 */
export type RailStep = { key: string; label: React.ReactNode; detail?: React.ReactNode; errorName?: string };

export type RailState =
  | { phase: "idle" }
  | { phase: "running" }
  | { phase: "passed"; signature?: string }
  | { phase: "failed"; at: number; errorName: string; message: string };

const ease = [0.22, 1, 0.36, 1] as const;

export function ConstraintRail({ steps, state, title = "What the program checks on this order" }: { steps: RailStep[]; state: RailState; title?: string }) {
  const reduce = useReducedMotion();
  const statusOf = (i: number): "idle" | "running" | "pass" | "fail" | "skip" => {
    if (state.phase === "idle") return "idle";
    if (state.phase === "running") return "running";
    if (state.phase === "passed") return "pass";
    return i < state.at ? "pass" : i === state.at ? "fail" : "skip";
  };
  // Results ripple down the rail in program order.
  const delay = (i: number) => (reduce ? 0 : i * 0.07);

  return (
    <div className="rounded-md border border-line bg-sunken">
      <p className="border-b border-line px-4 py-2.5 text-sm text-ink-2">{title}</p>
      <ol className="relative px-4 py-3">
        {/* Rail */}
        <span aria-hidden className="absolute bottom-6 left-[1.6rem] top-6 w-px bg-line-strong" />
        {steps.map((s, i) => {
          const st = statusOf(i);
          return (
            <li key={s.key} className="relative flex items-start gap-3 py-1.5">
              <Dot status={st} index={i} delay={delay(i)} reduce={!!reduce} />
              <div className="min-w-0 pt-0.5">
                <p
                  className={cx(
                    "text-sm transition-colors duration-300",
                    st === "fail" ? "text-loss" : st === "skip" ? "text-ink-3" : "text-ink",
                  )}
                >
                  {s.label}
                </p>
                {s.detail ? <p className="text-xs tabular text-ink-2">{s.detail}</p> : null}
                <AnimatePresence>
                  {st === "fail" && state.phase === "failed" ? (
                    <motion.p
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      transition={{ duration: 0.25, ease, delay: delay(i) }}
                      className="mt-1 text-xs text-loss"
                    >
                      <span className="chain">{state.errorName}</span>: {state.message}
                    </motion.p>
                  ) : null}
                </AnimatePresence>
              </div>
            </li>
          );
        })}
      </ol>
      <AnimatePresence mode="wait">
        {state.phase === "passed" || state.phase === "failed" ? (
          <motion.div
            key={state.phase}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25, ease, delay: delay(steps.length) }}
            className={cx(
              "border-t px-4 py-3 text-sm",
              state.phase === "passed" ? "border-gain/25 text-gain" : "border-loss/25 text-loss",
            )}
          >
            {state.phase === "passed" ? (
              <>
                Settled. One fill for everyone in the vault.{" "}
                {state.signature && !SNAPSHOT ? (
                  <a className="underline underline-offset-2" href={explorerTxUrl(state.signature)} target="_blank" rel="noreferrer">
                    View transaction
                  </a>
                ) : null}
              </>
            ) : (
              <>Reverted. The whole transaction was undone and nothing changed on-chain.</>
            )}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

function Dot({
  status,
  index,
  delay,
  reduce,
}: {
  status: "idle" | "running" | "pass" | "fail" | "skip";
  index: number;
  delay: number;
  reduce: boolean;
}) {
  const ring =
    status === "pass"
      ? "border-gain bg-gain text-paper"
      : status === "fail"
        ? "border-loss bg-loss text-paper"
        : status === "running"
          ? "border-accent bg-sunken text-accent"
          : "border-line-strong bg-sunken text-ink-3";
  return (
    <motion.span
      aria-hidden
      className={cx("relative z-10 flex size-5 shrink-0 items-center justify-center rounded-full border transition-colors duration-200", ring)}
      style={{ transitionDelay: `${delay}s` }}
      animate={
        status === "running" && !reduce
          ? { scale: [1, 1.18, 1], transition: { duration: 0.9, repeat: Infinity, delay: index * 0.15 } }
          : status === "fail" && !reduce
            ? { x: [0, -3, 3, -2, 0], transition: { duration: 0.35, delay } }
            : { scale: 1, x: 0 }
      }
    >
      {status === "pass" ? (
        <motion.svg viewBox="0 0 12 12" className="size-3">
          <motion.path
            d="M2.5 6.2 5 8.5l4.5-5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            initial={{ pathLength: reduce ? 1 : 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: 0.25, delay }}
          />
        </motion.svg>
      ) : status === "fail" ? (
        <svg viewBox="0 0 12 12" className="size-3">
          <path d="M3.5 3.5l5 5M8.5 3.5l-5 5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      ) : (
        <span className="tabular text-[0.625rem] leading-none">{index + 1}</span>
      )}
    </motion.span>
  );
}
