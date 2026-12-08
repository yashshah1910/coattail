"use client";

import NumberFlow from "@number-flow/react";
import { useConnection } from "@solana/wallet-adapter-react";
import { motion } from "motion/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

import { IS_LOCAL_RPC, IS_MAINNET } from "@/config";
import { SPRING } from "@/lib/motion";
import { SNAPSHOT } from "@/lib/snapshot";
import { cx } from "./ui";
import { useNow } from "@/hooks/useVaultData";
import { WalletButton } from "./WalletButton";

function Mark() {
  // One order line that forks into three: the vault's single fill, split across its holders.
  return (
    <svg aria-hidden viewBox="0 0 28 28" className="size-7">
      <path d="M3 14h8" stroke="var(--accent)" strokeWidth="3" strokeLinecap="round" />
      <path d="M11 14c5 0 6-8 13-8" fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinecap="round" />
      <path d="M11 14h13" fill="none" stroke="var(--accent)" strokeWidth="2.6" strokeLinecap="round" />
      <path d="M11 14c5 0 6 8 13 8" fill="none" stroke="var(--accent)" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

/** Current slot of the connected cluster, so it is obvious the app is reading a live chain. */
function LiveSlot() {
  const { connection } = useConnection();
  const [slot, setSlot] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    const tick = () =>
      connection
        .getSlot("confirmed")
        .then((s) => alive && setSlot(s))
        .catch(() => alive && setSlot(null));
    tick();
    const id = setInterval(tick, 2000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [connection]);
  return (
    <span className="hidden items-center gap-2 text-xs text-ink-2 md:flex" title="Latest confirmed slot">
      <span className={cx("size-1.5 rounded-full", slot ? "bg-gain" : "bg-ink-3")} aria-hidden />
      {SNAPSHOT ? <SandboxDate /> : IS_MAINNET ? "Mainnet" : IS_LOCAL_RPC ? "Local network" : "Solana"}
      {slot && !SNAPSHOT ? (
        <span className="chain text-ink">
          <NumberFlow value={slot} format={{ useGrouping: true }} />
        </span>
      ) : null}
    </span>
  );
}

export function Header() {
  const path = usePathname();
  const link = (href: string, label: string, group = "nav") => {
    // Vault pages (/vault/<address>) belong to the Vaults section.
    const on = href === "/vaults" ? path.startsWith("/vault") : path.startsWith(href);
    return (
      <Link
        href={href}
        aria-current={on ? "page" : undefined}
        className={cx("relative rounded-md px-2.5 py-1.5 text-sm font-medium transition-colors", on ? "text-ink" : "text-ink-2 hover:text-ink")}
      >
        {/* The current section's pill slides to the next one when you navigate. */}
        {on ? <motion.span aria-hidden layoutId={`${group}-current`} className="absolute inset-0 rounded-md bg-sunken" transition={SPRING} /> : null}
        <span className="relative">{label}</span>
      </Link>
    );
  };
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-paper/85 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-4 sm:px-6">
        <Link href="/" className="flex items-center gap-2.5 rounded-md">
          <Mark />
          <span className="text-lg font-semibold tracking-[-0.03em] text-ink">Coattail</span>
        </Link>
        <span className="ml-3 hidden h-5 w-px bg-line md:block" aria-hidden />
        <LiveSlot />
        <nav aria-label="Main" className="ml-auto flex items-center gap-1">
          <span className="hidden sm:contents">
            {link("/vaults", "Vaults")}
            {link("/portfolio", "Portfolio")}
            {link("/create", "Create a vault")}
          </span>
          <WalletButton />
        </nav>
      </div>
      <nav aria-label="Main (mobile)" className="flex gap-1 border-t border-line px-3 py-1.5 sm:hidden">
        {link("/vaults", "Vaults", "mnav")}
        {link("/portfolio", "Portfolio", "mnav")}
        {link("/create", "Create a vault", "mnav")}
      </nav>
    </header>
  );
}

/** The sandbox runs on its own clock (four weeks of seeded history, plus any +24h skips). */
function SandboxDate() {
  const now = useNow();
  return (
    <span title="The sandbox's own clock: the demo vaults have four weeks of history, and +24h moves it forward. Dates are in UTC">
      Sandbox · {new Date(now * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })}
    </span>
  );
}
