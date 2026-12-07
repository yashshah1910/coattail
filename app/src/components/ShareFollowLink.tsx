"use client";

import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";

import { TELEGRAM_BOT } from "@/config";

/**
 * Copies the vault's page URL. Wallets and apps that support Solana Actions unfurl it into a
 * "Follow" card with deposit buttons (see /actions.json and /api/actions/follow/[vault]).
 */
export function ShareFollowLink({ address }: { address: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    const url = `${window.location.origin}/vault/${address}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      window.prompt("Copy this follow link", url);
    }
  };
  return (
    <span className="relative inline-flex items-center gap-2">
      <button
        type="button"
        onClick={copy}
        className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line-strong px-2.5 text-sm text-ink transition-colors hover:border-ink-2"
      >
        <svg aria-hidden viewBox="0 0 16 16" className="size-3.5">
          <path d="M6.5 9.5 9.5 6.5M7 4.5l1-1a2.5 2.5 0 0 1 3.5 3.5l-1 1M9 11.5l-1 1A2.5 2.5 0 0 1 4.5 9l1-1" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
        {copied ? "Link copied" : "Copy follow link"}
      </button>
      <a
        href={`https://t.me/${TELEGRAM_BOT}?start=${address}`}
        target="_blank"
        rel="noreferrer"
        className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line-strong px-2.5 text-sm text-ink transition-colors hover:border-ink-2"
      >
        <svg aria-hidden viewBox="0 0 16 16" className="size-3.5">
          <path d="M14 2.5 1.8 7.2c-.6.2-.6 1 0 1.2l3 1 1.2 3.6c.2.5.8.6 1.1.2l1.7-1.9 3 2.2c.4.3 1 .1 1.1-.4L15 3.3c.1-.6-.5-1-1-.8Z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
        </svg>
        Open in Telegram
      </a>
      <AnimatePresence>
        {copied ? (
          <motion.span
            role="status"
            initial={{ opacity: 0, x: -4 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0 }}
            className="hidden text-xs text-ink-2 sm:inline"
          >
            Post it in your group. Wallets that support Blinks show it as a deposit card.
          </motion.span>
        ) : null}
      </AnimatePresence>
    </span>
  );
}
