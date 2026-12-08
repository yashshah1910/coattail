"use client";

import { motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";

/**
 * A live number that briefly tints green or red when it moves up or down, like a trading
 * terminal's tick. The tint fades over 0.9s; nothing moves, so it stays readable.
 */
export function FlashValue({ value, children, className }: { value: number | null; children: React.ReactNode; className?: string }) {
  const reduce = useReducedMotion();
  const prev = useRef(value);
  const [tick, setTick] = useState<{ n: number; up: boolean } | null>(null);
  useEffect(() => {
    const before = prev.current;
    prev.current = value;
    if (value === null || before === null || value === before) return;
    setTick((t) => ({ n: (t?.n ?? 0) + 1, up: value > before }));
  }, [value]);
  return (
    <span className={`relative -mx-1 inline-block rounded px-1 ${className ?? ""}`}>
      {tick && !reduce ? (
        <motion.span
          key={tick.n}
          aria-hidden
          className={`absolute inset-0 rounded ${tick.up ? "bg-gain-soft" : "bg-loss-soft"}`}
          initial={{ opacity: 1 }}
          animate={{ opacity: 0 }}
          transition={{ duration: 0.9, ease: "easeOut", delay: 0.15 }}
        />
      ) : null}
      <span className="relative">{children}</span>
    </span>
  );
}
