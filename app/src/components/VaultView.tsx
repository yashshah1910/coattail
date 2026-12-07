"use client";

import NumberFlow from "@number-flow/react";
import { useWallet } from "@solana/wallet-adapter-react";
import Link from "next/link";
import { useMemo } from "react";

import { marketLabel, marketParamsFor } from "@/config";
import { useNow, useVaultData } from "@/hooks/useVaultData";
import { navHistory, type EventRecord } from "@/lib/events";
import { formatCountdown, formatNumber, formatUsd, shortAddress } from "@/lib/format";
import { lotsToUnits, ticksToUsd, type LiveState } from "@/lib/phoenix";
import { explorerAddressUrl } from "@/lib/tx";
import { followerCount } from "@/lib/positions";
import { highWaterMark, type Vault } from "@/lib/vault";
import { Activity } from "./Activity";
import { DepositWithdraw } from "./DepositWithdraw";
import { HoldersPanel } from "./HoldersPanel";
import { NavChart } from "./NavChart";
import { RulesPanel } from "./RulesPanel";
import { ShareFollowLink } from "./ShareFollowLink";
import { StakeCapacity } from "./StakeCapacity";
import { Panel, StatusBadge } from "./ui";

export function VaultView({ address }: { address: string }) {
  const data = useVaultData(address);
  const { publicKey } = useWallet();
  const { vault, live, events } = data;
  const points = useMemo(() => navHistory(events), [events]);

  if (data.loading && !vault) return <PageMessage>Loading vault…</PageMessage>;
  if (!vault)
    return (
      <PageMessage>
        {data.error ?? "Vault not found."}
        <Link href="/vaults" className="mt-4 block font-medium text-accent-strong underline underline-offset-2">
          See all vaults
        </Link>
      </PageMessage>
    );

  const market = marketLabel(vault.phoenix.market);
  // Shares start at 1 USDC, so NAV per share minus one is the return since the first deposit.
  const sinceLaunch = live?.navKnown && live.totalShares > 0n ? live.navPerShare - 1 : null;
  const followers = followerCount(events, vault.caller);
  const isCaller = !!publicKey && publicKey.equals(vault.caller);

  return (
    <div className="pt-6 sm:pt-10">
      <nav aria-label="Breadcrumb" className="text-sm text-ink-2">
        <Link href="/vaults" className="hover:text-ink">
          Vaults
        </Link>
        <span aria-hidden className="px-1.5">
          /
        </span>
        <span className="text-ink">{shortAddress(vault.address)}</span>
      </nav>

      <header className="mt-3 flex flex-col gap-6 border-b border-line pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-3xl font-semibold sm:text-4xl">{market} vault</h1>
            <StatusBadge status={vault.status} />
          </div>
          <p className="mt-2 text-sm text-ink-2">
            Run by caller{" "}
            <a
              className="chain text-ink underline decoration-line underline-offset-4 hover:decoration-ink-2"
              href={explorerAddressUrl(vault.caller)}
              target="_blank"
              rel="noreferrer"
            >
              {shortAddress(vault.caller, 6)}
            </a>
            {isCaller ? (
              <>
                {" "}
                (you).{" "}
                <Link className="font-medium text-accent-strong underline underline-offset-2" href={`/vault/${address}/caller`}>
                  Caller console
                </Link>
              </>
            ) : null}
          </p>
          <div className="mt-3">
            <ShareFollowLink address={address} />
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-x-8 gap-y-4 sm:grid-cols-4 sm:text-right">
          <HeaderStat label="NAV per share">
            {!live ? "…" : live.navKnown ? <NumberFlow value={live.navPerShare} format={{ minimumFractionDigits: 4, maximumFractionDigits: 4 }} /> : <span className="text-ink-2">Unavailable</span>}
          </HeaderStat>
          <HeaderStat label="Since launch">
            {sinceLaunch === null ? (
              "…"
            ) : (
              <span className={sinceLaunch > 0.00005 ? "text-gain" : sinceLaunch < -0.00005 ? "text-loss" : ""}>
                <NumberFlow value={sinceLaunch} format={{ style: "percent", minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: "exceptZero" }} />
              </span>
            )}
          </HeaderStat>
          <HeaderStat label="Total value">
            {!live ? "…" : live.navKnown ? <NumberFlow value={Number(live.nav) / 1e6} format={{ style: "currency", currency: "USD", maximumFractionDigits: 0 }} /> : <span className="text-ink-2">Unavailable</span>}
          </HeaderStat>
          <HeaderStat label="Followers">
            <NumberFlow value={followers} />
          </HeaderStat>
        </dl>
      </header>

      <a
        href="#follow"
        className="mt-4 flex h-11 items-center justify-center rounded-md bg-accent-fill text-sm font-medium text-on-accent hover:bg-accent-fill-hover lg:hidden"
      >
        {vault.status === "Active" ? "Deposit or withdraw" : "Withdraw"}
      </a>

      {vault.status === "WindingDown" ? <WindingDownNotice vault={vault} /> : null}

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] xl:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="lg:col-start-1">
          <RulesPanel vault={vault} />
        </div>
        <aside className="space-y-6 self-start lg:sticky lg:top-24 lg:col-start-2 lg:row-span-4 lg:row-start-1">
          <DepositWithdraw vault={vault} live={live} events={events} onDone={data.refresh} />
          <StakeCapacity vault={vault} live={live} />
        </aside>
        <div className="lg:col-start-1">
          <PositionPanel vault={vault} live={live} events={events} />
        </div>
        <div className="lg:col-start-1">
          <HoldersPanel vault={vault} live={live} events={events} />
        </div>
        <div className="lg:col-start-1">
          <Panel title="NAV per share" description="What one share has been worth over time.">
            <NavChart points={points} current={live && !live.phoenixError ? live.navPerShare : null} hwm={highWaterMark(vault)} />
          </Panel>
        </div>
        <div className="lg:col-start-1">
          <Panel title="Activity" description="Latest deposits, withdrawals, trades and exit notices.">
            {data.eventsError ? (
              <p className="text-sm text-loss">Could not load events: {data.eventsError}</p>
            ) : (
              <Activity events={events} vault={vault} />
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}

export function PageMessage({ children }: { children: React.ReactNode }) {
  return <div className="py-24 text-center text-ink-2">{children}</div>;
}

export function WindingDownNotice({ vault }: { vault: Vault }) {
  const now = useNow();
  const left = Number(vault.callerUnlockTs) - now;
  return (
    <div role="status" className="mt-6 rounded-lg border border-caution/30 bg-caution-soft px-5 py-4 text-sm leading-relaxed text-ink">
      <p className="font-semibold text-caution">The caller has announced an exit.</p>
      <p className="mt-1 text-ink-2">
        The vault now only reduces its position and takes no new deposits. Followers can still withdraw at any time.{" "}
        {left > 0 ? (
          <>
            The caller can withdraw in <span className="tabular font-semibold text-ink">{formatCountdown(left)}</span>.
          </>
        ) : (
          <>The notice period is over; the caller can now withdraw.</>
        )}
      </p>
    </div>
  );
}

function PositionPanel({ vault, live, events }: { vault: Vault; live: LiveState | null; events: EventRecord[] }) {
  const m = marketParamsFor(vault.phoenix.market);
  const lastTrade = [...events].reverse().find((e) => e.event.name === "Traded");
  const fromEvent = lastTrade?.event.name === "Traded" ? lastTrade.event : null;

  const baseLots = live?.asset?.baseLots ?? fromEvent?.positionBaseLots ?? 0n;
  const markTicks = live?.asset?.markPriceTicks ?? fromEvent?.markPriceTicks ?? null;
  const size = lotsToUnits(baseLots, m);
  const equity = live?.margin ? Number(live.margin.equity) / 1e6 : fromEvent ? Number(fromEvent.equity) / 1e6 : null;
  const notional = live?.asset ? Math.abs(Number(live.asset.positionValue)) / 1e6 : markTicks ? Math.abs(size) * ticksToUsd(markTicks, m) : 0;
  const leverage = equity && equity > 0 ? notional / equity : 0;
  const pnl = live?.margin ? Number(live.margin.unrealizedPnl) / 1e6 : null;
  const source = live?.asset ? "Live from Phoenix" : fromEvent ? "As of the last trade" : null;

  return (
    <Panel
      title="Current position"
      description={source ? `${source}. Everyone in the vault holds this position pro rata.` : "No trades yet."}
    >
      <dl className="grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4">
        <Item label="Position">
          {size === 0 ? (
            "Flat"
          ) : (
            <>
              <span className={size > 0 ? "text-gain" : "text-loss"}>{size > 0 ? "Long" : "Short"}</span>{" "}
              {formatNumber(Math.abs(size), 4)} {m.symbol}
            </>
          )}
        </Item>
        <Item label="Mark price">{markTicks !== null ? formatUsd(ticksToUsd(markTicks, m)) : "Not available"}</Item>
        <Item label="Leverage" hint={`Cap ${vault.mandate.maxLeverageBps / 10_000}x`}>
          {formatNumber(leverage, 2)}x
        </Item>
        <Item label="Unrealized PnL">
          {pnl === null ? "Not available" : <span className={pnl < 0 ? "text-loss" : pnl > 0 ? "text-gain" : ""}>{formatUsd(pnl)}</span>}
        </Item>
      </dl>
    </Panel>
  );
}

function Item({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-sm text-ink-2">{label}</dt>
      <dd className="tabular mt-0.5 text-lg font-semibold">{children}</dd>
      {hint ? <dd className="text-xs text-ink-2">{hint}</dd> : null}
    </div>
  );
}

function HeaderStat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-sm text-ink-2">{label}</dt>
      <dd className="tabular text-2xl font-semibold sm:text-[1.75rem]">{children}</dd>
    </div>
  );
}
