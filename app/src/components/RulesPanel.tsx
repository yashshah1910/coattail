import { marketLabel } from "@/config";
import { bpsToMultiple, bpsToPercent, formatDuration, formatNav, formatNumber, shortAddress } from "@/lib/format";
import { explorerAddressUrl } from "@/lib/tx";
import { BPS, highWaterMark, type Vault } from "@/lib/vault";

type Rule = {
  key: string;
  value: string;
  statement: React.ReactNode;
  stops: string;
  /** Where the program checks it, and what a violating transaction fails with. */
  enforced: string;
};

function rulesFor(v: Vault): Rule[] {
  const m = v.mandate;
  const market = marketLabel(v.phoenix.market);
  const capacityX = BPS / m.minCallerStakeBps;
  return [
    {
      key: "market",
      value: market,
      statement: (
        <>
          Trades one market only:{" "}
          <a
            className="underline decoration-line underline-offset-4 hover:decoration-ink-2"
            href={explorerAddressUrl(v.phoenix.market)}
            target="_blank"
            rel="noreferrer"
          >
            {market}
          </a>{" "}
          on Phoenix.
        </>
      ),
      stops: "Moving follower money into thin markets that are easy to push around.",
      enforced: "Every trade. Any other market fails with MarketNotAllowed.",
    },
    {
      key: "leverage",
      value: bpsToMultiple(m.maxLeverageBps),
      statement: <>The open position can never be worth more than {bpsToMultiple(m.maxLeverageBps)} the vault&rsquo;s equity.</>,
      stops: "Over-leveraging with other people's money.",
      enforced: "Checked after every trade that adds risk. Fails with LeverageTooHigh.",
    },
    {
      key: "band",
      value: `±${bpsToPercent(m.priceBandBps)}`,
      statement: (
        <>
          Every order&rsquo;s limit price must sit within {bpsToPercent(m.priceBandBps)} of the mark price taken just
          before the trade.
        </>
      ),
      stops: "Filling the vault at a bad price to benefit someone on the other side.",
      enforced: "Every trade. Fails with OutsidePriceBand.",
    },
    {
      key: "stake",
      value: bpsToPercent(m.minCallerStakeBps),
      statement: (
        <>
          The caller always owns at least {bpsToPercent(m.minCallerStakeBps)} of the vault, so the vault can grow to at
          most {formatNumber(capacityX, 1)}x the caller&rsquo;s own money.
        </>
      ),
      stops: "A caller risking only followers' money.",
      enforced: "Deposits past capacity fail with VaultAtCapacity; caller withdrawals below it fail with CallerStakeTooLow.",
    },
    {
      key: "notice",
      value: formatDuration(Number(m.callerNoticeSecs)),
      statement: (
        <>
          The caller must announce an exit {formatDuration(Number(m.callerNoticeSecs))} before taking money out. From
          that moment the vault only reduces its position and takes no new deposits.
        </>
      ),
      stops: "The caller leaving before followers can react.",
      enforced: "Early caller withdrawals fail with NoticePeriodActive or NoPendingWithdrawal.",
    },
    {
      key: "fee",
      value: bpsToPercent(m.profitShareBps),
      statement: (
        <>
          The caller earns {bpsToPercent(m.profitShareBps)} of gains, and only on gains above the high-water mark
          (now {formatNav(highWaterMark(v))} USDC per share).
        </>
      ),
      stops: "Being paid for churn, or paid twice for the same gain.",
      enforced: "Paid automatically as new caller shares when NAV per share sets a new high.",
    },
    {
      key: "withdraw",
      value: "No lockup",
      statement: <>Followers can withdraw their pro-rata share whenever Phoenix can close their slice of any open trade inside the price band, less a 0.1% exit spread kept for the other holders. They set the least they&rsquo;ll accept and the most closing their slice may cost (0.5% unless they allow the full band); otherwise nothing happens.</>,
      stops: "Funds being trapped or gated by the caller.",
      enforced: "The caller can't block a withdrawal. It can fail, changing nothing, if the book inside the band can't take the slice (UnwindIncomplete), closing it would cost more than allowed (UnwindTooCostly), the payout is below the minimum (SlippageExceeded), or Phoenix queues it (WithdrawalQueued).",
    },
    {
      key: "fill",
      value: "Same fill",
      statement: <>Each trade is one order for the whole vault. The caller and every follower get the same fill.</>,
      stops: "A caller trading ahead of followers or at better prices.",
      enforced: "There is one Phoenix trader account, owned by the vault itself.",
    },
    {
      key: "admin",
      value: "No admin",
      statement: <>Nobody can change these rules, move deposits or freeze the vault through the program. Not the caller, not the app.</>,
      stops: "Anyone redirecting or locking up funds.",
      enforced: "The program has no admin instruction; funds leave only to depositors. The program is upgradeable while in testing; during a mainnet beta a timelocked multisig holds the upgrade authority, then it is removed.",
    },
  ];
}

export function RulesPanel({ vault }: { vault: Vault }) {
  const rules = rulesFor(vault);
  return (
    <section aria-labelledby="rules-title" className="overflow-hidden rounded-lg border border-line bg-surface">
      <div className="px-5 pb-4 pt-5 sm:px-7 sm:pt-6">
        <h2 id="rules-title" className="text-xl font-semibold text-ink">
          Rules enforced on-chain
        </h2>
        <p className="mt-1.5 max-w-[60ch] text-[0.9375rem] leading-relaxed text-ink-2">
          Fixed when this vault was created. The program checks them on every transaction; one that breaks a rule fails
          and changes nothing.
        </p>
      </div>
      <ol className="border-t border-line">
        {rules.map((r, i) => (
          <li key={r.key} className="border-b border-line last:border-b-0">
            <details className="group">
              <summary className="grid cursor-pointer list-none grid-cols-[2.25rem_minmax(0,1fr)_auto] items-baseline gap-x-3 px-5 py-4 transition-colors hover:bg-raised sm:px-7 [&::-webkit-details-marker]:hidden">
                <span className="tabular text-sm text-ink-3">§{i + 1}</span>
                <span className="text-[0.9875rem] leading-snug text-ink">{r.statement}</span>
                <span className="flex items-center gap-3">
                  <span className="text-right text-base font-semibold tabular text-ink">{r.value}</span>
                  <svg
                    aria-hidden
                    viewBox="0 0 12 12"
                    className="size-3 text-ink-3 transition-transform duration-200 group-open:rotate-90"
                  >
                    <path d="M4 2.5 7.5 6 4 9.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                  </svg>
                </span>
              </summary>
              <dl className="grid gap-1.5 px-5 pb-4 pl-[4.25rem] text-sm leading-relaxed sm:px-7 sm:pl-[4.75rem]">
                <div>
                  <dt className="inline text-ink-2">Stops </dt>
                  <dd className="inline text-ink">{r.stops.charAt(0).toLowerCase() + r.stops.slice(1)}</dd>
                </div>
                <div>
                  <dt className="inline text-ink-2">Checked </dt>
                  <dd className="inline text-ink">{r.enforced.charAt(0).toLowerCase() + r.enforced.slice(1)}</dd>
                </div>
              </dl>
            </details>
          </li>
        ))}
      </ol>
      <p className="border-t border-line px-5 py-3 text-xs leading-relaxed text-ink-2 sm:px-7">
        Read from vault account{" "}
        <a className="chain text-ink underline-offset-2 hover:underline" href={explorerAddressUrl(vault.address)} target="_blank" rel="noreferrer">
          {shortAddress(vault.address, 6)}
        </a>{" "}
        on-chain, not from this website.
      </p>
    </section>
  );
}
