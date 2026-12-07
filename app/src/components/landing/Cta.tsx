"use client";

import { motion } from "motion/react";
import Link from "next/link";
import { useState } from "react";

/**
 * Primary call to action. Its mark is the product in miniature: on hover the single order line
 * splits into three, like one fill shared across a vault.
 */
export function PrimaryCta({ href, children, size = "lg" }: { href: string; children: React.ReactNode; size?: "lg" | "xl" }) {
  const [on, setOn] = useState(false);
  return (
    <Link
      href={href}
      onMouseEnter={() => setOn(true)}
      onMouseLeave={() => setOn(false)}
      onFocus={() => setOn(true)}
      onBlur={() => setOn(false)}
      className={`group relative inline-flex items-center gap-3 overflow-hidden rounded-md bg-accent-fill font-medium text-on-accent shadow-[inset_0_1px_0_rgba(255,255,255,0.18)] transition-colors hover:bg-accent-fill-hover ${
        size === "xl" ? "h-14 pl-5 pr-6 text-lg" : "h-12 pl-4 pr-5 text-base"
      }`}
    >
      <svg aria-hidden viewBox="0 0 28 28" className={size === "xl" ? "size-6" : "size-5"}>
        <path d="M3 14h8" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" />
        <motion.path
          d="M11 14c5 0 6-8 13-8"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          initial={false}
          animate={{ pathLength: on ? 1 : 0.0001, opacity: on ? 1 : 0 }}
          transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
        />
        <path d="M11 14h13" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
        <motion.path
          d="M11 14c5 0 6 8 13 8"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          initial={false}
          animate={{ pathLength: on ? 1 : 0.0001, opacity: on ? 1 : 0 }}
          transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1], delay: 0.04 }}
        />
      </svg>
      {children}
    </Link>
  );
}

/** Secondary call to action with a one-line note under the label. */
export function SecondaryCta({ href, children, note }: { href: string; children: React.ReactNode; note?: string }) {
  return (
    <Link
      href={href}
      className="inline-flex h-12 flex-col justify-center rounded-md border border-line-strong px-5 transition-colors hover:border-ink-2 hover:bg-surface"
    >
      <span className="text-base font-medium leading-tight text-ink">{children}</span>
      {note ? <span className="text-xs leading-tight text-ink-2">{note}</span> : null}
    </Link>
  );
}
