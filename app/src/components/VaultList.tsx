"use client";

import { useConnection } from "@solana/wallet-adapter-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { RPC_URL, marketParamsFor } from "@/config";
import { bpsToMultiple, bpsToPercent, formatDuration, formatNav, formatUsdc, percent, shortAddress } from "@/lib/format";
import { fetchLiveState, type LiveState } from "@/lib/phoenix";
import { callerStakeFraction, capacityUsed, fetchAllVaults, type Vault } from "@/lib/vault";
import { Button, Chip, Meter, StatusBadge } from "./ui";

type Row = { vault: Vault; live: LiveState | null };

export function VaultList() {
  const { connection } = useConnection();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const vaults = await fetchAllVaults(connection);
        if (cancelled) return;
        setRows(vaults.map((vault) => ({ vault, live: null })));
        setError(null);
        const lives = await Promise.all(
          vaults.map((v) => fetchLiveState(connection, v, { withPosition: false }).catch(() => null)),
        );
        if (cancelled) return;
        const filled = vaults.map((vault, i) => ({ vault, live: lives[i] }));
        filled.sort((a, b) => Number((b.live?.nav ?? 0n) - (a.live?.nav ?? 0n)));
        setRows(filled);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [connection, attempt]);

  if (error) {
    return (
      <div className="rounded-xl border border-line bg-surface px-5 py-6">
        <p className="font-medium">Could not reach the Solana RPC at {RPC_URL}.</p>
        <p className="mt-1 text-sm text-ink-2">
          Start a local validator, or set NEXT_PUBLIC_RPC_URL to a cluster where Coattail is deployed.
        </p>
        <Button variant="secondary" className="mt-4" onClick={() => setAttempt((a) => a + 1)}>
          Try again
        </Button>
      </div>
    );
  }
  if (!rows) return <p className="py-10 text-ink-2">Loading vaults…</p>;
  if (rows.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-line px-5 py-10 text-center">
        <p className="font-medium">No vaults on this cluster yet.</p>
        <p className="mt-1 text-sm text-ink-2">Callers create a vault, add their stake, and then followers can join.</p>
        <Link
          href="/create"
          className="mt-4 inline-flex h-10 items-center rounded-md bg-accent px-4 text-sm font-medium text-on-accent hover:bg-accent-strong"
        >
          Create the first vault
        </Link>
      </div>
    );
  }
  return (
    <ul className="grid gap-4">
      {rows.map((r) => (
        <li key={r.vault.address.toBase58()}>
          <VaultCard {...r} />
        </li>
      ))}
    </ul>
  );
}

function VaultCard({ vault, live }: Row) {
  const m = vault.mandate;
  const market = `${marketParamsFor(vault.phoenix.market).symbol}-PERP`;
  const supply = live?.followerSupply ?? 0n;
  const stake = callerStakeFraction(vault, supply);
  const used = capacityUsed(vault, supply);
  const href = `/vault/${vault.address.toBase58()}`;

  return (
    <article className="group relative rounded-xl border border-line bg-surface p-5 transition-colors hover:border-ink-2/60 sm:p-6">
      <div className="flex flex-col gap-5 md:flex-row md:items-center md:gap-8">
        <div className="min-w-0 md:w-56">
          <div className="flex items-center gap-2">
            <h3 className="font-serif text-xl font-semibold tracking-tight">
              <Link href={href} className="after:absolute after:inset-0 after:rounded-xl">
                {market}
              </Link>
            </h3>
            <StatusBadge status={vault.status} />
          </div>
          <p className="mt-1 text-sm text-ink-2">
            Caller <span className="tabular text-ink">{shortAddress(vault.caller)}</span>
          </p>
        </div>

        <dl className="grid flex-1 grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
          <div>
            <dt className="text-xs text-ink-2">NAV per share</dt>
            <dd className="tabular mt-0.5 text-lg font-semibold">{live ? formatNav(live.navPerShare) : "…"}</dd>
          </div>
          <div>
            <dt className="text-xs text-ink-2">Total value</dt>
            <dd className="tabular mt-0.5 text-lg font-semibold">{live ? formatUsdc(live.nav, true) : "…"}</dd>
          </div>
          <div>
            <dt className="text-xs text-ink-2">Caller stake</dt>
            <dd className="tabular mt-0.5 text-lg font-semibold">
              {vault.callerShares === 0n ? "None yet" : percent(stake)}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-ink-2">Capacity used</dt>
            <dd className="mt-2">
              <Meter value={used} label="Capacity used" tone={used > 0.9 ? "caution" : "accent"} />
              <span className="tabular mt-1 block text-xs text-ink-2">{percent(used, 0)}</span>
            </dd>
          </div>
        </dl>
      </div>
      <ul aria-label="Mandate" className="mt-5 flex flex-wrap gap-2 border-t border-line pt-4">
        <li><Chip>Max {bpsToMultiple(m.maxLeverageBps)} leverage</Chip></li>
        <li><Chip>±{bpsToPercent(m.priceBandBps)} price band</Chip></li>
        <li><Chip>{bpsToPercent(m.profitShareBps)} profit share</Chip></li>
        <li><Chip>{formatDuration(Number(m.callerNoticeSecs))} exit notice</Chip></li>
        <li><Chip>{bpsToPercent(m.minCallerStakeBps)} min stake</Chip></li>
      </ul>
    </article>
  );
}
