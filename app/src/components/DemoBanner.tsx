"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";

import { IS_MAINNET, MAINNET_SITE, SANDBOX_SITE } from "@/config";
import { EASE_OUT } from "@/lib/motion";
import { SANDBOX_EVENT, movePrice, resetSandbox, sandboxTxs, skipTime } from "@/lib/sandboxClient";
import { SNAPSHOT } from "@/lib/snapshot";

/**
 * Shown on every page of the hosted demo. Deposits, trades and withdrawals run the real Coattail and
 * Phoenix programs against a copy of a mainnet fork's state, for this browser only.
 */
export function DemoBanner() {
  const [count, setCount] = useState(0);
  const [moving, setMoving] = useState(false);
  const [moveError, setMoveError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const run = async (f: () => Promise<string | null>) => {
    setMoving(true);
    setMoveError(null);
    setNote(null);
    const err = await f();
    setMoving(false);
    setMoveError(err);
  };
  const move = (bps: number) =>
    run(async () => {
      const r = await movePrice(bps);
      if (r.stopFired) setNote("SOL reached a vault's stop, and Coattail's keeper fired it: the position is closed.");
      return r.error;
    });
  useEffect(() => {
    if (!SNAPSHOT) return;
    const update = () => setCount(sandboxTxs().length);
    update();
    window.addEventListener(SANDBOX_EVENT, update);
    window.addEventListener("storage", update);
    return () => {
      window.removeEventListener(SANDBOX_EVENT, update);
      window.removeEventListener("storage", update);
    };
  }, []);
  if (IS_MAINNET) return <MainnetBanner />;
  if (!SNAPSHOT) return null;
  return (
    <div className="border-b border-caution/30 bg-caution-soft">
      <p className="mx-auto max-w-6xl px-4 py-2 text-sm leading-relaxed text-ink sm:px-6">
        <span className="font-medium text-caution">Sandbox demo.</span>{" "}
        <span className="hidden sm:inline">
          Deposits, trades and withdrawals run the real Coattail and Phoenix programs against a copy of a Solana mainnet fork, in
          this browser only. The callers and their four weeks of history are made-up demo data.{" "}
        </span>
        <span className="sm:hidden">Real programs, made-up callers, this browser only. </span>
        <a className="font-medium underline underline-offset-2" href={MAINNET_SITE}>
          Go to mainnet
        </a>
        {" · "}
        <a className="font-medium underline underline-offset-2" href="/tour">
          Take the five-minute tour
        </a>
        , or try it as the{" "}
        {/* Full page loads on purpose: switching demo wallet reconnects the wallet provider. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a className="font-medium underline underline-offset-2" href="/vault/EK3WdEeSpW13L1UdS6nSgZ8TB3N69dV7RbtjA5C7Hkgx?as=follower">
          follower
        </a>{" "}
        or the{" "}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a className="font-medium underline underline-offset-2" href="/vault/EK3WdEeSpW13L1UdS6nSgZ8TB3N69dV7RbtjA5C7Hkgx/caller?as=caller">
          caller
        </a>
        .
        {" "}
        <span className="whitespace-nowrap">
          Move SOL:{" "}
          {[-500, 500].map((bps) => (
            <button
              key={bps}
              type="button"
              disabled={moving}
              onClick={() => move(bps)}
              className="ml-1 rounded border border-caution/40 px-1.5 font-medium tabular hover:bg-caution/10 disabled:opacity-50"
              title="Phoenix's oracles report the new price and the market makers move their quotes with it"
              aria-label={bps > 0 ? "Move SOL up 5%" : "Move SOL down 5%"}
            >
              {bps > 0 ? "+5%" : "−5%"}
            </button>
          ))}
          <button
            type="button"
            disabled={moving}
            onClick={() => run(() => skipTime(86_400))}
            className="ml-2 rounded border border-caution/40 px-1.5 font-medium tabular hover:bg-caution/10 disabled:opacity-50"
            title="Move the sandbox's clock a day ahead: notice periods end and the 24-hour cost cap rolls over"
          >
            +24h
          </button>
        </span>
        {moveError ? <span className="ml-2 text-loss">{moveError}</span> : null}
        <AnimatePresence>
          {note ? (
            // The stop firing without the caller is the demo's big moment: it pops in as a badge.
            <motion.span
              key={note}
              role="status"
              className="ml-2 inline-flex items-center gap-1.5 rounded-full border border-gain/30 bg-gain-soft px-2.5 py-0.5 font-medium text-gain"
              initial={{ opacity: 0, scale: 0.96, y: -2 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.98 }}
              transition={{ duration: 0.3, ease: EASE_OUT }}
            >
              <motion.span
                aria-hidden
                className="size-1.5 rounded-full bg-gain"
                animate={{ opacity: [1, 0.35, 1] }}
                transition={{ duration: 1.6, repeat: 3, ease: "easeInOut" }}
              />
              {note}
            </motion.span>
          ) : null}
        </AnimatePresence>
        {count > 0 ? (
          <>
            {" "}
            {count} change{count === 1 ? "" : "s"} in your sandbox.{" "}
            <button
              type="button"
              onClick={() => {
                resetSandbox();
                window.location.reload();
              }}
              className="font-medium underline underline-offset-2"
            >
              Start over
            </button>
          </>
        ) : null}
      </p>
    </div>
  );
}

/** Mainnet: real funds, so the banner says so and offers the risk-free sandbox. */
function MainnetBanner() {
  return (
    <div className="border-b border-line bg-sunken">
      <p className="mx-auto max-w-6xl px-4 py-2 text-center text-sm leading-relaxed text-ink text-balance sm:px-6">
        <span className="font-medium">Mainnet beta.</span>{" "}
        <span className="text-ink-2">
          Real funds. Each vault can take at most 10x its caller&rsquo;s own stake.
        </span>{" "}
        <a className="font-medium text-accent-strong underline underline-offset-2" href={SANDBOX_SITE}>
          Try everything risk-free in the sandbox
        </a>
        {" · "}
        <a className="font-medium underline underline-offset-2" href={`${SANDBOX_SITE}/tour`}>
          Five-minute tour
        </a>
      </p>
    </div>
  );
}
