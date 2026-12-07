"use client";

import NumberFlow from "@number-flow/react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import Link from "next/link";
import { useState } from "react";

import { PHOENIX_COMPUTE_UNITS } from "@/config";
import { useTokenBalance } from "@/hooks/useTokenBalance";
import { computeBudgetIx, createAtaIdempotentIx, depositIx, withdrawIx } from "@/lib/coattail";
import { formatNav, formatNumber, formatShares, formatUnits, formatUsdc, parseUnits } from "@/lib/format";
import type { LiveState } from "@/lib/phoenix";
import { explainError, sendAndConfirm } from "@/lib/tx";
import { USDC_DECIMALS, navPerShareAfterFee, remainingCapacityShares, type Vault } from "@/lib/vault";
import { Button, Field, Segmented, TxNotice, inputClass, type TxState } from "./ui";

type Mode = "deposit" | "withdraw";

export function DepositWithdraw({
  vault,
  live,
  onDone,
}: {
  vault: Vault;
  live: LiveState | null;
  onDone: () => void;
}) {
  const { connection } = useConnection();
  const wallet = useWallet();
  const [mode, setMode] = useState<Mode>(vault.status === "Active" ? "deposit" : "withdraw");
  const [amount, setAmount] = useState("");
  const [tx, setTx] = useState<TxState>({ kind: "idle" });
  const [refreshKey, setRefreshKey] = useState(0);

  const owner = wallet.publicKey;
  const usdcBal = useTokenBalance(owner, vault.usdcMint, refreshKey);
  const shareBal = useTokenBalance(owner, vault.shareMint, refreshKey);
  // Price shares the way the program will: after any profit share due in this same transaction.
  const nps = live ? navPerShareAfterFee(vault, live.nav, live.totalShares) : 1;
  const winding = vault.status === "WindingDown";
  const isCaller = !!owner && owner.equals(vault.caller);

  const raw = parseUnits(amount, USDC_DECIMALS);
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
    } else if (shareBal !== null && raw > shareBal) problem = `You have ${formatShares(shareBal)} shares.`;
  }

  const estimate =
    raw && raw > 0n
      ? mode === "deposit"
        ? `About ${formatNumber(Number(raw) / 1e6 / nps, 4)} shares at ${formatNav(nps)} USDC per share`
        : `About ${formatUsdc(BigInt(Math.floor(Number(raw) * nps)))} at ${formatNav(nps)} USDC per share${live?.asset && live.asset.baseLots !== 0n ? ", less the cost of closing your slice of the open position and Phoenix's withdrawal fee" : ", less Phoenix's withdrawal fee"}`
      : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!owner || raw === null || raw <= 0n || problem) return;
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
              withdrawIx(vault, owner, raw),
            ];
      const signature = await sendAndConfirm(connection, wallet, ixs);
      setTx({ kind: "done", message: `${verb} confirmed.`, signature });
      setAmount("");
      setRefreshKey((k) => k + 1);
      onDone();
    } catch (err) {
      setTx({ kind: "error", message: explainError(err) });
    }
  }

  const unit = mode === "deposit" ? "USDC" : "shares";
  const balance = mode === "deposit" ? usdcBal : shareBal;

  return (
    <section id="follow" aria-labelledby="dw-title" className="scroll-mt-32 rounded-lg border border-line bg-surface p-5 sm:p-6">
      <h2 id="dw-title" className="text-base font-semibold">
        Follow this vault
      </h2>
      <p className="mt-1 text-sm leading-relaxed text-ink-2">
        Deposit USDC for shares at the current NAV. Withdraw your share whenever you like.
      </p>
      {owner ? (
        <dl className="mt-4 grid grid-cols-2 gap-px overflow-hidden rounded-md border border-line bg-line text-sm">
          <div className="bg-sunken px-3 py-2.5">
            <dt className="text-xs text-ink-2">Your stake in the vault</dt>
            <dd className="mt-0.5 font-medium tabular text-ink">
              {shareBal === null ? (
                "…"
              ) : (
                <NumberFlow value={(Number(shareBal) / 1e6) * nps} format={{ style: "currency", currency: "USD" }} />
              )}
            </dd>
          </div>
          <div className="bg-sunken px-3 py-2.5">
            <dt className="text-xs text-ink-2">Room left for deposits</dt>
            <dd className="mt-0.5 font-medium tabular text-ink">
              {winding ? (
                "Closed"
              ) : !live ? (
                "…"
              ) : (
                <NumberFlow value={Number(roomUsdc) / 1e6} format={{ style: "currency", currency: "USD", maximumFractionDigits: 0 }} />
              )}
            </dd>
          </div>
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
          label={mode === "deposit" ? "Amount" : "Shares to redeem"}
          error={problem}
          hint={
            owner && balance !== null ? (
              <>
                Balance: {mode === "deposit" ? formatUsdc(balance) : `${formatShares(balance)} shares`}{" "}
                {balance > 0n ? (
                  <button
                    type="button"
                    className="font-medium text-accent-strong underline underline-offset-2"
                    onClick={() => setAmount(formatUnits(balance, USDC_DECIMALS))}
                  >
                    Use max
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
              onChange={(e) => setAmount(e.target.value)}
            />
          )}
        </Field>
        {estimate && !problem ? <p className="text-sm text-ink-2">{estimate}</p> : null}
        {owner ? (
          <Button type="submit" size="lg" className="w-full" busy={tx.kind === "pending"} disabled={!raw || raw <= 0n || !!problem}>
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
