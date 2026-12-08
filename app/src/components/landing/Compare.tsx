/**
 * Where Coattail sits next to what followers use today. Facts about the others are from their own
 * docs (December 2026); individual vaults can set different terms.
 */

const COLUMNS = ["Coattail", "Telegram copy bots", "Hyperliquid vaults", "Drift vaults"] as const;

const ROWS: { q: string; a: [string, string, string, string] }[] = [
  {
    q: "Who holds your money",
    a: [
      "A Solana program. The caller can trade it and nothing else.",
      "Your own wallet, usually with a key the bot holds.",
      "The vault on Hyperliquid. The leader trades it.",
      "The Drift vault program. The manager trades it.",
    ],
  },
  {
    q: "Your fill",
    a: [
      "The caller's own order, at the same price.",
      "A separate order placed after the caller's, often at a worse price.",
      "One account, so the same fill.",
      "One account, so the same fill.",
    ],
  },
  {
    q: "What the trader may trade",
    a: ["One market, fixed when the vault is created.", "Whatever the bot copies.", "Any Hyperliquid market.", "The markets the manager picks."],
  },
  {
    q: "Checked on every trade",
    a: [
      "Price band, leverage cap, 24-hour and 30-day cost caps, fixed on-chain; a stop anyone can fire.",
      "Nothing.",
      "The exchange's margin rules.",
      "The exchange's margin rules.",
    ],
  },
  {
    q: "Trader's own money in it",
    a: ["5% to 50%, set per vault and enforced. It caps the vault's size.", "None.", "At least 5%.", "Not required."],
  },
  {
    q: "Getting out",
    a: [
      "Any time. Your slice of an open trade is closed for you first.",
      "Any time, but you close each copied trade yourself.",
      "After a one-day lockup.",
      "After the vault's redeem period (7 days by default).",
    ],
  },
  {
    q: "Where followers find it",
    a: ["A follow link and a Telegram bot, where callers already post.", "Telegram.", "The Hyperliquid app.", "The Drift app."],
  },
];

export function Compare() {
  return (
    <section aria-labelledby="compare-title" className="mt-24">
      <h2 id="compare-title" className="max-w-[40rem] text-3xl font-semibold sm:text-4xl">
        How it compares
      </h2>
      <p className="mt-4 max-w-[62ch] text-[0.9375rem] leading-relaxed text-ink-2">
        Hyperliquid and Drift vaults already give followers the leader&rsquo;s fill. Coattail adds limits the trader
        can&rsquo;t change after you deposit, and brings the vault to the chats where callers already have followers.
      </p>
      <div className="mt-8 overflow-x-auto rounded-lg border border-line">
        <table className="w-full min-w-[52rem] border-collapse text-left text-[0.9375rem] leading-relaxed">
          <thead>
            <tr className="border-b border-line">
              <th scope="col" className="w-[17%] p-4 font-medium text-ink-2">
                <span className="sr-only">Question</span>
              </th>
              {COLUMNS.map((c, i) => (
                <th key={c} scope="col" className={`w-[20.75%] p-4 font-semibold ${i === 0 ? "bg-surface text-ink" : "text-ink-2"}`}>
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {ROWS.map((r) => (
              <tr key={r.q}>
                <th scope="row" className="p-4 align-top font-medium text-ink">
                  {r.q}
                </th>
                {r.a.map((cell, i) => (
                  <td key={i} className={`p-4 align-top ${i === 0 ? "bg-surface text-ink" : "text-ink-2"}`}>
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-ink-3">From each project&rsquo;s own docs, December 2026. Individual vaults can set different terms.</p>
    </section>
  );
}
