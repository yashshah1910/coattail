"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { IS_LOCAL_RPC } from "@/config";
import { cx } from "./ui";
import { WalletButton } from "./WalletButton";

function Mark() {
  // Two offset strokes: the caller's line and the follower's line, moving together.
  return (
    <svg aria-hidden viewBox="0 0 28 28" className="size-7">
      <rect width="28" height="28" rx="7" fill="var(--accent)" />
      <path d="M6 18.5 11 13l4 3.5 7-8" fill="none" stroke="var(--on-accent)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M6 22 11 16.5l4 3.5 7-8" fill="none" stroke="var(--on-accent)" strokeOpacity=".55" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Header() {
  const path = usePathname();
  const link = (href: string, label: string) => {
    const on = href === "/" ? path === "/" : path.startsWith(href);
    return (
      <Link
        href={href}
        aria-current={on ? "page" : undefined}
        className={cx("rounded-md px-2 py-1.5 text-sm font-medium", on ? "text-ink" : "text-ink-2 hover:text-ink")}
      >
        {label}
      </Link>
    );
  };
  return (
    <header className="border-b border-line bg-paper/90 backdrop-blur supports-[backdrop-filter]:bg-paper/75 sticky top-0 z-30">
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-3 px-4 sm:px-6">
        <Link href="/" className="flex items-center gap-2.5 rounded-md">
          <Mark />
          <span className="font-serif text-xl font-semibold tracking-tight text-ink">Coattail</span>
        </Link>
        {IS_LOCAL_RPC ? (
          <span className="hidden rounded-full bg-caution-soft px-2 py-0.5 text-xs font-medium text-caution sm:inline">
            Local cluster
          </span>
        ) : null}
        <nav aria-label="Main" className="ml-auto flex items-center gap-1">
          <span className="hidden sm:contents">
            {link("/", "Vaults")}
            {link("/create", "Create a vault")}
          </span>
          <WalletButton />
        </nav>
      </div>
      <nav aria-label="Main (mobile)" className="flex gap-1 border-t border-line px-3 py-1.5 sm:hidden">
        {link("/", "Vaults")}
        {link("/create", "Create a vault")}
      </nav>
    </header>
  );
}
