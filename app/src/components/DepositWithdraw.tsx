"use client";

import NumberFlow from "@number-flow/react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import Link from "next/link";
import { useState } from "react";

import { IS_MAINNET, PHOENIX_COMPUTE_UNITS } from "@/config";
import { useTokenBalance } from "@/hooks/useTokenBalance";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";

import { computeBudgetIx, createAtaIdempotentIx, depositIx, programErrorName, withdrawIx } from "@/lib/coattail";
import { formatNav, formatNumber, formatShares, formatUnits, formatUsdc, parseUnits } from "@/lib/format";
import type { EventRecord } from "@/lib/events";
import type { LiveState } from "@/lib/phoenix";
import { followerSharesFromEvents, holderFlows, holderPnl } from "@/lib/positions";
import { DEFAULT_UNWIND_TOLERANCE, SPREAD, minPayout } from "@/lib/withdrawals";
import { explainError, programErrorCode, sendAndConfirm } from "@/lib/tx";
import { USDC_DECIMALS, navPerShareAfterFee, remainingCapacityShares, type Vault } from "@/lib/vault";
import { Button, Field, Segmented, TxNotice, inputClass, type TxState } from "./ui";

type Mode = "deposit" | "withdraw";

export function DepositWithdraw({
  vault,
  live,
  events,
  onDone,
}: {
  vault: Vault;
  live: LiveState | null;
  events: EventRecord[];
  onDone: () => void;
}) {
  const { connection } = useConnection();
  const wallet = useWallet();
  const [mode, setMode] = useState<Mode>(vault.status === "Active" ? "deposit" : "withdraw");
  const [amount, setAmount] = useState("");
  // Mainnet: a deposit is real money in an unaudited program, so the follower says they understand.
  const [ack, setAck] = useState(false);
  const needsAck = IS_MAINNET && mode === "deposit";
  const [tx, setTx] = useState<TxState>({ kind: "idle" });
  const [refreshKey, setRefreshKey] = useState(0);
  // Withdrawals: how much the sale of your slice of the position may cost. Widened on request.
  const [wide, setWide] = useState(false);
  // Withdrawals are entered in USDC; "Use max" redeems every share exactly, with no dust left behind.
  const [allShares, setAllShares] = useState(false);

  const owner = wallet.publicKey;
  const usdcBal = useTokenBalance(owner, vault.usdcMint, refreshKey);
  const shareBal = useTokenBalance(owner, vault.shareMint, refreshKey);
  // Price shares the way the program will: after any profit share due in this same transaction.
  const nps = live ? navPerShareAfterFee(vault, live.nav, live.totalShares) : 1;
  // No new deposits once the caller has announced an exit or closed the vault.
  const winding = vault.status !== "Active";
  const isCaller = !!owner && owner.equals(vault.caller);

  // Everything this wallet holds: follower shares, plus the caller's stake kept in vault state.
  const myShares = shareBal === null ? null : shareBal + (isCaller ? vault.callerShares : 0n);
  // Right after a deposit or withdrawal the balance updates before the event log does; until they
  // agree, profit and loss would be computed from mismatched data, so wait.
  const inSync = !owner || shareBal === null || followerSharesFromEvents(events, owner) === shareBal;
  const mine = owner && myShares !== null && live?.navKnown && inSync ? holderPnl(holderFlows(events, owner), myShares, nps) : null;
  const myFraction = myShares !== null && live && live.totalShares > 0n ? Number(myShares) / Number(live.totalShares) : 0;

  const raw = parseUnits(amount, USDC_DECIMALS);
  // Withdrawals: shares to redeem for the USDC amount entered, at the current value per share.
  const withdrawShares =
    mode !== "withdraw" || raw === null || raw <= 0n
      ? null
      : allShares && shareBal !== null
        ? shareBal
        : nps > 0
          ? BigInt(Math.floor(Number(raw) / nps))
          : null;
  const shareValue = shareBal === null ? null : BigInt(Math.floor(Number(shareBal) * nps));
  const roomShares = live ? remainingCapacityShares(vault, live.followerSupply) : 0n;
  const roomUsdc = BigInt(Math.floor(Number(roomShares) * nps));

  let problem: string | null = null;
  if (amount && raw === null) problem = "Enter a number with up to 6 decimals.";
  else if (raw !== null && raw > 0n && live && !live.navKnown)
    problem = "The vault's value can't be read from Phoenix right now, so shares can't be priced. Try again shortly.";
  else if (raw !== null && raw > 0n) {
    if (mode === "deposit") {
      if (winding) problem = "This vault is winding down and takes no new deposits.";
      else if (raw < 1_000_000n) problem = "Deposits must be at least 1 USDC.";
      else if (usdcBal !== null && raw > usdcBal) problem = `You have ${formatUsdc(usdcBal)} USDC.`;
      else if (live && raw > roomUsdc) problem = `The vault has room for about ${formatUsdc(roomUsdc)} more.`;
    } else if (shareBal !== null && withdrawShares !== null && withdrawShares > shareBal)
      problem = `Your shares are worth about ${formatUsdc(shareValue ?? 0n)}.`;
    else if (withdrawShares === 0n) problem = "That's less than one share's worth.";
  }

  const band = vault.mandate.priceBandBps / 10_000;
  const floor =
    mode === "withdraw" && withdrawShares && withdrawShares > 0n && live?.navKnown
      ? minPayout({
          shares: withdrawShares,
          totalShares: live.totalShares,
          navPerShare: nps,
          positionValueMicro: live.asset?.positionValue ?? 0n,
          tolerance: wide ? band : Math.min(band, DEFAULT_UNWIND_TOLERANCE),
        })
      : null;

  const estimate =
    raw && raw > 0n
      ? mode === "deposit"
        ? `About ${formatNumber(((Number(raw) / 1e6) * (live && live.totalShares > 0n ? 1 - SPREAD : 1)) / nps, 4)} shares at ${formatNav(nps)} USDC per share, after the 0.1% entry spread kept for the other holders`
        : `Redeems ${formatShares(withdrawShares ?? 0n)} shares at ${formatNav(nps)} USDC per share${live?.asset && live.asset.baseLots !== 0n ? ", less the cost of closing your slice of the open position and Phoenix's withdrawal fee" : ", less Phoenix's withdrawal fee"}`
      : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!owner || raw === null || raw <= 0n || problem) return;
    if (mode === "withdraw" && (!withdrawShares || withdrawShares <= 0n)) return;
    const usdcAta = getAssociatedTokenAddressSync(vault.usdcMint, owner, true);
    const readUsdc = async () => {
      const info = await connection.getAccountInfo(usdcAta).catch(() => null);
      return info && info.data.length >= 72 ? new DataView(info.data.buffer, info.data.byteOffset, info.data.byteLength).getBigUint64(64, true) : 0n;
    };
    const usdcBefore = mode === "withdraw" ? await readUsdc() : 0n;
    const verb = mode === "deposit" ? "Deposit" : "Withdrawal";
    setTx({ kind: "pending", message: "Approve the transaction in your wallet." });
    try {
      const ixs =
        mode === "deposit"
          ? [
              computeBudgetIx(PHOENIX_COMPUTE_UNITS),
              createAtaIdempotentIx(owner, owner, vault.shareMint),
              depositIx(vault, owner, raw),
            ]
          : [
              computeBudgetIx(PHOENIX_COMPUTE_UNITS),
              createAtaIdempotentIx(owner, owner, vault.usdcMint),
              createAtaIdempotentIx(owner, owner, vault.shareMint),
              // Closing your slice may cost the program default (0.5%), or the full band if you allow it.
              withdrawIx(vault, owner, withdrawShares!, floor?.minMicro ?? 0n, wide ? vault.mandate.priceBandBps : 0),
            ];
      const signature = await sendAndConfirm(connection, wallet, ixs);
      const paid = mode === "withdraw" ? (await readUsdc()) - usdcBefore : 0n;
      setTx({ kind: "done", message: paid > 0n ? `${verb} confirmed: you received ${formatUsdc(paid)} USDC.` : `${verb} confirmed.`, signature });
      setAmount("");
      setAllShares(false);
      setRefreshKey((k) => k + 1);
      onDone();
    } catch (err) {
      // Closing the slice would cost more than the default 0.5%: offer the full band and a retry.
      if (mode === "withdraw" && !wide && programErrorName(programErrorCode(err)) === "UnwindTooCostly") {
        setWide(true);
        setTx({
          kind: "error",
          message: `Closing your share of the open position would cost more than 0.5% right now, so nothing happened. Press Withdraw again to allow up to the ±${(band * 100).toFixed(2).replace(/\.?0+$/, "")}% band.`,
        });
      } else setTx({ kind: "error", message: explainError(err) });
    }
  }

  const unit = "USDC";
  const balance = mode === "deposit" ? usdcBal : shareValue;
  // The most this wallet can actually deposit or withdraw right now.
  const maxAmount =
    balance === null ? null : mode === "deposit" && live && !winding ? (balance < roomUsdc ? balance : roomUsdc) : balance;

  return (
    <section id="follow" aria-labelledby="dw-title" className="scroll-mt-32 rounded-lg border border-line bg-surface p-5 sm:p-6">
      <h2 id="dw-title" className="text-base font-semibold">
        Follow this vault
      </h2>
      <p className="mt-1 text-sm leading-relaxed text-ink-2">
        Deposit USDC for shares at the current NAV. Withdraw your share whenever the market can take your slice of an open trade.
      </p>
      {owner ? (
        <dl className="mt-4 grid grid-cols-2 gap-px overflow-hidden rounded-md border border-line bg-line text-sm">
          <Stat label="Your position">
            {myShares === null || !live?.navKnown ? "…" : <NumberFlow value={(Number(myShares) / 1e6) * nps} format={{ style: "currency", currency: "USD" }} />}
          </Stat>
          <Stat label="Your profit and loss">
            {!inSync ? (
              <span className="text-ink-2">Updating…</span>
            ) : mine === null ? (
              "…"
            ) : mine.pnlFraction === null ? (
              <span className="text-ink-2">No deposits yet</span>
            ) : (
              <span className={mine.pnl > 0.005 ? "text-gain" : mine.pnl < -0.005 ? "text-loss" : "text-ink"}>
                <NumberFlow value={mine.pnl} format={{ style: "currency", currency: "USD", signDisplay: "exceptZero" }} />
                <span className="ml-1.5 text-xs font-normal">
                  {mine.pnlFraction >= 0 ? "+" : ""}
                  {(mine.pnlFraction * 100).toFixed(2)}%
                </span>
              </span>
            )}
          </Stat>
          <Stat label="Your share of the vault">
            {myShares === null || !live ? "…" : <NumberFlow value={myFraction} format={{ style: "percent", maximumFractionDigits: 1 }} />}
          </Stat>
          <Stat label="Room left for deposits">
            {winding ? (
              "Closed"
            ) : !live ? (
              "…"
            ) : (
              <NumberFlow value={Number(roomUsdc) / 1e6} format={{ style: "currency", currency: "USD", maximumFractionDigits: 0 }} />
            )}
          </Stat>
        </dl>
      ) : null}
      <div className="mt-4">
        <Segmented<Mode>
          label="Deposit or withdraw"
          value={mode}
          onChange={(m) => {
            setMode(m);
            setAmount("");
            setTx({ kind: "idle" });
          }}
          options={[
            { value: "deposit", label: "Deposit", disabled: winding },
            { value: "withdraw", label: "Withdraw" },
          ]}
        />
      </div>
      <form onSubmit={submit} className="mt-4 space-y-4">
        <Field
          label="Amount"
          error={problem}
          hint={
            owner && balance !== null ? (
              <>
                {mode === "deposit" ? `Balance: ${formatUsdc(balance)}` : `Your shares are worth about ${formatUsdc(balance)}`}{" "}
                {maxAmount !== null && maxAmount > 0n ? (
                  <button
                    type="button"
                    className="font-medium text-accent-strong underline underline-offset-2"
                    onClick={() => {
                      // Show cents; "max" still redeems every share exactly.
                      setAmount(mode === "withdraw" ? (Math.floor(Number(maxAmount) / 1e4) / 100).toFixed(2) : formatUnits(maxAmount, USDC_DECIMALS));
                      setAllShares(mode === "withdraw");
                    }}
                  >
                    {mode === "deposit" && maxAmount < balance ? `Use the room left (${formatUsdc(maxAmount)})` : "Use max"}
                  </button>
                ) : null}
              </>
            ) : undefined
          }
          suffix={unit}
        >
          {(id, describedBy) => (
            <input
              id={id}
              aria-describedby={describedBy}
              aria-invalid={!!problem || undefined}
              inputMode="decimal"
              autoComplete="off"
              placeholder="0.00"
              className={`${inputClass} pr-20`}
              value={amount}
              onChange={(e) => {
                setAmount(e.target.value);
                setAllShares(false);
              }}
            />
          )}
        </Field>
        {estimate && !problem ? <p className="text-sm text-ink-2">{estimate}</p> : null}
        {floor && !problem ? (
          <p className="rounded-md bg-sunken px-3 py-2 text-sm text-ink-2">
            You get at least <span className="font-medium tabular text-ink">{formatUsdc(floor.minMicro)}</span>, or nothing
            happens.
            {floor.slice > 0 ? (
              <>
                {" "}
                {wide
                  ? `Allowing the full ±${(band * 100).toFixed(2).replace(/\.?0+$/, "")}% band for closing your slice.`
                  : "Closing your slice of the position may cost up to 0.5% of it."}{" "}
                <button type="button" className="font-medium text-accent-strong underline underline-offset-2" onClick={() => setWide((w) => !w)}>
                  {wide ? "Use the tighter limit" : "Allow the full band"}
                </button>
              </>
            ) : null}
          </p>
        ) : null}
        {owner && needsAck ? (
          <label className="flex items-start gap-2.5 text-sm leading-relaxed text-ink-2">
            <input type="checkbox" className="mt-1 size-4 accent-[var(--accent)]" checked={ack} onChange={(e) => setAck(e.target.checked)} />
            <span>I understand this is an unaudited beta on mainnet, the caller trades leveraged perps, and I can lose this deposit.</span>
          </label>
        ) : null}
        {owner ? (
          <Button type="submit" size="lg" className="w-full" busy={tx.kind === "pending"} disabled={!raw || raw <= 0n || !!problem || (needsAck && !ack)}>
            {mode === "deposit" ? "Deposit USDC" : "Withdraw"}
          </Button>
        ) : (
          <p className="rounded-md bg-sunken px-3 py-2.5 text-sm text-ink-2">Connect a wallet to deposit or withdraw.</p>
        )}
        <TxNotice state={tx} />
      </form>
      {isCaller ? (
        <p className="mt-4 border-t border-line pt-4 text-sm leading-relaxed text-ink-2">
          You are this vault&rsquo;s caller. Deposits here count as follower shares, not your stake.{" "}
          <Link className="font-medium text-accent-strong underline underline-offset-2" href={`/vault/${vault.address.toBase58()}/caller`}>
            Open the caller console
          </Link>
        </p>
      ) : null}
      {live?.phoenixError ? (
        <p className="mt-4 rounded-md bg-caution-soft px-3 py-2 text-sm text-caution">
          Phoenix data for this vault is unavailable, so the NAV shown may be incomplete. {live.phoenixError}.
        </p>
      ) : null}
    </section>
  );
}

function Stat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="bg-sunken px-3 py-2.5">
      <dt className="text-xs text-ink-2">{label}</dt>
      <dd className="mt-0.5 font-medium tabular text-ink">{children}</dd>
    </div>
  );
}
