"use client";

import NumberFlow from "@number-flow/react";
import { useConnection } from "@solana/wallet-adapter-react";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PublicKey } from "@solana/web3.js";
import { motion } from "motion/react";
import { useEffect, useState } from "react";

import { marketParamsFor } from "@/config";
import type { EventRecord } from "@/lib/events";
import { shortAddress } from "@/lib/format";
import { lotsToUnits, ticksToUsd, type LiveState } from "@/lib/phoenix";
import type { Vault } from "@/lib/vault";
import { Panel } from "./ui";

type Holder = { owner: PublicKey; shares: bigint; caller: boolean };

/**
 * Holders: the caller (shares kept in vault state) plus every follower who has deposited, read from the
 * program's Deposited events, with their current share balance read from their share token account.
 */
async function fetchHolders(
  connection: ReturnType<typeof useConnection>["connection"],
  vault: Vault,
  events: EventRecord[],
): Promise<Holder[]> {
  const owners = new Map<string, PublicKey>();
  for (const e of events) {
    if (e.event.name === "Deposited" && !e.event.isCaller) owners.set(e.event.owner.toBase58(), e.event.owner);
  }
  const list = [...owners.values()];
  const atas = list.map((o) => getAssociatedTokenAddressSync(vault.shareMint, o, true));
  const infos = atas.length ? await connection.getMultipleAccountsInfo(atas, "confirmed") : [];
  const followers: Holder[] = [];
  infos.forEach((info, i) => {
    if (!info || info.data.length < 72) return;
    const shares = info.data.readBigUInt64LE(64);
    if (shares > 0n) followers.push({ owner: list[i], shares, caller: false });
  });
  const out: Holder[] = vault.callerShares > 0n ? [{ owner: vault.caller, shares: vault.callerShares, caller: true }] : [];
  return out.concat(followers).sort((a, b) => Number(b.shares - a.shares));
}

export function HoldersPanel({ vault, live, events }: { vault: Vault; live: LiveState | null; events: EventRecord[] }) {
  const { connection } = useConnection();
  const [holders, setHolders] = useState<Holder[] | null>(null);
  // Refetch only when something that changes balances happens, not on every poll.
  const key = `${vault.address.toBase58()}:${vault.callerShares}:${live?.followerSupply ?? ""}:${events.length}`;

  useEffect(() => {
    let alive = true;
    fetchHolders(connection, vault, events)
      .then((h) => alive && setHolders(h))
      .catch(() => alive && setHolders([]));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connection, key]);

  const m = marketParamsFor(vault.phoenix.market);
  // Percentages are of all shares, so holders we could not list (e.g. share transfers) are not overstated.
  const listed = holders?.reduce((s, h) => s + h.shares, 0n) ?? 0n;
  const total = live && live.totalShares > listed ? live.totalShares : listed;
  const size = live?.asset ? lotsToUnits(live.asset.baseLots, m) : 0;
  const mark = live?.asset ? ticksToUsd(live.asset.markPriceTicks, m) : null;

  return (
    <Panel
      title="Who holds the position"
      description="One Phoenix account, split by share of the vault. Everyone's slice has the same entry and the same mark."
    >
      {!holders ? (
        <p className="text-sm text-ink-2">Reading holders…</p>
      ) : holders.length === 0 ? (
        <p className="text-sm text-ink-2">Nobody has deposited yet.</p>
      ) : (
        <>
          <div className="flex h-2.5 gap-0.5 overflow-hidden rounded-sm" aria-hidden>
            {holders.map((h, i) => (
              <motion.span
                key={h.owner.toBase58()}
                className="h-full bg-accent"
                style={{ opacity: h.caller ? 1 : Math.max(0.35, 0.8 - i * 0.12) }}
                initial={{ flexGrow: 0 }}
                animate={{ flexGrow: Number(h.shares) }}
                transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1], delay: i * 0.04 }}
              />
            ))}
          </div>
          <table className="mt-4 w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-ink-2">
                <th className="pb-2 font-normal">Holder</th>
                <th className="pb-2 text-right font-normal">Share</th>
                <th className="pb-2 text-right font-normal">Slice of position</th>
                <th className="hidden pb-2 text-right font-normal sm:table-cell">At mark</th>
              </tr>
            </thead>
            <tbody className="tabular">
              {holders.map((h) => {
                const frac = total > 0n ? Number(h.shares) / Number(total) : 0;
                return (
                  <tr key={h.owner.toBase58()} className="border-t border-line">
                    <td className="py-2.5">
                      <span className="chain text-ink">{shortAddress(h.owner)}</span>
                      {h.caller ? <span className="ml-2 text-xs text-ink-2">caller</span> : null}
                    </td>
                    <td className="py-2.5 text-right text-ink">
                      <NumberFlow value={frac} format={{ style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 }} />
                    </td>
                    <td className="py-2.5 text-right text-ink">
                      {size === 0 ? (
                        <span className="text-ink-2">Flat</span>
                      ) : (
                        <>
                          <span className={size > 0 ? "text-gain" : "text-loss"}>{size > 0 ? "Long" : "Short"}</span>{" "}
                          <NumberFlow value={Math.abs(size) * frac} format={{ minimumFractionDigits: 2, maximumFractionDigits: 2 }} />{" "}
                          {m.symbol}
                        </>
                      )}
                    </td>
                    <td className="hidden py-2.5 text-right text-ink-2 sm:table-cell">
                      {mark === null ? "–" : <NumberFlow value={mark} format={{ style: "currency", currency: "USD" }} />}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}
    </Panel>
  );
}
