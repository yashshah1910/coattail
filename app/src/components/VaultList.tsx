"use client";

import { useConnection } from "@solana/wallet-adapter-react";
import NumberFlow from "@number-flow/react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { RPC_URL, marketLabel } from "@/config";
import { loadMarket } from "@/lib/markets";
import { bpsToMultiple, bpsToPercent, formatDuration, percent, shortAddress } from "@/lib/format";
import { fetchLiveState, type LiveState } from "@/lib/phoenix";
import { callerStakeFraction, capacityUsed, fetchAllVaults, type Vault } from "@/lib/vault";
import { Button, Meter, StatusBadge } from "./ui";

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
        await Promise.all(vaults.map((v) => loadMarket(connection, v.phoenix.market)));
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
      <div className="rounded-lg border border-line bg-surface px-5 py-6">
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
  if (!rows) {
    return (
      <div aria-busy="true" aria-label="Loading vaults" className="overflow-hidden rounded-lg border border-line">
        {[0, 1].map((i) => (
          <div key={i} className="flex items-center gap-6 border-b border-line px-5 py-5 last:border-b-0">
            <div className="h-4 w-32 animate-pulse rounded bg-raised" />
            <div className="ml-auto h-4 w-20 animate-pulse rounded bg-raised" />
            <div className="h-4 w-24 animate-pulse rounded bg-raised" />
            <div className="hidden h-1.5 w-24 animate-pulse rounded bg-raised md:block" />
          </div>
        ))}
      </div>
    );
  }
  if (rows.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-line-strong px-5 py-12 text-center">
        <p className="font-medium">No vaults on this cluster yet.</p>
        <p className="mt-1 text-sm text-ink-2">Callers create a vault, add their stake, and then followers can join.</p>
        <Link
          href="/create"
          className="mt-4 inline-flex h-10 items-center rounded-md bg-accent-fill px-4 text-sm font-medium text-on-accent hover:bg-accent-fill-hover"
        >
          Create the first vault
        </Link>
      </div>
    );
  }
  return (
    <div className="overflow-hidden rounded-lg border border-line">
      <div
        aria-hidden
        className="hidden grid-cols-[minmax(0,1.4fr)_repeat(4,minmax(0,1fr))_minmax(0,1.3fr)] gap-6 border-b border-line bg-surface px-5 py-2.5 text-xs text-ink-2 md:grid"
      >
        <span>Vault</span>
        <span className="text-right">Since launch</span>
        <span className="text-right">Value</span>
        <span className="text-right">Caller stake</span>
        <span>Capacity</span>
        <span>Rules</span>
      </div>
      <ul>
        {rows.map((r) => (
          <li key={r.vault.address.toBase58()} className="border-b border-line last:border-b-0">
            <VaultRow {...r} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function VaultRow({ vault, live }: Row) {
  const m = vault.mandate;
  const market = marketLabel(vault.phoenix.market);
  const supply = live?.followerSupply ?? 0n;
  const stake = callerStakeFraction(vault, supply);
  const used = capacityUsed(vault, supply);
  const href = `/vault/${vault.address.toBase58()}`;
  const nps = live?.navKnown ? live.navPerShare : undefined;

  return (
    <Link
      href={href}
      className="grid grid-cols-2 gap-x-6 gap-y-3 px-5 py-4 transition-colors hover:bg-surface md:grid-cols-[minmax(0,1.4fr)_repeat(4,minmax(0,1fr))_minmax(0,1.3fr)] md:items-center"
    >
      <div className="col-span-2 min-w-0 md:col-span-1">
        <div className="flex items-center gap-2">
          <span className="text-base font-semibold">{market}</span>
          <StatusBadge status={vault.status} />
        </div>
        <p className="mt-0.5 text-sm text-ink-2">
          Caller <span className="chain text-ink">{shortAddress(vault.caller)}</span>
        </p>
      </div>
      <Cell label="Since launch">
        {!live ? (
          "…"
        ) : nps === undefined ? (
          <span className="text-ink-2">Unavailable</span>
        ) : (
          <span className={nps - 1 > 0.00005 ? "text-gain" : nps - 1 < -0.00005 ? "text-loss" : "text-ink"}>
            <NumberFlow value={nps - 1} format={{ style: "percent", minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: "exceptZero" }} />
          </span>
        )}
      </Cell>
      <Cell label="Value">
        {!live ? "…" : live.navKnown ? <NumberFlow value={Number(live.nav) / 1e6} format={usd} /> : <span className="text-ink-2">Unavailable</span>}
      </Cell>
      <Cell label="Caller stake">{vault.callerShares === 0n ? "None yet" : percent(stake)}</Cell>
      <div className="min-w-0">
        <span className="text-xs text-ink-2 md:hidden">Capacity</span>
        <Meter value={used} label="Capacity used" tone={used > 0.9 ? "caution" : "accent"} />
        <span className="tabular mt-1 block text-xs text-ink-2">{percent(used, 0)} full</span>
      </div>
      <p className="col-span-2 text-sm tabular text-ink-2 md:col-span-1">
        {bpsToMultiple(m.maxLeverageBps)} max, ±{bpsToPercent(m.priceBandBps)} band, {bpsToPercent(m.profitShareBps)} of
        gains, {formatDuration(Number(m.callerNoticeSecs))} notice
      </p>
    </Link>
  );
}

const usd = { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 } as const;

function Cell({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 md:text-right">
      <span className="text-xs text-ink-2 md:hidden">{label}</span>
      <p className="tabular text-base font-medium">{children}</p>
    </div>
  );
}
