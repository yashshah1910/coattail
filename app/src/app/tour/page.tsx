import type { Metadata } from "next";

import { IS_MAINNET, SANDBOX_SITE, TELEGRAM_BOT } from "@/config";

export const metadata: Metadata = {
  title: "Five-minute tour",
  description: "Follow a vault, trade it, move the price, withdraw, and watch the program refuse to be cheated.",
};

const VAULT = "/vault/EK3WdEeSpW13L1UdS6nSgZ8TB3N69dV7RbtjA5C7Hkgx";

const STEPS: { title: string; href: string; link: string; doThis: string; see: string }[] = [
  {
    title: "Follow the vault",
    href: `${VAULT}?as=follower`,
    link: "Open the vault as a follower",
    doThis: "Deposit 1,000 USDC.",
    see: "Shares at the current value per share, less a 0.1% entry spread that stays with the other holders. Your share of the position appears straight away.",
  },
  {
    title: "Trade as the caller",
    href: `${VAULT}/caller?as=caller`,
    link: "Open the caller console",
    doThis: "Buy 1 SOL at the band edge. Then try 400 SOL.",
    see: "The 1 SOL order fills on Phoenix for the whole vault. The 400 SOL order is refused with LeverageTooHigh, and the checklist shows which rule stopped it.",
  },
  {
    title: "Move the market",
    href: `${VAULT}?as=follower`,
    link: "Back to the follower view",
    doThis: "Press +5% in the banner at the top.",
    see: "Phoenix's oracles report the new SOL price and the market makers re-quote; your 1,000 grows to about 1,053: the vault's leverage, less the caller's 20% profit share and the spreads.",
  },
  {
    title: "Take your money out",
    href: `${VAULT}?as=follower`,
    link: "Follower view",
    doThis: "Withdraw, choose Use max, and confirm.",
    see: "The program closes your slice of the open position first, then pays you; the confirmation says exactly how much USDC arrived.",
  },
  {
    title: "Try to cheat",
    href: `${VAULT}/caller?as=caller`,
    link: "Caller console",
    doThis: "Under Try to drain the vault, press Trade against my own quotes.",
    see: "A dishonest caller buys from their own quotes 0.9% above the mark. Each buy passes the price band; after about $35 of cost the program refuses the next one with TradeBudgetExceeded.",
  },
  {
    title: "Fire the caller's stop",
    href: `${VAULT}/caller?as=caller`,
    link: "Caller console",
    doThis: "Under Stop-loss, press Use (5% below the mark) and Set the stop. Then open the vault as the follower and press −5% in the banner (again if the stop hasn't fired).",
    see: "As SOL falls through the stop, Coattail's keeper fires it: the caller's whole position closes at one price for everyone, and Activity shows who sent it. Nobody needed the caller. If a stop is reached with no keeper watching, Fire the stop lets any follower do it.",
  },
  {
    title: "Leave properly",
    href: `${VAULT}/caller?as=caller`,
    link: "Caller console",
    doThis: "Announce exit, press +24h in the banner, Close all, then Close the vault for good.",
    see: "The caller can only take their stake after a day's notice. Once the vault is flat it closes for good, and followers keep withdrawing whenever they like.",
  },
];

export default function TourPage() {
  return (
    <div className="mx-auto max-w-3xl pt-10 sm:pt-14">
      <h1 className="text-3xl font-semibold sm:text-4xl">Five-minute tour</h1>
      <p className="mt-4 max-w-[62ch] text-[0.9375rem] leading-relaxed text-ink-2">
        Every step runs the real Coattail program and Phoenix&rsquo;s mainnet programs, against a copy of a Solana mainnet fork
        kept in your browser. Nothing is shared with other visitors; <span className="font-medium text-ink">Start over</span> in
        the banner resets it.
      </p>
      {IS_MAINNET ? (
        <p className="mt-3 max-w-[62ch] text-[0.9375rem] leading-relaxed text-ink-2">
          The tour runs in the sandbox at{" "}
          <a className="font-medium text-accent-strong underline underline-offset-2" href={SANDBOX_SITE}>
            sandbox.coattail.xyz
          </a>
          , so you can move the price and skip time without real money.
        </p>
      ) : null}
      <ol className="mt-10 divide-y divide-line rounded-lg border border-line">
        {STEPS.map((s, i) => (
          <li key={s.title} className="grid gap-3 p-5 sm:grid-cols-[2rem_minmax(0,1fr)]">
            <p className="tabular text-sm text-ink-3">{i + 1}</p>
            <div>
              <h2 className="text-lg font-semibold">{s.title}</h2>
              <p className="mt-1 text-[0.9375rem] leading-relaxed">{s.doThis}</p>
              <p className="mt-1 text-[0.9375rem] leading-relaxed text-ink-2">{s.see}</p>
              {/* Full page loads: switching between the demo wallets reconnects the wallet. */}
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
              <a href={`${IS_MAINNET ? SANDBOX_SITE : ""}${s.href}`} className="mt-3 inline-block text-sm font-medium text-accent-strong underline underline-offset-2">
                {s.link}
              </a>
            </div>
          </li>
        ))}
      </ol>
      <p className="mt-6 text-sm leading-relaxed text-ink-2">
        In Telegram, send <span className="chain text-ink">/vaults</span> or a vault link to{" "}
        <a className="text-ink underline underline-offset-2" href={`https://t.me/${TELEGRAM_BOT}`} target="_blank" rel="noreferrer">
          @{TELEGRAM_BOT}
        </a>
        , or ask it about a vault with <span className="chain text-ink">/ask</span>.
      </p>
    </div>
  );
}
