"use client";

import { useConnection } from "@solana/wallet-adapter-react";
import NumberFlow from "@number-flow/react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { RPC_URL, marketLabel } from "@/config";
import { loadMarket } from "@/lib/markets";
import { bpsToMultiple, bpsToPercent, formatDuration, percent, shortAddress } from "@/lib/format";
import { fetchLiveState, type LiveState } from "@/lib/phoenix";
import { callerStakeFraction, capacityUsed, fetchAllVaults, remainingCapacityShares, type Vault } from "@/lib/vault";
import { Button, Meter, StatusBadge } from "./ui";

type Row = { vault: Vault; live: LiveState | null };
type ProfileLite = { name: string; x: string; telegram: string; verified: { x: boolean; telegram: boolean } };
type Sort = "value" | "return" | "room";

const SORTS: { id: Sort; label: string }[] = [
  { id: "value", label: "Largest" },
  { id: "return", label: "Best return" },
  { id: "room", label: "Most room" },
];

function roomUsd(r: Row): number {
  if (!r.live?.navKnown || r.vault.status !== "Active") return 0;
  return (Number(remainingCapacityShares(r.vault, r.live.followerSupply)) / 1e6) * r.live.navPerShare;
}

export function VaultList() {
  const { connection } = useConnection();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [profiles, setProfiles] = useState<Record<string, ProfileLite>>({});
  const [sort, setSort] = useState<Sort>("value");
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [query, setQuery] = useState("");

  useEffect(() => {
    let alive = true;
    fetch("/api/profiles")
      .then((r) => r.json())
      .then((j: { profiles?: Record<string, ProfileLite> }) => alive && setProfiles(j.profiles ?? {}))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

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
  const q = query.trim().toLowerCase();
  const visible = rows
    .filter((r) => !onlyOpen || (r.vault.status === "Active" && roomUsd(r) >= 1))
    .filter((r) => {
      if (!q) return true;
      const p = profiles[r.vault.address.toBase58()];
      return [r.vault.address.toBase58(), r.vault.caller.toBase58(), p?.name, p?.x, p?.telegram, marketLabel(r.vault.phoenix.market)]
        .filter(Boolean)
        .some((t) => String(t).toLowerCase().includes(q));
    })
    .sort((a, b) =>
      sort === "return"
        ? (b.live?.navKnown ? b.live.navPerShare : -Infinity) - (a.live?.navKnown ? a.live.navPerShare : -Infinity)
        : sort === "room"
          ? roomUsd(b) - roomUsd(a)
          : Number((b.live?.nav ?? 0n) - (a.live?.nav ?? 0n)),
    );

  return (
    <>
    <div className="mb-4 flex flex-wrap items-center gap-3">
      <label htmlFor="vault-search" className="sr-only">
        Search vaults
      </label>
      <input
        id="vault-search"
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search by caller, handle or address"
        className="h-10 min-w-0 flex-1 basis-56 rounded-md border border-line-strong bg-sunken px-3 text-sm text-ink placeholder:text-ink-3 focus:border-accent focus:outline-none"
      />
      <div role="radiogroup" aria-label="Sort vaults" className="flex rounded-md border border-line p-0.5 text-sm">
        {SORTS.map((o) => (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={sort === o.id}
            onClick={() => setSort(o.id)}
            className={sort === o.id ? "rounded bg-raised px-2.5 py-1.5 text-ink" : "rounded px-2.5 py-1.5 text-ink-2 hover:text-ink"}
          >
            {o.label}
          </button>
        ))}
      </div>
      <label className="flex cursor-pointer items-center gap-2 text-sm text-ink-2">
        <input type="checkbox" checked={onlyOpen} onChange={(e) => setOnlyOpen(e.target.checked)} className="size-4 accent-[var(--accent)]" />
        Taking deposits
      </label>
    </div>
    {visible.length === 0 ? (
      <div className="rounded-lg border border-dashed border-line-strong px-5 py-10 text-center text-sm text-ink-2">
        No vaults match.{" "}
        <button
          type="button"
          className="font-medium text-accent-strong underline underline-offset-2"
          onClick={() => {
            setQuery("");
            setOnlyOpen(false);
          }}
        >
          Clear filters
        </button>
      </div>
    ) : (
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
        {visible.map((r) => (
          <li key={r.vault.address.toBase58()} className="border-b border-line last:border-b-0">
            <VaultRow {...r} profile={profiles[r.vault.address.toBase58()]} />
          </li>
        ))}
      </ul>
    </div>
    )}
    </>
  );
}

function VaultRow({ vault, live, profile }: Row & { profile?: ProfileLite }) {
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
        <p className="mt-0.5 flex items-center gap-1.5 text-sm text-ink-2">
          {profile?.name ? (
            <span className="font-medium text-ink">{profile.name}</span>
          ) : (
            <>
              Caller <span className="chain text-ink">{shortAddress(vault.caller)}</span>
            </>
          )}
          {profile && (profile.verified.x || profile.verified.telegram) ? (
            <span className="inline-flex items-center gap-0.5 text-xs text-gain" title="Has a verified X or Telegram account">
              <svg aria-hidden viewBox="0 0 12 12" className="size-3">
                <path d="M2.5 6.2 5 8.5l4.5-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              Verified
            </span>
          ) : null}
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
      <Cell label="Caller stake">{vault.callerShares === 0n ? "None yet" : !live ? "…" : percent(stake)}</Cell>
      <div className="min-w-0">
        <span className="text-xs text-ink-2 md:hidden">Capacity</span>
        <Meter value={live ? used : 0} label="Capacity used" tone={used > 0.9 ? "caution" : "accent"} />
        <span className="tabular mt-1 block text-xs text-ink-2">{live ? `${percent(used, 0)} full` : "…"}</span>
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
