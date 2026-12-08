"use client";

import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import type { Connection, TransactionInstruction } from "@solana/web3.js";
import { useEffect, useState } from "react";

import { PHOENIX_COMPUTE_UNITS, marketParamsFor, type MarketParams } from "@/config";
import { computeBudgetIx, findStop, parseStop, setStopIx, stopReached, triggerStopIx, type StopLoss } from "@/lib/coattail";
import { formatNumber, formatUsd } from "@/lib/format";
import { lotsToUnits, ticksToUsd, usdToTicks, type LiveState } from "@/lib/phoenix";
import { explainError, programErrorCode, sendAndConfirm } from "@/lib/tx";
import type { Vault } from "@/lib/vault";
import { Button, Field, Panel, TxNotice, inputClass, type TxState } from "./ui";

/** The vault's stop-loss, re-read whenever `key` changes. `undefined` while loading. */
export function useStop(vault: Vault, key: unknown): StopLoss | null | undefined {
  const { connection } = useConnection();
  const [stop, setStop] = useState<StopLoss | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    connection
      .getAccountInfo(findStop(vault.address))
      .then((info) => alive && setStop(parseStop(info ? new Uint8Array(info.data) : null)))
      .catch(() => alive && setStop(null));
    return () => {
      alive = false;
    };
  }, [connection, vault.address, key]);
  return stop;
}

/**
 * Sends a vault order through Phoenix Flight so Coattail's builder collects its fee, and falls back
 * to the direct route when Flight can't take it (Phoenix holds collateral moves, Flight's fee among
 * them, for a short while after a deposit). Only a failure that a program reported is retried: then
 * nothing traded. The vault's own rules fail the same way on both routes, so those aren't retried,
 * and neither is a request cancelled in the wallet or a send whose outcome is unknown (it may have
 * landed), so an order is never placed twice.
 */
export async function sendVaultOrder(
  connection: Connection,
  wallet: Parameters<typeof sendAndConfirm>[1],
  build: (viaFlight: boolean) => TransactionInstruction,
): Promise<{ signature: string; viaFlight: boolean }> {
  try {
    const signature = await sendAndConfirm(connection, wallet, [computeBudgetIx(PHOENIX_COMPUTE_UNITS), build(true)]);
    return { signature, viaFlight: true };
  } catch (err) {
    const code = programErrorCode(err);
    if (code === null || (code >= 6000 && code < 6100)) throw err;
    const signature = await sendAndConfirm(connection, wallet, [computeBudgetIx(PHOENIX_COMPUTE_UNITS), build(false)]);
    return { signature, viaFlight: false };
  }
}

function describeStop(stop: StopLoss, market: MarketParams): string {
  return `${formatUsd(ticksToUsd(stop.triggerPriceTicks, market))}: closes the ${stop.below ? "long" : "short"} once ${market.symbol} ${stop.below ? "falls" : "rises"} to it`;
}

/** Caller console: set or remove the vault's stop. */
export function CallerStopPanel({ vault, live, market, onDone }: { vault: Vault; live: LiveState | null; market: MarketParams; onDone: () => void }) {
  const { connection } = useConnection();
  const wallet = useWallet();
  const [key, setKey] = useState(0);
  const stop = useStop(vault, `${key}:${live?.asset?.markPriceTicks ?? ""}`);
  const [price, setPrice] = useState("");
  const [tx, setTx] = useState<TxState>({ kind: "idle" });

  const pos = live?.asset?.baseLots ?? 0n;
  const markUsd = live?.asset ? ticksToUsd(live.asset.markPriceTicks, market) : null;
  const below = pos >= 0n;
  const priceNum = Number(price);
  const ticks = price && Number.isFinite(priceNum) && priceNum > 0 ? usdToTicks(priceNum, market) : null;
  let problem: string | null = null;
  if (price && ticks === null) problem = "Enter a price in USD.";
  else if (ticks !== null && markUsd !== null && (below ? priceNum >= markUsd : priceNum <= markUsd))
    problem = below
      ? `For a long, set the stop below the mark (${formatUsd(markUsd)}), or it fires straight away.`
      : `For a short, set the stop above the mark (${formatUsd(markUsd)}), or it fires straight away.`;
  const suggestion = markUsd !== null ? Math.round(markUsd * (below ? 0.95 : 1.05) * 100) / 100 : null;
  // While a stop protects the open position the program only lets it move closer to the mark.
  const protecting = !!stop && pos !== 0n && stop.below === pos > 0n;
  const current = protecting && stop ? ticksToUsd(stop.triggerPriceTicks, market) : null;
  if (!problem && ticks !== null && protecting && stop && (below ? ticks < stop.triggerPriceTicks : ticks > stop.triggerPriceTicks))
    problem = `Your stop at ${formatUsd(current!)} protects followers, so it can only move closer to the mark, not further away.`;

  async function send(trigger: bigint) {
    setTx({ kind: "pending", message: "Approve the transaction in your wallet." });
    try {
      const signature = await sendAndConfirm(connection, wallet, [setStopIx(vault, trigger, below)]);
      setTx({ kind: "done", message: trigger === 0n ? "Stop removed." : "Stop set. Anyone can fire it once it's reached.", signature });
      setPrice("");
      setKey((k) => k + 1);
      onDone();
    } catch (err) {
      setTx({ kind: "error", message: explainError(err) });
    }
  }

  return (
    <Panel
      title="Stop-loss"
      description="Once the mark reaches your stop, anyone can close the whole position (Coattail's keeper, a follower, any bot), even while you're away. Once set, it can only move closer to the mark."
    >
      <p className="text-sm leading-relaxed">
        {stop === undefined ? "Reading the stop…" : stop ? <>Stop at {describeStop(stop, market)}.</> : "No stop set."}
      </p>
      {pos === 0n ? (
        <div className="mt-3 space-y-3">
          <p className="text-sm leading-relaxed text-ink-2">Open a position first; a stop closes it. Closing a position clears its stop.</p>
          {stop ? (
            <Button type="button" variant="quiet" onClick={() => void send(0n)} disabled={tx.kind === "pending"}>
              Remove the stop
            </Button>
          ) : null}
        </div>
      ) : (
        <form
          className="mt-4 space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (ticks !== null && !problem) void send(ticks);
          }}
        >
          <Field
            label={below ? "Close the long if the mark falls to" : "Close the short if the mark rises to"}
            suffix="USD"
            error={problem}
            hint={
              suggestion !== null ? (
                <>
                  Position {pos > 0n ? "long" : "short"} {formatNumber(Math.abs(lotsToUnits(pos, market)), 2)} {market.symbol}.{" "}
                  <button type="button" className="font-medium text-accent-strong underline underline-offset-2" onClick={() => setPrice(String(suggestion))}>
                    Use {formatUsd(suggestion)} ({below ? "5% below" : "5% above"} the mark)
                  </button>
                </>
              ) : undefined
            }
          >
            {(id, d) => (
              <input
                id={id}
                aria-describedby={d}
                inputMode="decimal"
                autoComplete="off"
                placeholder={suggestion !== null ? String(suggestion) : "0.00"}
                className={`${inputClass} pr-16`}
                value={price}
                onChange={(e) => setPrice(e.target.value)}
              />
            )}
          </Field>
          <div className="flex gap-2">
            <Button type="submit" className="flex-1" busy={tx.kind === "pending"} disabled={ticks === null || !!problem}>
              {stop ? "Move the stop" : "Set the stop"}
            </Button>
            {stop && !protecting ? (
              <Button type="button" variant="quiet" onClick={() => void send(0n)} disabled={tx.kind === "pending"}>
                Remove
              </Button>
            ) : null}
          </div>
        </form>
      )}
      {/* "Stop set" is old news once the stop has fired or been cleared. */}
      <TxNotice state={tx.kind === "done" && stop === null && tx.message.startsWith("Stop set") ? { kind: "idle" } : tx} />
    </Panel>
  );
}

/** Vault page: the stop as followers see it, and a button anyone can press once it's reached. */
export function StopNotice({ vault, live, onDone }: { vault: Vault; live: LiveState | null; onDone: () => void }) {
  const { connection } = useConnection();
  const wallet = useWallet();
  const [key, setKey] = useState(0);
  const stop = useStop(vault, `${key}:${live?.asset?.markPriceTicks ?? ""}`);
  const [tx, setTx] = useState<TxState>({ kind: "idle" });
  const market = marketParamsFor(vault.phoenix.market);
  // A stop left from a position that a withdrawal or liquidation closed protects nothing (the next
  // trade clears it), so followers aren't shown it.
  const pos = live?.asset?.baseLots ?? null;
  const protecting = !!stop && pos !== null && (stop.below ? pos > 0n : pos < 0n);
  if (!stop || !protecting || vault.status === "Closed") return tx.kind === "done" ? <TxNotice state={tx} /> : null;
  const reached = live?.asset ? stopReached(stop, live.asset.baseLots, live.asset.markPriceTicks) : false;

  async function fire() {
    if (!wallet.publicKey) return;
    const keeper = wallet.publicKey;
    setTx({ kind: "pending", message: "Approve the transaction in your wallet." });
    try {
      const { signature } = await sendVaultOrder(connection, wallet, (viaFlight) => triggerStopIx(vault, keeper, { viaFlight }));
      // A stop that couldn't close everything stays set; say so rather than claim the vault is flat.
      const after = await connection.getAccountInfo(findStop(vault.address)).catch(() => null);
      const partial = !!parseStop(after ? new Uint8Array(after.data) : null);
      setTx({
        kind: "done",
        message: partial
          ? "Stop fired: part of the position closed, at one price for everyone. The book couldn't take the rest yet; the stop stays and can be fired again."
          : "Stop fired: the vault's position is closed, at one price for everyone.",
        signature,
      });
      setKey((k) => k + 1);
      onDone();
    } catch (err) {
      setTx({ kind: "error", message: explainError(err) });
    }
  }

  return (
    <div role="status" className={`rounded-lg border px-5 py-4 text-sm leading-relaxed ${reached ? "border-loss/50 bg-loss/5" : "border-line bg-surface"}`}>
      <p className="font-medium">Stop-loss at {describeStop(stop, market)}.</p>
      <p className="mt-1 text-ink-2">
        {reached
          ? `${market.symbol} has reached it. Anyone can close the position now; the caller doesn't have to be here.`
          : "Set by the caller. Once it's reached, anyone can close the position, so it protects you even if the caller is away."}
      </p>
      {reached ? (
        <Button type="button" className="mt-3" onClick={() => void fire()} busy={tx.kind === "pending"} disabled={!wallet.publicKey}>
          {wallet.publicKey ? "Fire the stop" : "Connect a wallet to fire the stop"}
        </Button>
      ) : null}
      <TxNotice state={tx} />
    </div>
  );
}
