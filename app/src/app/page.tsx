import Link from "next/link";

import { OneFill } from "@/components/OneFill";
import { VaultList } from "@/components/VaultList";

const STEPS = [
  {
    title: "A caller opens a vault",
    body: "They fix the rules once: one market, a leverage cap, a price band, a profit share and an exit notice. Then they put in their own USDC.",
  },
  {
    title: "Followers deposit USDC",
    body: "You get shares at the vault's current value. The vault can only grow to ten times the caller's own stake.",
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
      <section className="grid gap-12 pb-16 pt-12 sm:pt-20 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:items-center lg:gap-16">
        <div>
          <h1 className="text-[2.75rem] font-semibold leading-[1.02] text-ink sm:text-[3.5rem]">
            Trade alongside a caller you don&rsquo;t have to trust.
          </h1>
          <p className="mt-6 max-w-[46ch] text-[1.0625rem] leading-relaxed text-ink-2">
            A caller runs one Phoenix perps account for everyone in their vault. A Solana program holds the money and
            checks every trade. There is no admin key, not even ours.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <a
              href="#vaults"
              className="inline-flex h-11 items-center rounded-md bg-accent px-5 font-medium text-on-accent transition-colors hover:bg-accent-strong"
            >
              Browse vaults
            </a>
            <Link
              href="/create"
              className="inline-flex h-11 items-center rounded-md border border-line-strong px-5 font-medium text-ink transition-colors hover:border-ink-2"
            >
              Run a vault
            </Link>
          </div>
        </div>
        <div className="min-w-0 rounded-lg border border-line bg-surface p-4 sm:p-7">
          <OneFill />
        </div>
      </section>

      <section id="vaults" aria-labelledby="vaults-title" className="scroll-mt-24 border-t border-line pt-10">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="vaults-title" className="text-2xl font-semibold">
              Vaults
            </h2>
            <p className="mt-1 text-ink-2">Every vault on this cluster, read straight from the program.</p>
          </div>
        </div>
        <VaultList />
      </section>

      <section aria-labelledby="how-title" className="mt-20 border-t border-line pt-10">
        <h2 id="how-title" className="text-2xl font-semibold">
          How a vault works
        </h2>
        <ol className="mt-8 grid gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map((s, i) => (
            <li key={s.title} className="bg-paper p-5">
              <p className="tabular text-sm text-ink-3">{i + 1}</p>
              <h3 className="mt-3 text-lg font-semibold leading-snug">{s.title}</h3>
              <p className="mt-2 text-[0.9375rem] leading-relaxed text-ink-2">{s.body}</p>
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}
