import Link from "next/link";

import { VaultList } from "@/components/VaultList";

const STEPS = [
  {
    title: "A caller opens a vault",
    body: "They fix the rules up front: one market, a leverage cap, a price band, a profit share and an exit notice. Then they put in their own USDC.",
  },
  {
    title: "Followers deposit USDC",
    body: "You get shares at the vault's current value. The vault can only grow as far as the caller's own stake allows.",
  },
  {
    title: "The caller trades the whole vault",
    body: "Each trade is one Phoenix order from the vault's account, checked against the rules before and after it fills.",
  },
  {
    title: "Anyone can leave",
    body: "Followers withdraw their share at any time. The caller has to give notice and keep their stake while followers remain.",
  },
];

export default function Home() {
  return (
    <>
      <section className="grid gap-10 pb-14 pt-12 sm:pt-20 lg:grid-cols-[minmax(0,1fr)_24rem] lg:items-end lg:gap-16">
        <div>
          <h1 className="max-w-[16ch] font-serif text-[2.6rem] font-semibold leading-[1.05] tracking-tight text-ink sm:text-6xl">
            Trade alongside a caller you don&rsquo;t have to trust.
          </h1>
          <p className="mt-6 max-w-[56ch] text-lg leading-relaxed text-ink-2">
            Coattail vaults let a trader run one Phoenix perps account for everyone who joins. A Solana program, not
            the trader, holds the money and enforces the rules. There is no admin key.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <a
              href="#vaults"
              className="inline-flex h-12 items-center rounded-md bg-accent px-5 font-medium text-on-accent hover:bg-accent-strong"
            >
              Browse vaults
            </a>
            <Link
              href="/create"
              className="inline-flex h-12 items-center rounded-md border border-line bg-surface px-5 font-medium text-ink hover:border-ink-2"
            >
              Run a vault
            </Link>
          </div>
        </div>
        <SameFill />
      </section>

      <section id="vaults" aria-labelledby="vaults-title" className="scroll-mt-24 border-t border-line pt-10">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="vaults-title" className="font-serif text-3xl font-semibold tracking-tight">
              Vaults
            </h2>
            <p className="mt-1 text-ink-2">Every vault on this cluster, read straight from the program.</p>
          </div>
        </div>
        <VaultList />
      </section>

      <section aria-labelledby="how-title" className="mt-20 border-t border-line pt-10">
        <h2 id="how-title" className="font-serif text-3xl font-semibold tracking-tight">
          How a vault works
        </h2>
        <ol className="mt-8 grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map((s, i) => (
            <li key={s.title} className="border-t-2 border-ink pt-4">
              <p className="tabular text-sm font-semibold text-accent">Step {i + 1}</p>
              <h3 className="mt-1 text-lg font-semibold leading-snug">{s.title}</h3>
              <p className="mt-2 leading-relaxed text-ink-2">{s.body}</p>
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}

/** Illustration of the core guarantee: one order, one fill, split pro rata. */
function SameFill() {
  const parts = [
    { who: "Caller", pct: 20, size: "2.00" },
    { who: "Follower A", pct: 50, size: "5.00" },
    { who: "Follower B", pct: 30, size: "3.00" },
  ];
  return (
    <figure className="rounded-xl border border-line bg-surface p-5 sm:p-6">
      <figcaption className="text-sm text-ink-2">Example: one trade in a vault</figcaption>
      <p className="mt-3 font-serif text-2xl font-semibold tracking-tight">Bought 10 SOL at $150.42</p>
      <div className="mt-5 flex h-3 overflow-hidden rounded-full" aria-hidden>
        {parts.map((p, i) => (
          <span
            key={p.who}
            style={{ width: `${p.pct}%`, opacity: 1 - i * 0.3 }}
            className="h-full bg-accent first:rounded-l-full last:rounded-r-full [&+&]:ml-0.5"
          />
        ))}
      </div>
      <table className="mt-4 w-full text-sm">
        <caption className="sr-only">How the fill is shared</caption>
        <thead className="sr-only">
          <tr>
            <th>Holder</th>
            <th>Share of vault</th>
            <th>Position</th>
            <th>Price</th>
          </tr>
        </thead>
        <tbody className="tabular">
          {parts.map((p) => (
            <tr key={p.who} className="border-t border-line first:border-t-0">
              <td className="py-2 text-ink">{p.who}</td>
              <td className="py-2 text-right text-ink-2">{p.pct}%</td>
              <td className="py-2 text-right text-ink-2">{p.size} SOL</td>
              <td className="py-2 text-right font-medium text-ink">$150.42</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 text-sm leading-relaxed text-ink-2">
        Same order, same price, same moment. The caller cannot get a better fill than the people following them.
      </p>
    </figure>
  );
}
