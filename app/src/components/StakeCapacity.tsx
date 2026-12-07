import { bpsToPercent, formatUsdc, percent } from "@/lib/format";
import type { LiveState } from "@/lib/phoenix";
import { callerStakeFraction, capacityUsed, maxSupply, totalShares, type Vault } from "@/lib/vault";
import { Meter, Panel } from "./ui";

/** Shares to micro-USDC at the live NAV per share. */
function value(shares: bigint, nps: number): bigint {
  return BigInt(Math.floor(Number(shares) * nps));
}

export function StakeCapacity({ vault, live }: { vault: Vault; live: LiveState | null }) {
  const supply = live?.followerSupply ?? 0n;
  const nps = live?.navPerShare ?? 1;
  const stake = callerStakeFraction(vault, supply);
  const used = capacityUsed(vault, supply);
  const cap = maxSupply(vault);
  const total = totalShares(vault, supply);
  const room = cap > total ? cap - total : 0n;
  const min = vault.mandate.minCallerStakeBps / 10_000;
  const empty = vault.callerShares === 0n;
  // Follower supply comes with the live read; until then the caller would look like they own 100%.
  const pending = !live && !empty;

  return (
    <Panel
      title="Caller stake and capacity"
      description="The caller's own money sets how big the vault can get."
    >
      <dl className="space-y-5">
        <div>
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-sm text-ink-2">Caller owns</dt>
            <dd className="tabular text-lg font-semibold">{empty ? "Nothing yet" : pending ? "…" : percent(stake)}</dd>
          </div>
          <div className="relative mt-2">
            <Meter value={pending ? 0 : stake} label="Caller share of the vault" />
            <span
              aria-hidden
              className="absolute -top-1 h-4 w-0.5 rounded bg-ink"
              style={{ left: `calc(${Math.min(100, min * 100)}% - 1px)` }}
            />
          </div>
          <dd className="mt-1.5 text-xs text-ink-2">
            Minimum {bpsToPercent(vault.mandate.minCallerStakeBps)} (marked).
            {pending ? null : <> Caller stake {formatUsdc(value(vault.callerShares, nps))}.</>}
          </dd>
        </div>
        <div>
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-sm text-ink-2">Capacity used</dt>
            <dd className="tabular text-lg font-semibold">{empty ? "0%" : pending ? "…" : percent(used)}</dd>
          </div>
          <div className="mt-2">
            <Meter value={pending ? 0 : used} label="Vault capacity used" tone={used > 0.9 ? "caution" : "accent"} />
          </div>
          <dd className="mt-1.5 text-xs text-ink-2">
            {empty
              ? "Followers can deposit once the caller adds their stake."
              : pending
                ? "Reading the vault's room for deposits…"
              : vault.status === "Closed"
                ? "This vault is closed for good. Followers can withdraw whenever they like."
                : vault.status === "WindingDown"
                ? "Closed to new deposits while the caller exits."
                : `Room for about ${formatUsdc(value(room, nps))} more of deposits, out of ${formatUsdc(value(cap, nps))}.`}
          </dd>
        </div>
      </dl>
    </Panel>
  );
}
