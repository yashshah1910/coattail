"use client";

import NumberFlow from "@number-flow/react";
import { useWallet } from "@solana/wallet-adapter-react";
import { motion } from "motion/react";
import Link from "next/link";
import { useMemo, useSyncExternalStore } from "react";

import { marketLabel, marketParamsFor } from "@/config";
import { useTokenBalance } from "@/hooks/useTokenBalance";
import { useNow, useVaultData } from "@/hooks/useVaultData";
import { navHistory, type EventRecord, type NavPoint } from "@/lib/events";
import { bpsToMultiple, formatCountdown, formatDuration, formatNumber, formatUsd, shortAddress } from "@/lib/format";
import { lotsToUnits, ticksToUsd, type LiveState } from "@/lib/phoenix";
import { SPRING } from "@/lib/motion";
import { followerCount } from "@/lib/positions";
import { trackRecord } from "@/lib/trackRecord";
import { highWaterMark, navPerShareAfterFee, type Vault } from "@/lib/vault";
import { Activity } from "./Activity";
import { FlashValue } from "./motion/FlashValue";
import { CallerCard, useCallerProfile } from "./CallerProfile";
import { DepositWithdraw } from "./DepositWithdraw";
import { Discussion, useComments } from "./Discussion";
import { HoldersPanel } from "./HoldersPanel";
import { NavChart } from "./NavChart";
import { RulesPanel } from "./RulesPanel";
import { ShareFollowLink } from "./ShareFollowLink";
import { StakeCapacity } from "./StakeCapacity";
import { StopNotice } from "./StopLoss";
import { VaultAssistant } from "./VaultAssistant";
import { WhatIf } from "./WhatIf";
import { Panel, StatusBadge, cx } from "./ui";

const TABS = [
  { id: "overview", label: "Overview" },
  { id: "rules", label: "Rules" },
  { id: "holders", label: "Holders" },
  { id: "activity", label: "Activity" },
  { id: "discussion", label: "Discussion" },
] as const;
type TabId = (typeof TABS)[number]["id"];

/** The open tab lives in the URL hash (#tab-rules), so tabs can be linked and Back works. */
function useHashTab(): [TabId, (t: TabId) => void] {
  const hash = useSyncExternalStore(
    (cb) => {
      window.addEventListener("hashchange", cb);
      return () => window.removeEventListener("hashchange", cb);
    },
    () => window.location.hash,
    () => "",
  );
  const fromHash = hash.replace(/^#tab-/, "");
  const tab = (TABS.find((t) => t.id === fromHash)?.id ?? "overview") as TabId;
  return [tab, (t) => (window.location.hash = t === "overview" ? "" : `tab-${t}`)];
}

export function VaultView({ address }: { address: string }) {
  const data = useVaultData(address);
  const { publicKey } = useWallet();
  const { vault, live, events } = data;
  const points = useMemo(() => navHistory(events), [events]);
  const tokenShares = useTokenBalance(publicKey, vault?.shareMint ?? null, events.length);
  const { profile } = useCallerProfile(address);
  const { comments, refresh: refreshComments } = useComments(address);
  const [tab, setTab] = useHashTab();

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
  const isCaller = !!publicKey && publicKey.equals(vault.caller);
  // What a share is priced at right now: after the caller's profit share on gains above the
  // high-water mark, as every deposit and withdrawal prices it, so the header matches the quotes.
  const navNow = live?.navKnown ? navPerShareAfterFee(vault, live.nav, live.totalShares) : null;
  // Shares start at 1 USDC, so NAV per share minus one is the return since the first deposit.
  const sinceLaunch = navNow !== null && live && live.totalShares > 0n ? navNow - 1 : null;
  const followers = followerCount(events, vault.caller);
  const myShares = tokenShares === null ? null : tokenShares + (isCaller ? vault.callerShares : 0n);
  const title = profile?.name ? `${profile.name}'s ${market} vault` : `${market} vault`;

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

      <header className="mt-3 flex flex-col gap-6 border-b border-line pb-6 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-3xl font-semibold sm:text-4xl">{title}</h1>
            <StatusBadge status={vault.status} />
          </div>
          <div className="mt-4">
            <CallerCard caller={vault.caller.toBase58()} profile={profile} />
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <ShareFollowLink address={address} />
            {isCaller ? (
              <Link className="text-sm font-medium text-accent-strong underline underline-offset-2" href={`/vault/${address}/caller`}>
                You run this vault: open the caller console
              </Link>
            ) : null}
          </div>
        </div>
        <dl className="grid shrink-0 grid-cols-2 gap-x-8 gap-y-4 sm:grid-cols-4 lg:text-right">
          <HeaderStat label="NAV per share">
            {!live ? "…" : navNow !== null ? <NumberFlow value={navNow} format={{ minimumFractionDigits: 4, maximumFractionDigits: 4 }} /> : <span className="text-ink-2">Unavailable</span>}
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
            {data.eventsLoaded ? <NumberFlow value={followers} /> : "…"}
          </HeaderStat>
        </dl>
      </header>

      <InShort vault={vault} live={live} followers={data.eventsLoaded ? followers : null} />

      {/* Phones: the main action stays in reach while reading the tabs. */}
      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-paper/95 px-4 py-3 backdrop-blur-md lg:hidden">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
          <div className="min-w-0 text-sm">
            <p className="text-ink-2">{myShares && myShares > 0n ? "Your position" : "Since launch"}</p>
            <p className="tabular font-semibold text-ink">
              {myShares && myShares > 0n && live?.navKnown
                ? // Same pricing as a withdrawal: after any profit share that is due.
                  formatUsd((Number(myShares) / 1e6) * navPerShareAfterFee(vault, live.nav, live.totalShares))
                : sinceLaunch === null
                  ? "…"
                  : `${sinceLaunch >= 0 ? "+" : ""}${(sinceLaunch * 100).toFixed(2)}%`}
            </p>
          </div>
          <a
            href="#follow"
            className="flex h-11 shrink-0 items-center justify-center rounded-md bg-accent-fill px-5 text-sm font-medium text-on-accent hover:bg-accent-fill-hover"
          >
            {vault.status === "Active" ? (myShares && myShares > 0n ? "Add or withdraw" : "Deposit") : "Withdraw"}
          </a>
        </div>
      </div>

      {vault.status === "WindingDown" ? <WindingDownNotice vault={vault} /> : null}

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] xl:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="min-w-0 space-y-6 lg:col-start-1">
          <div role="tablist" aria-label="Vault sections" className="-mx-1 flex gap-1 overflow-x-auto border-b border-line px-1">
            {TABS.map((t, i) => (
              <button
                key={t.id}
                id={`vault-tab-${t.id}`}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                aria-controls={`vault-panel-${t.id}`}
                tabIndex={tab === t.id ? 0 : -1}
                onClick={() => setTab(t.id)}
                onKeyDown={(e) => {
                  if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
                  const next = TABS[(i + (e.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length];
                  setTab(next.id);
                  document.getElementById(`vault-tab-${next.id}`)?.focus();
                }}
                className={cx(
                  "relative shrink-0 px-3 pb-3 pt-1 text-sm font-medium transition-colors",
                  tab === t.id ? "text-ink" : "text-ink-2 hover:text-ink",
                )}
              >
                {t.label}
                {t.id === "discussion" && comments && comments.length > 0 ? <span className="ml-1.5 text-xs text-ink-2">{comments.length}</span> : null}
                {tab === t.id ? (
                  <motion.span aria-hidden layoutId="vault-tab-underline" className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-accent" transition={SPRING} />
                ) : null}
              </button>
            ))}
          </div>

          <div role="tabpanel" id={`vault-panel-${tab}`} aria-labelledby={`vault-tab-${tab}`} className="space-y-6">
            {tab === "overview" ? (
              <>
                <PositionPanel vault={vault} live={live} events={events} eventsLoaded={data.eventsLoaded} />
                <WhatIf vault={vault} live={live} myShares={myShares} />
                <Panel title="Track record" description="From this vault's own history on Solana: what a share has been worth, and how the caller has traded.">
                  <TrackRecordStats events={events} points={points} live={live} loaded={data.eventsLoaded} />
                  <NavChart points={points} current={live && !live.phoenixError ? navNow : null} hwm={highWaterMark(vault)} />
                </Panel>
                <VaultAssistant address={address} />
              </>
            ) : tab === "rules" ? (
              <RulesPanel vault={vault} />
            ) : tab === "holders" ? (
              <HoldersPanel vault={vault} live={live} events={events} />
            ) : tab === "activity" ? (
              <Panel title="Activity" description="Latest deposits, withdrawals, trades and exit notices.">
                {data.eventsError ? <p className="text-sm text-loss">Could not load events: {data.eventsError}</p> : <Activity events={events} vault={vault} />}
              </Panel>
            ) : (
              <Discussion address={address} comments={comments} onPosted={refreshComments} />
            )}
          </div>
        </div>
        <aside className="space-y-6 self-start lg:sticky lg:top-24 lg:col-start-2 lg:row-start-1">
          <StopNotice vault={vault} live={live} onDone={data.refresh} />
          <DepositWithdraw vault={vault} live={live} events={events} onDone={data.refresh} />
          <StakeCapacity vault={vault} live={live} />
        </aside>
      </div>
    </div>
  );
}

/** The vault in one or two plain sentences, built from live numbers. */
function InShort({ vault, live, followers }: { vault: Vault; live: LiveState | null; followers: number | null }) {
  if (!live?.navKnown) return null;
  const m = marketParamsFor(vault.phoenix.market);
  const cap = bpsToMultiple(vault.mandate.maxLeverageBps);
  let position = "It has no open position right now.";
  if (live.asset && live.margin) {
    const size = lotsToUnits(live.asset.baseLots, m);
    if (size !== 0) {
      const equity = Number(live.margin.equity) / 1e6;
      const lev = equity > 0 ? (Math.abs(size) * ticksToUsd(live.asset.markPriceTicks, m)) / equity : 0;
      position = `It is ${size > 0 ? "long" : "short"} ${formatNumber(Math.abs(size), 2)} ${m.symbol} at ${formatNumber(lev, 1)}x leverage (the cap is ${cap}), and every holder owns a slice of that one position.`;
    }
  }
  // Followers come from the event history, which loads after the vault itself.
  const people = followers === null ? "" : followers === 0 ? "No followers yet." : `${followers} ${followers === 1 ? "follower" : "followers"} so far.`;
  return (
    <p className="mt-5 max-w-[72ch] text-[1.0625rem] leading-relaxed text-ink-2">
      <span className="font-medium text-ink">In short:</span> {position} {people}
    </p>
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
        The vault now only reduces its position and takes no new deposits. Followers can still withdraw.{" "}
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

function PositionPanel({
  vault,
  live,
  events,
  eventsLoaded,
}: {
  vault: Vault;
  live: LiveState | null;
  events: EventRecord[];
  eventsLoaded: boolean;
}) {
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
      description={
        source
          ? `${source}. Everyone in the vault holds this position pro rata.`
          : eventsLoaded
            ? "No trades yet."
            : "Reading the position…"
      }
    >
      <dl className="grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-[1.5fr_1fr_1fr_1fr]">
        <Item label="Position">
          {size === 0 ? (
            "Flat"
          ) : (
            <span className="whitespace-nowrap">
              <span className={size > 0 ? "text-gain" : "text-loss"}>{size > 0 ? "Long" : "Short"}</span>{" "}
              {formatNumber(Math.abs(size), 4)} {m.symbol}
            </span>
          )}
        </Item>
        <Item label="Mark price">
          {markTicks !== null ? <FlashValue value={Number(markTicks)}>{formatUsd(ticksToUsd(markTicks, m))}</FlashValue> : "Not available"}
        </Item>
        <Item label="Leverage" hint={`Cap ${vault.mandate.maxLeverageBps / 10_000}x`}>
          {formatNumber(leverage, 2)}x
        </Item>
        <Item label="Unrealized PnL">
          {pnl === null ? (
            "Not available"
          ) : (
            <FlashValue value={pnl}>
              <span className={pnl < 0 ? "text-loss" : pnl > 0 ? "text-gain" : ""}>{formatUsd(pnl)}</span>
            </FlashValue>
          )}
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

function TrackRecordStats({ events, points, live, loaded }: { events: EventRecord[]; points: NavPoint[]; live: LiveState | null; loaded: boolean }) {
  const now = useNow();
  const series = [...points.map((p) => p.navPerShare), ...(live?.navKnown ? [live.navPerShare] : [])];
  const r = trackRecord(events, series);
  const items: { label: string; value: string; hint: string }[] = [
    {
      label: "Running for",
      value: r.since ? formatDuration(Math.max(60, now - r.since)).split(" ").slice(0, 2).join(" ") : "Not yet",
      hint: r.since ? `Since ${new Date(r.since * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}` : "No deposits yet",
    },
    { label: "Trades", value: String(r.trades), hint: r.reducingShare === null ? "None yet" : `${Math.round(r.reducingShare * 100)}% reduced the position` },
    { label: "Biggest drop", value: `${(r.maxDrawdown * 100).toFixed(1)}%`, hint: "Largest fall from a high, per share" },
    { label: "New highs paid", value: String(r.profitSharePaid), hint: "Times the caller earned a profit share" },
  ];
  return (
    <dl className="mb-6 grid grid-cols-2 gap-px overflow-hidden rounded-md border border-line bg-line sm:grid-cols-4">
      {items.map((it) => (
        <div key={it.label} className="bg-sunken px-3 py-2.5">
          <dt className="text-xs text-ink-2">{it.label}</dt>
          <dd className="mt-0.5 tabular text-lg font-semibold text-ink">{loaded ? it.value : "…"}</dd>
          <dd className="text-xs text-ink-2">{loaded ? it.hint : "Reading the history"}</dd>
        </div>
      ))}
    </dl>
  );
}
