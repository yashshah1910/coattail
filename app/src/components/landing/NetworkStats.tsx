"use client";

import NumberFlow from "@number-flow/react";
import { useConnection } from "@solana/wallet-adapter-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { fetchLiveState } from "@/lib/phoenix";
import { fetchAllVaults } from "@/lib/vault";

/** Live figures for this network, read from the program: proof the landing page isn't a mock. */
export function NetworkStats() {
  const { connection } = useConnection();
  const [stats, setStats] = useState<{ vaults: number; value: number; active: number } | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const vaults = await fetchAllVaults(connection);
        const lives = await Promise.all(vaults.map((v) => fetchLiveState(connection, v, { withPosition: false }).catch(() => null)));
        const value = lives.reduce((s, l) => s + (l?.navKnown ? Number(l.nav) / 1e6 : 0), 0);
        if (alive) setStats({ vaults: vaults.length, value, active: vaults.filter((v) => v.status === "Active").length });
      } catch {
        if (alive) setStats(null);
      }
    })();
    return () => {
      alive = false;
    };
  }, [connection]);

  const items = [
    { label: "Vaults on this network", value: stats ? <NumberFlow value={stats.vaults} /> : "–" },
    { label: "Taking deposits", value: stats ? <NumberFlow value={stats.active} /> : "–" },
    {
      label: "Held in vaults",
      value: stats ? <NumberFlow value={stats.value} format={{ style: "currency", currency: "USD", maximumFractionDigits: 0 }} /> : "–",
    },
    { label: "Admin instructions", value: "0" },
  ];

  // A fresh network has nothing to count. Say so plainly instead of a row of zeros.
  if (stats && stats.vaults === 0) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3 border-y border-line px-4 py-5 sm:px-6">
        <p className="text-ink-2">
          <span className="font-medium text-ink">No vaults on this network yet.</span> The first caller sets the rules.
        </p>
        <div className="flex items-center gap-6 text-sm">
          <span className="text-ink-2">No admin instructions, so the program gives nobody a way to change them.</span>
          <Link href="/create" className="font-medium text-accent-strong underline-offset-4 hover:underline">
            Create a vault
          </Link>
        </div>
      </div>
    );
  }

  return (
    <dl className="grid grid-cols-2 border-y border-line sm:grid-cols-4">
      {items.map((it, i) => (
        <div key={it.label} className={`px-4 py-5 sm:px-6 ${i > 0 ? "sm:border-l sm:border-line" : ""} ${i % 2 === 1 ? "border-l border-line sm:border-l" : ""} ${i > 1 ? "border-t border-line sm:border-t-0" : ""}`}>
          <dt className="text-sm text-ink-2">{it.label}</dt>
          <dd className="mt-1 text-2xl font-semibold tabular">{it.value}</dd>
        </div>
      ))}
    </dl>
  );
}
