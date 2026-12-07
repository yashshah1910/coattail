"use client";

import NumberFlow from "@number-flow/react";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import type { PublicKey } from "@solana/web3.js";
import Link from "next/link";
import { useEffect, useState } from "react";

import { marketLabel } from "@/config";
import { fetchVaultEvents } from "@/lib/events";
import { shortAddress, timeAgo } from "@/lib/format";
import { loadMarket } from "@/lib/markets";
import { fetchLiveState } from "@/lib/phoenix";
import { holderFlows, holderPnl, type HolderPnl } from "@/lib/positions";
import { fetchAllVaults, type Vault } from "@/lib/vault";
import { StatusBadge, cx } from "./ui";

type Holding = {
  vault: Vault;
  role: "caller" | "follower";
  shares: bigint;
  fraction: number;
  pnl: HolderPnl | null;
  since: number | null;
};

/** Every vault the connected wallet has money in: as a follower (share tokens) or as the caller (stake). */
async function loadHoldings(connection: ReturnType<typeof useConnection>["connection"], owner: PublicKey): Promise<Holding[]> {
  const vaults = await fetchAllVaults(connection);
  const atas = vaults.map((v) => getAssociatedTokenAddressSync(v.shareMint, owner, true));
  const infos = atas.length ? await connection.getMultipleAccountsInfo(atas, "confirmed") : [];
  const held = vaults
    .map((vault, i) => {
      const info = infos[i];
      const tokenShares = info && info.data.length >= 72 ? info.data.readBigUInt64LE(64) : 0n;
      const isCaller = vault.caller.equals(owner);
      const shares = tokenShares + (isCaller ? vault.callerShares : 0n);
      return { vault, shares, role: isCaller ? ("caller" as const) : ("follower" as const) };
    })
    .filter((h) => h.shares > 0n);

  return Promise.all(
    held.map(async ({ vault, shares, role }) => {
      await loadMarket(connection, vault.phoenix.market);
      const [live, events] = await Promise.all([
        fetchLiveState(connection, vault, { withPosition: false }).catch(() => null),
        fetchVaultEvents(connection, vault.address).catch(() => []),
      ]);
      const flows = holderFlows(events, owner);
      return {
        vault,
        role,
        shares,
        fraction: live && live.totalShares > 0n ? Number(shares) / Number(live.totalShares) : 0,
        pnl: live?.navKnown ? holderPnl(flows, shares, live.navPerShare) : null,
        since: flows.since,
      };
    }),
  );
}

/** Callers' display names, from their signed profiles. */
function useCallerNames(): Record<string, string> {
  const [names, setNames] = useState<Record<string, string>>({});
  useEffect(() => {
    let alive = true;
    fetch("/api/profiles")
      .then((r) => r.json())
      .then((j: { profiles?: Record<string, { name?: string }> }) => {
        if (!alive) return;
        setNames(Object.fromEntries(Object.entries(j.profiles ?? {}).flatMap(([k, p]) => (p.name ? [[k, p.name]] : []))));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  return names;
}

export function Portfolio() {
  const names = useCallerNames();
  const { connection } = useConnection();
  const { publicKey } = useWallet();
  // Results are tagged with the wallet they belong to, so switching wallets shows loading, not stale rows.
  const [loaded, setLoaded] = useState<{ key: string; rows: Holding[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const key = publicKey?.toBase58() ?? null;
  const rows = loaded && loaded.key === key ? loaded.rows : null;

  useEffect(() => {
    if (!publicKey) return;
    let alive = true;
    const forKey = publicKey.toBase58();
    loadHoldings(connection, publicKey)
      .then((h) => {
        if (!alive) return;
        h.sort((a, b) => (b.pnl?.value ?? 0) - (a.pnl?.value ?? 0));
        setLoaded({ key: forKey, rows: h });
        setError(null);
      })
      .catch((e) => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connection, key]);

  if (!publicKey) {
    return (
      <Empty title="Connect a wallet to see your vaults.">
        Your positions are read from the chain for the wallet you connect. Nothing is stored by this site.
      </Empty>
    );
  }
  if (error) return <Empty title="Could not load your vaults.">{error}</Empty>;
  if (!rows) {
    return (
      <div aria-busy="true" aria-label="Loading your vaults" className="mt-8 space-y-3">
        <div className="h-24 animate-pulse rounded-lg bg-surface" />
        <div className="h-20 animate-pulse rounded-lg bg-surface" />
      </div>
    );
  }
  if (rows.length === 0) {
    return (
      <Empty title="You don't have money in any vault yet." action>
        Pick a caller whose rules you like. Your position, profit and loss will show up here.
      </Empty>
    );
  }

  const priced = rows.filter((r) => r.pnl);
  const total = priced.reduce((s, r) => s + (r.pnl?.value ?? 0), 0);
  const pnl = priced.reduce((s, r) => s + (r.pnl?.pnl ?? 0), 0);
  const netIn = priced.reduce((s, r) => s + (r.pnl?.netIn ?? 0), 0);
  const deposited = priced.reduce((s, r) => s + (r.pnl?.deposited ?? 0), 0);
  const pnlFraction = deposited > 0 ? pnl / deposited : null;

  return (
    <>
      <dl className="mt-8 grid grid-cols-2 border-y border-line sm:grid-cols-4">
        <Summary label="Total value">
          <NumberFlow value={total} format={{ style: "currency", currency: "USD" }} />
        </Summary>
        <Summary label="Profit and loss">
          <span className={tone(pnl)}>
            <NumberFlow value={pnl} format={{ style: "currency", currency: "USD", signDisplay: "exceptZero" }} />
          </span>
          {pnlFraction !== null ? <span className={cx("ml-2 text-sm font-normal", tone(pnl))}>{signedPercent(pnlFraction)}</span> : null}
        </Summary>
        <Summary label="Still deposited">
          <NumberFlow value={netIn} format={{ style: "currency", currency: "USD" }} />
        </Summary>
        <Summary label="Vaults">
          <NumberFlow value={rows.length} />
        </Summary>
      </dl>

      <ul className="mt-8 space-y-3">
        {rows.map((r) => (
          <li key={r.vault.address.toBase58()}>
            <HoldingRow h={r} name={names[r.vault.address.toBase58()]} />
          </li>
        ))}
      </ul>
      <p className="mt-4 text-xs leading-relaxed text-ink-2">
        Profit and loss is the value of your shares now, plus what you have withdrawn, minus what you deposited, from the
        vault&rsquo;s own events on Solana.
      </p>
    </>
  );
}

function HoldingRow({ h, name }: { h: Holding; name?: string }) {
  const address = h.vault.address.toBase58();
  return (
    <div className="grid gap-4 rounded-lg border border-line bg-surface p-5 sm:grid-cols-[minmax(0,1.3fr)_repeat(3,minmax(0,1fr))_auto] sm:items-center">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <Link href={`/vault/${address}`} className="text-base font-semibold hover:underline hover:underline-offset-4">
            {marketLabel(h.vault.phoenix.market)} vault
          </Link>
          <StatusBadge status={h.vault.status} />
          {h.role === "caller" ? <span className="rounded-md bg-accent-soft px-1.5 py-0.5 text-xs font-medium text-accent-strong">You call</span> : null}
        </div>
        <p className="mt-0.5 text-sm text-ink-2">
          {h.role === "caller" ? (
            "Your vault"
          ) : name ? (
            <>
              Run by <span className="font-medium text-ink">{name}</span>
            </>
          ) : (
            <>
              Caller <span className="chain text-ink">{shortAddress(h.vault.caller)}</span>
            </>
          )}
          {h.since ? `, since ${timeAgo(h.since)}` : null}
        </p>
      </div>
      <Cell label="Value">{h.pnl ? <NumberFlow value={h.pnl.value} format={{ style: "currency", currency: "USD" }} /> : "Unavailable"}</Cell>
      <Cell label="Profit and loss">
        {h.pnl ? (
          <span className={tone(h.pnl.pnl)}>
            <NumberFlow value={h.pnl.pnl} format={{ style: "currency", currency: "USD", signDisplay: "exceptZero" }} />
            {h.pnl.pnlFraction !== null ? <span className="ml-1.5 text-xs font-normal">{signedPercent(h.pnl.pnlFraction)}</span> : null}
          </span>
        ) : (
          "Unavailable"
        )}
      </Cell>
      <Cell label="Share of vault">
        <NumberFlow value={h.fraction} format={{ style: "percent", maximumFractionDigits: 1 }} />
      </Cell>
      <div className="flex gap-2 sm:justify-end">
        <Link
          href={h.role === "caller" ? `/vault/${address}/caller` : `/vault/${address}#follow`}
          className="inline-flex h-9 items-center rounded-md border border-line-strong px-3 text-sm font-medium text-ink transition-colors hover:border-ink-2"
        >
          {h.role === "caller" ? "Caller console" : h.vault.status === "Active" ? "Add or withdraw" : "Withdraw"}
        </Link>
      </div>
    </div>
  );
}

function tone(v: number) {
  return v > 0.005 ? "text-gain" : v < -0.005 ? "text-loss" : "text-ink";
}

function signedPercent(f: number) {
  return `${f >= 0 ? "+" : ""}${(f * 100).toFixed(2)}%`;
}

function Summary({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="px-1 py-5 sm:px-0 sm:pr-6">
      <dt className="text-sm text-ink-2">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold tabular">{children}</dd>
    </div>
  );
}

function Cell({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 sm:text-right">
      <p className="text-xs text-ink-2">{label}</p>
      <p className="mt-0.5 tabular font-medium">{children}</p>
    </div>
  );
}

function Empty({ title, action, children }: { title: string; action?: boolean; children: React.ReactNode }) {
  return (
    <div className="mt-8 rounded-lg border border-dashed border-line-strong px-5 py-12 text-center">
      <p className="font-medium">{title}</p>
      <p className="mx-auto mt-1 max-w-[52ch] text-sm text-ink-2">{children}</p>
      {action ? (
        <Link
          href="/vaults"
          className="mt-5 inline-flex h-10 items-center rounded-md bg-accent-fill px-4 text-sm font-medium text-on-accent hover:bg-accent-fill-hover"
        >
          Browse vaults
        </Link>
      ) : null}
    </div>
  );
}
