"use client";

import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { COATTAIL_BUILDER_FEE_BPS, PHOENIX_COMPUTE_UNITS, TELEGRAM_BOT, marketParamsFor, type MarketParams } from "@/config";
import { useNow, useVaultData } from "@/hooks/useVaultData";
import { useTokenBalance } from "@/hooks/useTokenBalance";
import {
  SIDE_ASK,
  SIDE_BID,
  callerDepositIx,
  callerWithdrawIx,
  closeVaultIx,
  findTradeBudget,
  OPENING_BUDGET_BPS,
  MONTHLY_BUDGET_BPS,
  findMonthlyBudget,
  monthlyBudgetUsed,
  tradeBudgetUsed,
  cancelExitIx,
  computeBudgetIx,
  createAtaIdempotentIx,
  PROGRAM_ERRORS,
  requestExitIx,
  tradeIx,
} from "@/lib/coattail";
import {
  bpsToMultiple,
  bpsToPercent,
  formatCountdown,
  formatDuration,
  formatNumber,
  formatShares,
  formatUnits,
  formatUsd,
  formatUsdc,
  parseUnits,
  shortAddress,
} from "@/lib/format";
import {
  lotsToUnits,
  priceBandTicks,
  tickUsd,
  ticksToUsd,
  unitsToLots,
  usdToTicks,
  withinBand,
  type LiveState,
} from "@/lib/phoenix";
import { toFormFill, type FormFill, type OrderContext, type ParsedOrder } from "@/lib/orderText";
import { selfDeal, type SelfDealResult } from "@/lib/sandboxClient";
import { SNAPSHOT } from "@/lib/snapshot";
import { explainError, programErrorCode, sendAndConfirm } from "@/lib/tx";
import { minPayout } from "@/lib/withdrawals";
import { ConstraintRail, type RailState, type RailStep } from "./ConstraintRail";
import { ProfileEditor } from "./ProfileEditor";
import { CallerStopPanel, sendVaultOrder } from "./StopLoss";
import { PageMessage } from "./VaultView";
import { BPS, USDC_DECIMALS, type Vault } from "@/lib/vault";
import { Button, Field, Panel, Segmented, StatusBadge, TxNotice, cx, inputClass, type TxState } from "./ui";

export function CallerConsole({ address }: { address: string }) {
  const data = useVaultData(address, { events: false });
  const { publicKey } = useWallet();
  const { vault, live } = data;
  const [params, setParams] = useState<MarketParams | null>(null);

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

  const isCaller = !!publicKey && publicKey.equals(vault.caller);
  const market = params ?? marketParamsFor(vault.phoenix.market);

  return (
    <div className="pt-6 sm:pt-10">
      <nav aria-label="Breadcrumb" className="text-sm text-ink-2">
        <Link href="/vaults" className="hover:text-ink">
          Vaults
        </Link>
        <span aria-hidden className="px-1.5">/</span>
        <Link href={`/vault/${address}`} className="hover:text-ink">
          {shortAddress(vault.address)}
        </Link>
        <span aria-hidden className="px-1.5">/</span>
        <span className="text-ink">Caller console</span>
      </nav>
      <header className="mt-3 flex flex-wrap items-center gap-3 border-b border-line pb-6">
        <h1 className="text-3xl font-semibold sm:text-4xl">Caller console</h1>
        <StatusBadge status={vault.status} />
      </header>

      {!isCaller ? (
        <div role="status" className="mt-6 rounded-lg border border-line bg-surface px-5 py-4 text-sm leading-relaxed">
          <p className="font-medium">Only this vault&rsquo;s caller can use these controls.</p>
          <p className="mt-1 text-ink-2">
            Connect the caller wallet <span className="tabular text-ink">{shortAddress(vault.caller, 6)}</span>. Anyone
            else who tries is rejected by the program.
          </p>
        </div>
      ) : null}

      {isCaller && vault.callerShares === 0n ? (
        <div role="status" className="mt-6 rounded-lg border border-accent/40 bg-accent-soft px-5 py-4 text-sm leading-relaxed">
          <p className="font-medium text-ink">Start by adding your stake.</p>
          <p className="mt-1 text-ink-2">
            The vault opens to followers once you put in your own USDC, and it can hold up to{" "}
            {formatNumber(10_000 / vault.mandate.minCallerStakeBps, 0)}x your stake. Until then there is nothing to trade.
          </p>
        </div>
      ) : null}

      <fieldset disabled={!isCaller} className="mt-6 grid min-w-0 gap-6 disabled:opacity-60 lg:grid-cols-[minmax(0,1fr)_22rem] xl:grid-cols-[minmax(0,1fr)_24rem]">
        <legend className="sr-only">Caller controls</legend>
        <div className="min-w-0 space-y-6">
          <TradePanel vault={vault} live={live} market={market} onDone={data.refresh} />
          {SNAPSHOT && vault.status === "Active" ? <SelfDealPanel vault={vault} onDone={data.refresh} /> : null}
          {market.verified === false ? <MarketParamsEditor value={market} onChange={setParams} /> : null}
        </div>
        <div className="space-y-6">
          <StakePanel vault={vault} live={live} onDone={data.refresh} />
          {vault.status !== "Closed" ? <CallerStopPanel vault={vault} live={live} market={market} onDone={data.refresh} /> : null}
          <ProfileEditor address={address} />
          <GroupAlertsPanel address={address} />
          <ExitPanel vault={vault} live={live} onDone={data.refresh} />
        </div>
      </fieldset>
    </div>
  );
}

/** Add the bot to the caller's Telegram group: every trade, exit notice and closing is posted there. */
function GroupAlertsPanel({ address }: { address: string }) {
  return (
    <Panel title="Post your trades in Telegram" description="Add the bot to your group, and every trade, exit notice and closing is posted there with the fill followers got.">
      <a
        href={`https://t.me/${TELEGRAM_BOT}?startgroup=a_${address}`}
        target="_blank"
        rel="noreferrer"
        className="inline-flex h-9 items-center rounded-md border border-line-strong px-3 text-sm font-medium text-ink transition-colors hover:border-ink-2"
      >
        Add the bot to a group
      </a>
      {SNAPSHOT ? (
        <p className="mt-3 text-xs leading-relaxed text-ink-2">
          In the sandbox, tap the bot&rsquo;s &ldquo;Connect my sandbox&rdquo; button once so this browser&rsquo;s trades reach the group.
        </p>
      ) : null}
    </Panel>
  );
}

// ---------- Trade ----------

function TradePanel({
  vault,
  live,
  market,
  onDone,
}: {
  vault: Vault;
  live: LiveState | null;
  market: MarketParams;
  onDone: () => void;
}) {
  const { connection } = useConnection();
  const wallet = useWallet();
  const [sideChoice, setSide] = useState<"buy" | "sell" | null>(null);
  const [size, setSize] = useState("");
  const [price, setPrice] = useState("");
  const [reduceOnlyChoice, setReduceOnly] = useState(false);
  const [tx, setTx] = useState<TxState>({ kind: "idle" });
  const [rail, setRail] = useState<RailState>({ phase: "idle" });
  const [lastFill, setLastFill] = useState<{ side: "buy" | "sell"; units: number; limit: number; reduceOnly: boolean } | null>(null);
  const [viaFlight, setViaFlight] = useState<boolean | null>(null);
  // Today's allowance for fills away from the mark, read from the vault's trade-budget account.
  const [budgetRaw, setBudgetRaw] = useState<{ data: Uint8Array | null; monthly: Uint8Array | null } | null>(null);
  const budgetKey = `${vault.address.toBase58()}:${live?.margin?.equity ?? ""}:${rail.phase}`;
  useEffect(() => {
    let alive = true;
    connection
      .getMultipleAccountsInfo([findTradeBudget(vault.address), findMonthlyBudget(vault.address)])
      .then(([info, monthly]) => {
        if (!alive) return;
        setBudgetRaw({ data: info ? new Uint8Array(info.data) : null, monthly: monthly ? new Uint8Array(monthly.data) : null });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connection, budgetKey]);
  const now = useNow();
  const equityUsd = live?.margin ? Math.max(0, Number(live.margin.equity)) / 1e6 : null;
  const budget =
    budgetRaw && equityUsd !== null
      ? {
          used: Number(tradeBudgetUsed(budgetRaw.data, now)) / 1e6,
          cap: (equityUsd * OPENING_BUDGET_BPS) / 10_000,
          month: Number(monthlyBudgetUsed(budgetRaw.monthly, now)) / 1e6,
          monthCap: (equityUsd * MONTHLY_BUDGET_BPS) / 10_000,
        }
      : null;

  const winding = vault.status === "WindingDown";
  const reduceOnly = reduceOnlyChoice || winding;
  const mark = live?.asset?.markPriceTicks ?? null;
  const band = mark !== null ? priceBandTicks(mark, vault.mandate.priceBandBps) : null;

  const sizeNum = Number(size);
  const lots = size && Number.isFinite(sizeNum) && sizeNum > 0 ? unitsToLots(sizeNum, market) : null;
  const priceNum = Number(price);
  const ticks = price && Number.isFinite(priceNum) && priceNum > 0 ? usdToTicks(priceNum, market) : null;

  const markUsd = mark !== null ? ticksToUsd(mark, market) : null;
  let sizeError: string | null = null;
  let sizeHint: string =
    lots && markUsd !== null
      ? `About ${formatUsd(lotsToUnits(lots, market) * markUsd)} at the mark.`
      : `Steps of ${lotsToUnits(1, market)} ${market.symbol}.`;
  if (size && (lots === null || lots <= 0n)) sizeError = `Enter a size of at least ${lotsToUnits(1, market)} ${market.symbol}.`;
  else if (lots !== null && Math.abs(lotsToUnits(lots, market) - sizeNum) > 1e-9)
    sizeHint = `Rounded to ${lotsToUnits(lots, market)} ${market.symbol}; size moves in steps of ${lotsToUnits(1, market)}.`;

  // Largest order on each side that keeps leverage under the cap, with a 2% cushion for fees and
  // the mark moving. A reduce-only order can at most close the position.
  const step = lotsToUnits(1, market);
  const posUnits = live?.asset ? lotsToUnits(live.asset.baseLots, market) : 0;
  // Until the caller picks, a winding-down vault defaults to the side that reduces its position.
  const side: "buy" | "sell" = sideChoice ?? (vault.status === "WindingDown" && posUnits > 0 ? "sell" : "buy");
  const maxFor = (s: "buy" | "sell", reduce: boolean): number | null => {
    if (!live?.margin || !live.asset || markUsd === null || markUsd <= 0) return null;
    const equity = Number(live.margin.equity) / 1e6;
    const maxPos = ((vault.mandate.maxLeverageBps / BPS) * equity * 0.98) / markUsd;
    const raw = reduce ? (s === "buy" ? Math.max(0, -posUnits) : Math.max(0, posUnits)) : s === "buy" ? maxPos - posUnits : maxPos + posUnits;
    return Math.max(0, Math.floor(raw / step) * step);
  };
  const maxUnits = maxFor(side, reduceOnly || winding);
  // Closing: whichever side shrinks the position, whatever side is selected now.
  const closeSide: "buy" | "sell" = posUnits < 0 ? "buy" : "sell";
  const closeUnits = reduceOnly || winding ? maxFor(closeSide, true) : null;

  let priceError: string | null = null;
  if (price && ticks === null) priceError = "Enter a price in USD.";
  else if (ticks !== null && mark !== null && !withinBand(ticks, mark, vault.mandate.priceBandBps))
    priceError = `Outside the ±${bpsToPercent(vault.mandate.priceBandBps)} band. The program would reject it (OutsidePriceBand).`;

  // Rough post-trade leverage, for a warning only. The program checks the real number after the fill.
  let leverageNote: string | null = null;
  if (live?.margin && live.asset && lots && mark !== null && !reduceOnly) {
    const pos = live.asset.baseLots + (side === "buy" ? lots : -lots);
    const notional = Math.abs(lotsToUnits(pos, market)) * ticksToUsd(mark, market);
    const equity = Number(live.margin.equity) / 1e6;
    if (equity > 0) {
      const lev = notional / equity;
      const cap = vault.mandate.maxLeverageBps / BPS;
      leverageNote =
        lev > cap
          ? `About ${formatNumber(lev, 2)}x after this trade, above the ${bpsToMultiple(vault.mandate.maxLeverageBps)} cap. It will fail with LeverageTooHigh.`
          : `About ${formatNumber(lev, 2)}x after this trade (cap ${bpsToMultiple(vault.mandate.maxLeverageBps)}).`;
    }
  }

  // Never convert prices and sizes with guessed units: wait until the market's orderbook has been read.
  const unitsKnown = market.verified !== false;
  // A reduce-only order on a flat vault has nothing to reduce; Phoenix would refuse it.
  const nothingToReduce = reduceOnly && live?.asset?.baseLots === 0n;
  const ready = unitsKnown && lots !== null && lots > 0n && ticks !== null && !priceError && mark !== null && !nothingToReduce;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!wallet.publicKey || !ready || lots === null || ticks === null) return;
    setTx({ kind: "pending", message: "Approve the order in your wallet." });
    setRail({ phase: "running" });
    try {
      const signer = wallet.publicKey;
      const { signature, viaFlight: routed } = await sendVaultOrder(connection, wallet, (flight) =>
        tradeIx(vault, {
          signer,
          side: side === "buy" ? SIDE_BID : SIDE_ASK,
          baseLots: lots,
          limitPriceTicks: ticks,
          reduceOnly,
          viaFlight: flight,
        }),
      );
      setViaFlight(routed);
      setTx({ kind: "idle" });
      setRail({ phase: "passed", signature });
      setLastFill({ side, units: lotsToUnits(lots, market), limit: ticksToUsd(ticks, market), reduceOnly });
      // The fill moved the mark, so the old limit may now sit outside the band: pick a fresh one.
      setPrice("");
      onDone();
    } catch (err) {
      const code = programErrorCode(err);
      const ours = code !== null && code >= 6000 ? PROGRAM_ERRORS[code - 6000] : undefined;
      const at = ours ? STEP_FOR_ERROR[ours.name] : code !== null ? 3 : undefined;
      if (at !== undefined) {
        setTx({ kind: "idle" });
        setRail({
          phase: "failed",
          at,
          errorName: ours?.name ?? `Phoenix error ${code}`,
          message: ours?.message ?? "Phoenix did not accept the order.",
        });
      } else {
        setRail({ phase: "idle" });
        setTx({ kind: "error", message: explainError(err) });
      }
    }
  }

  const steps: RailStep[] = [
    {
      key: "caller",
      label: "You sign as this vault's caller",
      detail: <span className="chain">{shortAddress(vault.caller)}</span>,
    },
    { key: "market", label: `The market is ${market.symbol}-PERP, the only one this vault may trade` },
    {
      key: "band",
      label: `Limit price is within ±${bpsToPercent(vault.mandate.priceBandBps)} of the mark, read before the order`,
      detail: band ? `${formatUsd(ticksToUsd(band.lo, market))} to ${formatUsd(ticksToUsd(band.hi, market))}` : undefined,
    },
    {
      key: "fill",
      label: "Phoenix fills one order for the whole vault, or cancels it",
      detail: lots && ticks ? `${side === "buy" ? "Buy" : "Sell"} ${formatNumber(lotsToUnits(lots, market), 2)} ${market.symbol}, limit ${formatUsd(ticksToUsd(ticks, market))}` : undefined,
    },
    {
      key: "leverage",
      label: reduceOnly
        ? "Leverage cap does not apply: the order can only reduce risk"
        : `Leverage after the fill is at most ${bpsToMultiple(vault.mandate.maxLeverageBps)}`,
      detail: rail.phase !== "passed" && !reduceOnly && leverageNote ? leverageNote.replace(/ It will fail with LeverageTooHigh\.$/, "") : undefined,
    },
    {
      key: "budget",
      label: reduceOnly
        ? "Daily limit does not apply: closing trades can always cut risk"
        : "New risk: fills away from the mark cost at most 0.5% of the vault over 24 hours",
      detail: budget && !reduceOnly ? `Used ${formatUsd(budget.used)} of ${formatUsd(budget.cap)} in the last 24 hours` : undefined,
    },
    {
      key: "month",
      label: "Fills away from the mark hand others at most 1% of the vault over 30 days",
      detail: budget ? `${formatUsd(budget.month)} of ${formatUsd(budget.monthCap)} in the last 30 days` : undefined,
    },
    {
      key: "fee",
      label: `Coattail's fee: ${COATTAIL_BUILDER_FEE_BPS} bps on the fill, through Phoenix Flight, on top of Phoenix's own`,
      detail:
        rail.phase === "passed" && viaFlight === false
          ? "Flight couldn't take this order (Phoenix pauses collateral moves for a moment after a deposit), so it went straight to Phoenix with no Coattail fee."
          : lots && ticks
            ? `About ${formatUsd((lotsToUnits(lots, market) * ticksToUsd(ticks, market) * COATTAIL_BUILDER_FEE_BPS) / 10_000)} on this order. The program fixes who receives it, so you can't pay yourself on the vault's volume.`
            : undefined,
    },
  ];

  return (
    <Panel
      title="Trade for the vault"
      description="Immediate-or-cancel order for the whole vault. Your stake and every follower's get the same fill."
      action={
        <Button type="button" variant="quiet" onClick={onDone} className="h-8 whitespace-nowrap px-2">
          Refresh mark
        </Button>
      }
    >
      <div className="grid gap-3 rounded-md border border-line bg-sunken p-4 text-sm sm:grid-cols-3">
        <div>
          <p className="text-ink-2">Mark price</p>
          <p className="tabular mt-0.5 text-lg font-semibold">{mark !== null ? formatUsd(ticksToUsd(mark, market)) : live ? "Unavailable" : "…"}</p>
        </div>
        <div className="sm:col-span-2">
          <p className="text-ink-2">Allowed limit prices (±{bpsToPercent(vault.mandate.priceBandBps)})</p>
          <p className="tabular mt-0.5 text-lg font-semibold">
            {band ? `${formatUsd(ticksToUsd(band.lo, market))} to ${formatUsd(ticksToUsd(band.hi, market))}` : live ? "Unavailable" : "…"}
          </p>
        </div>
        {live?.asset ? (
          <p className="text-ink-2 sm:col-span-3">
            Vault position now:{" "}
            <span className="tabular font-medium text-ink">
              {live.asset.baseLots === 0n
                ? "flat"
                : `${live.asset.baseLots > 0n ? "long" : "short"} ${formatNumber(Math.abs(lotsToUnits(live.asset.baseLots, market)), 4)} ${market.symbol}`}
            </span>
          </p>
        ) : null}
        {live?.phoenixError ? <p className="text-caution sm:col-span-3">{live.phoenixError}.</p> : null}
      </div>

      <form onSubmit={submit} className="mt-5 space-y-4">
        {markUsd !== null && band ? (
          <DescribeOrder
            symbol={market.symbol}
            context={{
              position: posUnits,
              mark: markUsd,
              bandLo: ticksToUsd(band.lo, market),
              bandHi: ticksToUsd(band.hi, market),
              maxBuy: maxFor("buy", winding) ?? 0,
              maxSell: maxFor("sell", winding) ?? 0,
              step,
            }}
            onFill={(f) => {
              setSide(f.side);
              setSize(f.size);
              setPrice(f.price);
              setReduceOnly(f.reduceOnly);
              setRail({ phase: "idle" });
            }}
          />
        ) : null}
        <Segmented<"buy" | "sell">
          label="Side"
          value={side}
          onChange={setSide}
          options={[
            { value: "buy", label: "Buy / long" },
            { value: "sell", label: "Sell / short" },
          ]}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Size"
            suffix={market.symbol}
            error={sizeError}
            hint={
              <>
                {sizeHint}{" "}
                {closeUnits !== null && closeUnits > 0 ? (
                  <button
                    type="button"
                    className="font-medium text-accent-strong underline underline-offset-2"
                    onClick={() => {
                      // The whole position, on the side that closes it, at the band edge so it fills.
                      setSide(closeSide);
                      setSize(String(Number(closeUnits.toFixed(6))));
                      if (band) setPrice(String(ticksToUsd(closeSide === "buy" ? band.hi : band.lo, market)));
                      setRail({ phase: "idle" });
                    }}
                  >
                    Close all
                  </button>
                ) : !(reduceOnly || winding) && maxUnits !== null && maxUnits > 0 ? (
                  <button
                    type="button"
                    className="font-medium text-accent-strong underline underline-offset-2"
                    onClick={() => {
                      setSize(String(Number(maxUnits.toFixed(6))));
                      setRail({ phase: "idle" });
                    }}
                  >
                    Max within the cap
                  </button>
                ) : null}
              </>
            }
          >
            {(id, d) => (
              <input
                id={id}
                aria-describedby={d}
                inputMode="decimal"
                autoComplete="off"
                placeholder="0.00"
                className={`${inputClass} pr-16`}
                value={size}
                onChange={(e) => {
                  setSize(e.target.value);
                  setRail({ phase: "idle" });
                }}
              />
            )}
          </Field>
          <Field
            label="Limit price"
            suffix="USD"
            error={priceError}
            hint={
              <>
                {ticks !== null && markUsd
                  ? `${formatNumber(Math.abs((ticksToUsd(ticks, market) / markUsd - 1) * 100), 2)}% ${ticksToUsd(ticks, market) >= markUsd ? "above" : "below"} the mark. `
                  : `Prices move in steps of ${formatUsd(tickUsd(market), 2)}. `}
                {band ? (
                  <button
                    type="button"
                    className="font-medium text-accent-strong underline underline-offset-2"
                    onClick={() => setPrice(String(ticksToUsd(side === "buy" ? band.hi : band.lo, market)))}
                  >
                    Use band edge
                  </button>
                ) : null}
              </>
            }
          >
            {(id, d) => (
              <input
                id={id}
                aria-describedby={d}
                aria-invalid={!!priceError || undefined}
                inputMode="decimal"
                autoComplete="off"
                placeholder={mark !== null ? ticksToUsd(mark, market).toFixed(2) : "0.00"}
                className={`${inputClass} pr-16`}
                value={price}
                onChange={(e) => {
                  setPrice(e.target.value);
                  setRail({ phase: "idle" });
                }}
              />
            )}
          </Field>
        </div>
        <label className="flex items-start gap-3 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 size-4 accent-[var(--accent)]"
            checked={reduceOnly}
            disabled={winding}
            onChange={(e) => setReduceOnly(e.target.checked)}
          />
          <span>
            <span className="font-medium">Reduce only</span>
            <span className="block text-ink-2">
              {winding
                ? "Always on while the vault is winding down."
                : "The order can only shrink the current position, never flip or grow it."}
            </span>
          </span>
        </label>
        {leverageNote ? (
          <p className={cx("text-sm", leverageNote.includes("fail") ? "text-loss" : "text-ink-2")}>{leverageNote}</p>
        ) : null}
        {!unitsKnown ? (
          <p className="text-sm text-caution">
            This market&rsquo;s tick and lot sizes haven&rsquo;t been read from Phoenix yet, so trading is paused. Refresh, or
            set them under Market units below this panel.
          </p>
        ) : null}
        <Button type="submit" size="lg" className="w-full sm:w-auto" busy={tx.kind === "pending"} disabled={!ready}>
          {side === "buy" ? "Place buy order" : "Place sell order"}
        </Button>
        {!ready && unitsKnown && tx.kind !== "pending" ? (
          <p className="mt-2 text-xs text-ink-2">
            {nothingToReduce
              ? "The vault is flat and can only reduce risk, so there is nothing to trade."
              : !(lots !== null && lots > 0n)
                ? "Enter a size to place the order."
                : ticks === null
                  ? "Enter a limit price, or use the band edge, to place the order."
                  : priceError
                    ? "Bring the limit price inside the band to place the order."
                    : "Waiting for the mark price."}
          </p>
        ) : null}
        <TxNotice state={tx} />
        <ConstraintRail steps={steps} state={rail} />
        {rail.phase === "passed" && lastFill ? (
          <SharePost
            text={[
              `${lastFill.side === "buy" ? "Bought" : "Sold"} ${formatNumber(lastFill.units, 2)} ${market.symbol} for the vault, limit ${formatUsd(lastFill.limit)}${lastFill.reduceOnly ? " (reducing)" : ""}.`,
              live?.asset
                ? `Vault is now ${live.asset.baseLots === 0n ? "flat" : `${live.asset.baseLots > 0n ? "long" : "short"} ${formatNumber(Math.abs(lotsToUnits(live.asset.baseLots, market)), 2)} ${market.symbol}`}.`
                : "",
              "Every follower got the same fill. Rules enforced on-chain:",
              typeof window !== "undefined" ? `${window.location.origin}/vault/${vault.address.toBase58()}` : "",
            ]
              .filter(Boolean)
              .join(" ")}
          />
        ) : null}
      </form>
    </Panel>
  );
}

/** Which rail step each program error belongs to (order of checks in trade.rs). */
const STEP_FOR_ERROR: Record<string, number> = {
  NotCaller: 0,
  MarketNotAllowed: 1,
  OutsidePriceBand: 2,
  LeverageTooHigh: 4,
  TradeBudgetExceeded: 5,
  MonthlyBudgetExceeded: 6,
};

function MarketParamsEditor({ value, onChange }: { value: MarketParams; onChange: (m: MarketParams) => void }) {
  return (
    <details className="rounded-lg border border-line bg-surface px-5 py-4 sm:px-6">
      <summary className="cursor-pointer text-sm font-medium">
        Market units: tick size {value.tickSize}, base lot decimals {value.baseLotDecimals}
      </summary>
      <p className="mt-2 text-sm leading-relaxed text-ink-2">
        Used to convert USD prices to ticks and {value.symbol} to base lots. Change these only if this market uses
        different parameters (the local test exchange uses tick size 10).
      </p>
      <div className="mt-3 grid gap-4 sm:grid-cols-2">
        <Field label="Tick size (quote lots per base lot)">
          {(id) => (
            <input
              id={id}
              type="number"
              min={1}
              className={inputClass}
              value={value.tickSize}
              onChange={(e) => onChange({ ...value, tickSize: Math.max(1, Number(e.target.value) || 1) })}
            />
          )}
        </Field>
        <Field label="Base lot decimals">
          {(id) => (
            <input
              id={id}
              type="number"
              min={0}
              max={9}
              className={inputClass}
              value={value.baseLotDecimals}
              onChange={(e) => onChange({ ...value, baseLotDecimals: Math.min(9, Math.max(0, Number(e.target.value) || 0)) })}
            />
          )}
        </Field>
      </div>
    </details>
  );
}

// ---------- Sandbox: try to self-deal ----------

/**
 * Hosted sandbox only: play the dishonest caller. Before each buy the market makers re-quote 0.9%
 * above the mark, as a caller's own resting orders would, and the vault buys from them at the band
 * edge. Each buy passes the price band; the program's 24-hour cost cap is what stops it.
 */
function SelfDealPanel({ vault, onDone }: { vault: Vault; onDone: () => void }) {
  const [state, setState] = useState<{ kind: "idle" | "running" } | { kind: "done"; result: SelfDealResult } | { kind: "error"; message: string }>({ kind: "idle" });
  async function go() {
    setState({ kind: "running" });
    const r = await selfDeal(vault.address.toBase58());
    if (typeof r === "string") setState({ kind: "error", message: r });
    else {
      setState({ kind: "done", result: r });
      onDone();
    }
  }
  return (
    <Panel
      title="Try to drain the vault"
      description="Sandbox only. Play a dishonest caller whose own quotes sit 0.9% above the mark, and buy from them for the vault again and again."
    >
      <p className="text-sm leading-relaxed text-ink-2">
        Each buy is inside the ±{bpsToPercent(vault.mandate.priceBandBps)} band, so the band alone can&rsquo;t stop it. The
        program adds up what fills away from the mark cost the vault and refuses new risk once that passes 0.5% of the vault
        in 24 hours. Doing it again every day is stopped once those fills have handed over 1% of the vault in 30 days.
      </p>
      <Button type="button" variant="danger" className="mt-4" busy={state.kind === "running"} onClick={go}>
        Trade against my own quotes
      </Button>
      {state.kind === "done" ? (
        <p className="mt-3 rounded-md bg-sunken px-3 py-2 text-sm leading-relaxed">
          {state.result.rounds} buy{state.result.rounds === 1 ? "" : "s"} of 10 SOL went through, costing the vault{" "}
          {formatUsd(state.result.usedUsd)} against the mark.{" "}
          {state.result.stopped ? (
            <>
              The next one was refused: <span className="font-medium text-loss">{state.result.stopped}</span>. This ran on a
              copy of your sandbox, so your vault is unchanged.
            </>
          ) : (
            "The program didn't need to stop it yet; try again."
          )}
        </p>
      ) : state.kind === "error" ? (
        <p className="mt-3 text-sm text-loss">{state.message}</p>
      ) : null}
    </Panel>
  );
}

// ---------- Exit ----------

function ExitPanel({ vault, live, onDone }: { vault: Vault; live: LiveState | null; onDone: () => void }) {
  const { connection } = useConnection();
  const wallet = useWallet();
  const now = useNow();
  const [confirming, setConfirming] = useState(false);
  const [confirmingClose, setConfirmingClose] = useState(false);
  const [tx, setTx] = useState<TxState>({ kind: "idle" });
  const winding = vault.status === "WindingDown";
  const left = Number(vault.callerUnlockTs) - now;
  const notice = formatDuration(Number(vault.mandate.callerNoticeSecs));

  const flat = !!live?.asset && live.asset.baseLots === 0n;
  // "Exit announced." is old news once the notice period is over; the panel says what's next.
  const noticeOver = winding && left <= 0;
  const shownTx: TxState = noticeOver && tx.kind === "done" && tx.message === "Exit announced." ? { kind: "idle" } : tx;

  async function run(kind: "request" | "cancel" | "close") {
    setTx({ kind: "pending", message: "Approve the transaction in your wallet." });
    try {
      const ixs =
        kind === "request" ? [requestExitIx(vault)] : kind === "cancel" ? [cancelExitIx(vault)] : [computeBudgetIx(PHOENIX_COMPUTE_UNITS), closeVaultIx(vault)];
      const signature = await sendAndConfirm(connection, wallet, ixs);
      setTx({ kind: "done", message: kind === "request" ? "Exit announced." : kind === "cancel" ? "Exit cancelled." : "Vault closed for good.", signature });
      setConfirming(false);
      setConfirmingClose(false);
      onDone();
    } catch (err) {
      setTx({ kind: "error", message: explainError(err) });
    }
  }

  return (
    <Panel title="Exit" description={vault.status === "Closed" ? "This vault is closed." : `Withdrawing your stake needs ${notice} of notice.`}>
      {vault.status === "Closed" ? (
        <p className="text-sm leading-relaxed text-ink-2">
          This vault is closed for good: no trading and no deposits. Followers withdraw whenever they like, and you can take
          out your whole stake.
        </p>
      ) : winding ? (
        <>
          <p className="text-sm leading-relaxed text-ink-2">
            Exit announced. The vault is reduce-only and closed to new deposits.
          </p>
          <p className="tabular mt-3 text-2xl font-semibold">{left > 0 ? formatCountdown(left) : "Unlocked"}</p>
          <p className="text-sm text-ink-2">
            {left > 0
              ? `until you can withdraw (${new Date(Number(vault.callerUnlockTs) * 1000).toLocaleString()})`
              : "You can withdraw down to your minimum stake while followers remain."}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button type="button" variant="secondary" busy={tx.kind === "pending"} onClick={() => run("cancel")}>
              Cancel exit
            </Button>
            {left <= 0 && !confirmingClose ? (
              <Button type="button" variant="danger" disabled={!flat} onClick={() => setConfirmingClose(true)}>
                Close the vault for good
              </Button>
            ) : null}
          </div>
          {confirmingClose ? (
            <div role="alert" className="mt-4 rounded-md border border-loss/40 bg-sunken px-4 py-3 text-sm leading-relaxed">
              <p className="font-medium">This can&rsquo;t be undone.</p>
              <p className="mt-1 text-ink-2">The vault will never trade or take deposits again. Followers can still withdraw.</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button type="button" variant="danger" busy={tx.kind === "pending"} onClick={() => run("close")}>
                  Yes, close it for good
                </Button>
                <Button type="button" variant="quiet" onClick={() => setConfirmingClose(false)}>
                  Keep it open
                </Button>
              </div>
            </div>
          ) : null}
          {left <= 0 ? (
            <p className="mt-2 text-xs leading-relaxed text-ink-2">
              {flat
                ? "Closing ends trading and deposits for good. Followers keep withdrawing whenever they like, and your minimum stake is released."
                : "To close the vault for good, close its position first: press Close all under Size in the trade panel."}
            </p>
          ) : null}
        </>
      ) : confirming ? (
        <>
          <p className="text-sm leading-relaxed">
            Announcing an exit makes the vault reduce-only and stops new deposits right away. You can withdraw after{" "}
            {notice}. You can cancel before then.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button type="button" variant="danger" busy={tx.kind === "pending"} onClick={() => run("request")}>
              Announce exit
            </Button>
            <Button type="button" variant="quiet" onClick={() => setConfirming(false)}>
              Keep trading
            </Button>
          </div>
        </>
      ) : (
        <Button type="button" variant="secondary" onClick={() => setConfirming(true)}>
          Announce exit
        </Button>
      )}
      <TxNotice state={shownTx} />
    </Panel>
  );
}

// ---------- Stake ----------

function StakePanel({ vault, live, onDone }: { vault: Vault; live: LiveState | null; onDone: () => void }) {
  const { connection } = useConnection();
  const wallet = useWallet();
  const now = useNow();
  const [mode, setMode] = useState<"add" | "withdraw">("add");
  const [amount, setAmount] = useState("");
  const [tx, setTx] = useState<TxState>({ kind: "idle" });
  const [refreshKey, setRefreshKey] = useState(0);
  const usdcBal = useTokenBalance(wallet.publicKey, vault.usdcMint, refreshKey);

  const followers = live?.followerSupply ?? 0n;
  const min = BigInt(vault.mandate.minCallerStakeBps);
  // Keep caller_after * BPS >= (followers + caller_after) * min, i.e. caller_after >= min * followers / (BPS - min).
  // A closed vault releases the minimum stake: there's no trading left for it to back.
  const floor = followers > 0n && vault.status !== "Closed" ? (min * followers + (BigInt(BPS) - min) - 1n) / (BigInt(BPS) - min) : 0n;
  const maxWithdraw = vault.callerShares > floor ? vault.callerShares - floor : 0n;
  const unlocked = vault.status === "Closed" || (vault.status === "WindingDown" && Number(vault.callerUnlockTs) <= now);
  const nps = live?.navPerShare ?? 1;

  const raw = parseUnits(amount, USDC_DECIMALS);
  let problem: string | null = null;
  if (amount && raw === null) problem = "Enter a number with up to 6 decimals.";
  else if (raw && mode === "add" && usdcBal !== null && raw > usdcBal) problem = `You have ${formatUsdc(usdcBal)} USDC.`;
  else if (raw && mode === "withdraw" && raw > maxWithdraw)
    problem = `You can withdraw up to ${formatShares(maxWithdraw)} shares and keep your minimum stake.`;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!wallet.publicKey || !raw || raw <= 0n || problem) return;
    setTx({ kind: "pending", message: "Approve the transaction in your wallet." });
    try {
      const ixs =
        mode === "add"
          ? [computeBudgetIx(PHOENIX_COMPUTE_UNITS), callerDepositIx(vault, raw)]
          : [
              computeBudgetIx(PHOENIX_COMPUTE_UNITS),
              createAtaIdempotentIx(wallet.publicKey, wallet.publicKey, vault.usdcMint),
              callerWithdrawIx(
                vault,
                raw,
                live?.navKnown
                  ? minPayout({
                      shares: raw,
                      totalShares: live.totalShares,
                      navPerShare: nps,
                      positionValueMicro: live.asset?.positionValue ?? 0n,
                      tolerance: vault.mandate.priceBandBps / 10_000,
                    }).minMicro
                  : 0n,
                // The caller's own exit may use the full band; the payout floor above still applies.
                vault.mandate.priceBandBps,
              ),
            ];
      const signature = await sendAndConfirm(connection, wallet, ixs);
      setTx({ kind: "done", message: mode === "add" ? "Stake added." : "Withdrawal confirmed.", signature });
      setAmount("");
      setRefreshKey((k) => k + 1);
      onDone();
    } catch (err) {
      setTx({ kind: "error", message: explainError(err) });
    }
  }

  return (
    <Panel
      title="Your stake"
      description={live ? `${formatShares(vault.callerShares)} shares, about ${formatUsdc(BigInt(Math.floor(Number(vault.callerShares) * nps)))}.` : `${formatShares(vault.callerShares)} shares.`}
    >
      <Segmented<"add" | "withdraw">
        label="Add or withdraw stake"
        value={mode}
        onChange={(m) => {
          setMode(m);
          setAmount("");
          setTx({ kind: "idle" });
        }}
        options={[
          { value: "add", label: "Add stake" },
          { value: "withdraw", label: "Withdraw" },
        ]}
      />
      {mode === "withdraw" && !unlocked ? (
        <p className="mt-4 text-sm leading-relaxed text-ink-2">
          {vault.status === "Active"
            ? "Announce an exit first. You can withdraw once the notice period has passed."
            : "Available when the notice period ends."}
        </p>
      ) : (
        <form onSubmit={submit} className="mt-4 space-y-4">
          <Field
            label={mode === "add" ? "Amount" : "Shares"}
            suffix={mode === "add" ? "USDC" : "shares"}
            error={problem}
            hint={
              mode === "add" ? (
                usdcBal !== null ? `Balance ${formatUsdc(usdcBal)}. Raises the vault's capacity by ${formatNumber(BPS / vault.mandate.minCallerStakeBps, 1)}x this amount.` : undefined
              ) : (
                <>
                  Up to {formatShares(maxWithdraw)} shares.{" "}
                  {maxWithdraw > 0n ? (
                    <button
                      type="button"
                      className="font-medium text-accent-strong underline underline-offset-2"
                      onClick={() => setAmount(formatUnits(maxWithdraw, USDC_DECIMALS))}
                    >
                      Use max
                    </button>
                  ) : null}
                </>
              )
            }
          >
            {(id, d) => (
              <input
                id={id}
                aria-describedby={d}
                inputMode="decimal"
                autoComplete="off"
                placeholder="0.00"
                className={`${inputClass} pr-20`}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            )}
          </Field>
          <Button type="submit" className="w-full" busy={tx.kind === "pending"} disabled={!raw || raw <= 0n || !!problem}>
            {mode === "add" ? "Add stake" : "Withdraw stake"}
          </Button>
        </form>
      )}
      <TxNotice state={tx} />
    </Panel>
  );
}

/**
 * "Describe the order": Claude (Haiku) reads the caller's words into intent; sizes and prices are
 * computed locally from the live position and band. It only fills the form; nothing is sent until
 * the caller presses the order button and signs. Hidden when the server has no API key.
 */
function DescribeOrder({ symbol, context, onFill }: { symbol: string; context: OrderContext; onFill: (f: FormFill) => void }) {
  const [enabled, setEnabled] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/parse-order")
      .then((r) => r.json())
      .then((j: { enabled?: boolean }) => alive && setEnabled(!!j.enabled))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  if (!enabled) return null;

  async function run() {
    const t = text.trim();
    if (!t) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/parse-order", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: t, symbol, position: context.position, mark: context.mark }),
      });
      const j = (await res.json()) as ParsedOrder | { error: string };
      if (!res.ok || "error" in j) {
        setMsg({ tone: "error", text: "error" in j ? j.error : "Couldn't read that." });
        return;
      }
      const fill = toFormFill(j, context);
      if ("error" in fill) {
        setMsg({ tone: "error", text: fill.error });
        return;
      }
      onFill(fill);
      const parts = [
        `Filled in: ${fill.side} ${fill.size} ${symbol}, limit ${formatUsd(Number(fill.price))}`,
        fill.reduceOnly ? ", reduce only" : "",
        ". Check it, then place the order.",
        fill.note ? ` ${fill.note}` : "",
      ];
      setMsg({ tone: "ok", text: parts.join("") });
    } catch {
      setMsg({ tone: "error", text: "Couldn't reach the server." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-md border border-line bg-sunken p-3">
      <label htmlFor="describe-order" className="block text-sm font-medium text-ink">
        Describe the order
      </label>
      <div className="mt-1.5 flex gap-2">
        <input
          id="describe-order"
          value={text}
          maxLength={200}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              run();
            }
          }}
          placeholder={`e.g. "buy 2k USD of ${symbol} at the edge" or "close half"`}
          autoComplete="off"
          className="h-10 min-w-0 flex-1 rounded-md border border-line-strong bg-paper px-3 text-sm text-ink placeholder:text-ink-3 focus:border-accent focus:outline-none"
        />
        <Button type="button" variant="secondary" onClick={run} busy={busy} disabled={!text.trim()}>
          Fill in
        </Button>
      </div>
      {msg ? (
        <p role="status" className={cx("mt-2 text-sm", msg.tone === "ok" ? "text-ink-2" : "text-loss")}>
          {msg.text}
        </p>
      ) : (
        <p className="mt-2 text-xs text-ink-2">Fills the form below. Nothing is sent until you place the order.</p>
      )}
    </div>
  );
}

/** A ready-to-post update for the caller's group after a trade settles. */
function SharePost({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="rounded-md border border-line bg-sunken p-3">
      <p className="text-sm font-medium text-ink">Tell your group</p>
      <p className="mt-1.5 text-sm leading-relaxed text-ink-2">{text}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          type="button"
          variant="secondary"
          onClick={() =>
            navigator.clipboard?.writeText(text).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            })
          }
        >
          {copied ? "Copied" : "Copy"}
        </Button>
        <a
          href={`https://x.com/intent/post?text=${encodeURIComponent(text)}`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex h-10 items-center rounded-md border border-line-strong px-4 text-sm font-medium text-ink transition-colors hover:border-ink-2"
        >
          Post on X
        </a>
        <a
          href={`https://t.me/share/url?text=${encodeURIComponent(text)}`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex h-10 items-center rounded-md border border-line-strong px-4 text-sm font-medium text-ink transition-colors hover:border-ink-2"
        >
          Send on Telegram
        </a>
      </div>
    </div>
  );
}
