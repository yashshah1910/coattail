"use client";

import NumberFlow from "@number-flow/react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";

/**
 * The core guarantee, animated: one order from the vault's Phoenix account fills once, and that
 * single fill is split across every holder at the same price, in the same slot.
 */

type Holder = { who: string; share: number };
const HOLDERS: Holder[] = [
  { who: "Caller", share: 0.2 },
  { who: "Follower", share: 0.5 },
  { who: "Follower", share: 0.3 },
];

type Order = { side: "Buy" | "Sell"; size: number; limit: number; fill: number; slot: number };
const ORDERS: Order[] = [
  { side: "Buy", size: 20, limit: 62.4, fill: 62.38, slot: 478_569_240 },
  { side: "Sell", size: 20, limit: 65.8, fill: 65.97, slot: 478_571_912 },
];

const H = 264; // px, height of the tape
const ROW_Y = [44, 132, 220];
const TRUNK_END = 38; // % of the middle column where the order line forks

const usd = { style: "currency", currency: "USD", minimumFractionDigits: 2 } as const;
const sol = { minimumFractionDigits: 2, maximumFractionDigits: 2 } as const;

export function OneFill() {
  const reduce = useReducedMotion();
  const [i, setI] = useState(0);
  const [played, setStage] = useState<0 | 1 | 2 | 3>(0);
  // Reduced motion: show the finished split, no loop.
  const stage = reduce ? 3 : played;
  const order = ORDERS[i % ORDERS.length];

  useEffect(() => {
    if (reduce) return;
    const t = [
      setTimeout(() => setStage(0), 0), // new order arrives
      setTimeout(() => setStage(1), 350), // order line draws to the book
      setTimeout(() => setStage(2), 800), // fill printed
      setTimeout(() => setStage(3), 1000), // split to every holder at once
      setTimeout(() => setI((n) => n + 1), 5200),
    ];
    return () => t.forEach(clearTimeout);
  }, [i, reduce]);

  const split = stage >= 3;
  const sideTone = order.side === "Buy" ? "text-gain" : "text-loss";

  return (
    <figure className="relative">
      <div
        className="relative grid grid-cols-[6rem_minmax(0.75rem,1fr)_7.5rem] min-[360px]:grid-cols-[6.75rem_minmax(1.5rem,1fr)_8.25rem] sm:grid-cols-[10.5rem_minmax(4rem,1fr)_13rem]"
        style={{ height: H }}
        aria-hidden
      >
        {/* Order */}
        <div className="flex items-center">
          <AnimatePresence mode="wait">
            <motion.div
              key={i}
              initial={reduce ? false : { opacity: 0, x: -8 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -8 }}
              transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
              className="w-full rounded-md border border-line-strong bg-raised px-2.5 py-2.5 sm:px-3.5 sm:py-3"
            >
              <p className="text-sm text-ink-2">Vault order</p>
              <p className="mt-1 text-sm font-semibold tabular sm:text-lg">
                <span className={sideTone}>{order.side}</span> {order.size.toFixed(2)} SOL
              </p>
              <p className="mt-0.5 text-xs tabular text-ink-2 sm:text-sm">Limit ${order.limit.toFixed(2)}</p>
            </motion.div>
          </AnimatePresence>
        </div>

        {/* Order line and its split */}
        <div className="relative">
          <svg className="absolute inset-0 h-full w-full overflow-visible" viewBox={`0 0 100 ${H}`} preserveAspectRatio="none">
            <motion.path
              key={`trunk-${i}`}
              d={`M0 ${H / 2} H${TRUNK_END}`}
              fill="none"
              stroke="var(--accent)"
              strokeWidth={3}
              vectorEffect="non-scaling-stroke"
              initial={{ pathLength: reduce ? 1 : 0 }}
              animate={{ pathLength: stage >= 1 ? 1 : 0 }}
              transition={{ duration: 0.4, ease: "easeOut" }}
            />
            {ROW_Y.map((y, r) => (
              <motion.path
                key={`b-${i}-${r}`}
                d={`M${TRUNK_END} ${H / 2} C ${TRUNK_END + 30} ${H / 2}, ${100 - 30} ${y}, 100 ${y}`}
                fill="none"
                stroke="var(--accent)"
                strokeOpacity={0.9}
                strokeWidth={1 + HOLDERS[r].share * 6}
                vectorEffect="non-scaling-stroke"
                initial={{ pathLength: reduce ? 1 : 0 }}
                animate={{ pathLength: split ? 1 : 0 }}
                transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
              />
            ))}
          </svg>
          {/* Fill price, printed where the order meets the book */}
          <motion.div
            className="absolute -translate-x-1/2 -translate-y-1/2"
            style={{ left: `${TRUNK_END}%`, top: H / 2 }}
            initial={false}
            animate={{ opacity: stage >= 2 ? 1 : 0, scale: stage >= 2 ? 1 : 0.85 }}
            transition={{ duration: 0.2 }}
          >
            <span className="block whitespace-nowrap rounded bg-accent-fill px-1.5 py-0.5 text-[0.6875rem] font-semibold tabular text-on-accent sm:px-2 sm:py-1 sm:text-xs">
              <span className="hidden sm:inline">Filled </span>${order.fill.toFixed(2)}
            </span>
          </motion.div>
        </div>

        {/* Holders: same price, same slot, sizes pro rata */}
        <div className="relative">
          {HOLDERS.map((h, r) => (
            <div
              key={r}
              className="absolute inset-x-0 flex -translate-y-1/2 items-baseline justify-between gap-2 border-b border-line pb-2"
              style={{ top: ROW_Y[r] }}
            >
              <div className="min-w-0">
                <p className="text-sm text-ink">{h.who}</p>
                <p className="text-xs tabular text-ink-3">{Math.round(h.share * 100)}%<span className="hidden sm:inline"> of vault</span></p>
              </div>
              <div className="text-right">
                <p className="text-xs font-medium tabular text-ink sm:text-sm">
                  <NumberFlow value={split ? h.share * order.size : 0} format={sol} willChange /> SOL
                </p>
                <p className={`text-xs tabular transition-colors duration-300 ${split ? "text-accent-strong" : "text-ink-3"}`}>
                  {split ? <NumberFlow value={order.fill} format={usd} /> : "waiting"}
                </p>
              </div>
            </div>
          ))}
        </div>
      </div>
      <figcaption className="mt-5 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 border-t border-line pt-4 text-sm text-ink-2">
        <span>One order, one fill, split by share of the vault.</span>
        <span className="tabular">
          Same price, same slot{" "}
          <span className="chain text-ink">{order.slot.toLocaleString("en-US")}</span>
        </span>
      </figcaption>
      <p className="sr-only">
        Example: the vault buys 20 SOL in one order filled at $62.38. The caller, who owns 20% of the vault, gets 4 SOL;
        a follower with 50% gets 10 SOL; a follower with 30% gets 6 SOL. All at $62.38 in the same slot.
      </p>
    </figure>
  );
}
