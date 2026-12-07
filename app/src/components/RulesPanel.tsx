import { marketParamsFor } from "@/config";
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
  const market = `${marketParamsFor(v.phoenix.market).symbol}-PERP`;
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
      value: "Any time",
      statement: <>Followers can withdraw their pro-rata share at any time, at the current NAV.</>,
      stops: "Funds being trapped or gated by the caller.",
      enforced: "Limited only by free collateral on Phoenix (InsufficientFreeCollateral).",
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
      value: "No admin key",
      statement: <>Nobody can change these rules, move deposits or freeze the vault. Not the caller, not the app.</>,
      stops: "Anyone redirecting or locking up funds.",
      enforced: "The program has no admin instruction. Funds leave only to depositors.",
    },
  ];
}

export function RulesPanel({ vault }: { vault: Vault }) {
  const rules = rulesFor(vault);
  return (
    <section aria-labelledby="rules-title" className="overflow-hidden rounded-xl border border-ink/15 bg-surface">
      <div className="border-b border-line bg-accent-soft/60 px-5 py-5 sm:px-7 sm:py-6">
        <h2 id="rules-title" className="font-serif text-2xl font-semibold tracking-tight text-ink sm:text-[1.75rem]">
          Rules enforced on-chain
        </h2>
        <p className="mt-2 max-w-[60ch] text-[0.95rem] leading-relaxed text-ink-2">
          Fixed when this vault was created. The Solana program checks them on every transaction, and any transaction
          that breaks one fails. You do not have to trust the caller to follow them.
        </p>
      </div>
      <ul className="divide-y divide-line">
        {rules.map((r) => (
          <li key={r.key} className="grid gap-x-6 gap-y-2 px-5 py-4 sm:grid-cols-[1fr_9.5rem] sm:px-7 sm:py-5">
            <div className="min-w-0">
              <p className="font-serif text-[1.075rem] leading-snug text-ink">{r.statement}</p>
              <details className="group mt-1.5">
                <summary className="cursor-pointer list-none text-sm text-ink-2 hover:text-ink [&::-webkit-details-marker]:hidden">
                  <span className="underline decoration-line underline-offset-4 group-open:decoration-ink-2">
                    What this stops and how it is checked
                  </span>
                </summary>
                <dl className="mt-2 grid gap-1 text-sm leading-relaxed">
                  <div>
                    <dt className="inline font-medium text-ink">Stops: </dt>
                    <dd className="inline text-ink-2">{r.stops}</dd>
                  </div>
                  <div>
                    <dt className="inline font-medium text-ink">Checked: </dt>
                    <dd className="inline text-ink-2">{r.enforced}</dd>
                  </div>
                </dl>
              </details>
            </div>
            <p className="order-first text-lg font-semibold tabular text-accent sm:order-none sm:text-right sm:text-xl">
              {r.value}
            </p>
          </li>
        ))}
      </ul>
      <p className="border-t border-line px-5 py-3 text-xs leading-relaxed text-ink-2 sm:px-7">
        Read directly from vault account{" "}
        <a className="underline underline-offset-2" href={explorerAddressUrl(vault.address)} target="_blank" rel="noreferrer">
          {shortAddress(vault.address, 6)}
        </a>
        , not from this website.
      </p>
    </section>
  );
}
