"use client";

import { motion, useMotionValue, useReducedMotion, useSpring } from "motion/react";
import Link from "next/link";
import { useRef, useState } from "react";

const ease = [0.22, 1, 0.36, 1] as const;

/**
 * Primary call to action, built like an order button.
 * - A soft light follows the pointer across the face, and the button leans a few pixels toward it.
 * - On hover a fill line runs along the bottom edge, as an order fills.
 * - The mark is the product in miniature: one order line splits into three, one fill shared across a vault.
 */
export function PrimaryCta({ href, children, size = "lg" }: { href: string; children: React.ReactNode; size?: "lg" | "xl" }) {
  const reduce = useReducedMotion();
  const ref = useRef<HTMLAnchorElement>(null);
  const [on, setOn] = useState(false);
  const mx = useMotionValue(0);
  const my = useMotionValue(0);
  const x = useSpring(mx, { stiffness: 260, damping: 18, mass: 0.4 });
  const y = useSpring(my, { stiffness: 260, damping: 18, mass: 0.4 });

  const move = (e: React.PointerEvent) => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const px = e.clientX - r.left;
    const py = e.clientY - r.top;
    el.style.setProperty("--x", `${px}px`);
    el.style.setProperty("--y", `${py}px`);
    if (!reduce && e.pointerType === "mouse") {
      mx.set((px - r.width / 2) * 0.12);
      my.set((py - r.height / 2) * 0.2);
    }
  };
  const leave = () => {
    setOn(false);
    mx.set(0);
    my.set(0);
  };

  const xl = size === "xl";
  return (
    <motion.span style={{ x, y }} className="inline-flex">
      <Link
        ref={ref}
        href={href}
        onPointerEnter={() => setOn(true)}
        onPointerMove={move}
        onPointerLeave={leave}
        onFocus={() => setOn(true)}
        onBlur={() => setOn(false)}
        className={`cta-primary group relative isolate inline-flex items-center gap-3 overflow-hidden rounded-[10px] font-medium text-on-accent transition-[transform,box-shadow] duration-200 active:scale-[0.97] ${
          xl ? "h-14 pl-5 pr-6 text-lg" : "h-12 pl-4 pr-5 text-base"
        }`}
      >
        {/* Pointer light */}
        <span
          aria-hidden
          className="pointer-events-none absolute inset-0 -z-10 opacity-0 transition-opacity duration-300 group-hover:opacity-100"
          style={{ background: "radial-gradient(140px circle at var(--x, 50%) var(--y, 50%), rgba(255,255,255,0.28), transparent 65%)" }}
        />
        {/* Fill line */}
        <span
          aria-hidden
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] origin-left scale-x-0 bg-white/70 transition-transform duration-500 ease-[var(--ease-out-quint)] group-hover:scale-x-100 group-focus-visible:scale-x-100"
        />
        <svg aria-hidden viewBox="0 0 28 28" className={xl ? "size-6" : "size-5"}>
          <path d="M3 14h8" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" />
          <motion.path
            d="M11 14c5 0 6-8 13-8"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            initial={false}
            animate={{ pathLength: on ? 1 : 0.0001, opacity: on ? 1 : 0 }}
            transition={{ duration: 0.3, ease }}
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
            transition={{ duration: 0.3, ease, delay: 0.04 }}
          />
        </svg>
        <span className="relative">{children}</span>
      </Link>
    </motion.span>
  );
}

/**
 * Secondary call to action, cut like a ticket stub: a perforated stub on the left, notches where it
 * would tear. The stub's three bars are a vault's holders; on hover they fill out.
 */
export function SecondaryCta({ href, children, note }: { href: string; children: React.ReactNode; note?: string }) {
  return (
    <Link
      href={href}
      className="cta-ticket group relative inline-flex h-12 items-stretch rounded-[10px] border border-line-strong bg-raised/70 transition-colors duration-200 hover:border-ink-3 hover:bg-raised focus-visible:border-accent focus-visible:outline-none active:scale-[0.98]"
    >
      <span aria-hidden className="flex w-11 flex-col justify-center gap-[3px] pl-3.5">
        {[0.55, 0.85, 0.4].map((w, i) => (
          <span
            key={i}
            className="block h-[3px] w-4 origin-left rounded-full bg-ink-3 transition-[transform,background-color] duration-500 ease-[var(--ease-out-quint)] [transform:scaleX(var(--w))] group-hover:bg-accent-strong group-hover:[transform:scaleX(1)] group-focus-visible:bg-accent-strong group-focus-visible:[transform:scaleX(1)]"
            style={{ "--w": w, transitionDelay: `${i * 50}ms` } as React.CSSProperties}
          />
        ))}
      </span>
      {/* Perforation */}
      <span aria-hidden className="my-2 w-px bg-[linear-gradient(to_bottom,var(--line-strong)_55%,transparent_0)] bg-[length:1px_5px]" />
      <span className="flex flex-col justify-center pl-3.5 pr-5 transition-transform duration-300 ease-[var(--ease-out-quint)] group-hover:translate-x-0.5">
        <span className="text-base font-medium leading-tight text-ink">{children}</span>
        {note ? <span className="text-xs leading-tight text-ink-2">{note}</span> : null}
      </span>
    </Link>
  );
}
