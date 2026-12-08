import { OneFill } from "@/components/OneFill";
import { RevealGroup, RevealItem } from "@/components/motion/Reveal";
import { HeroHeadline, HeroRise } from "@/components/landing/HeroIntro";
import { Audience } from "@/components/landing/Audience";
import { Compare } from "@/components/landing/Compare";
import { PrimaryCta, SecondaryCta } from "@/components/landing/Cta";
import { Faq } from "@/components/landing/Faq";
import { FinalCta } from "@/components/landing/FinalCta";
import { FollowLinkPreview } from "@/components/landing/FollowLinkPreview";
import { NetworkStats } from "@/components/landing/NetworkStats";
import { ProblemTimeline } from "@/components/landing/ProblemTimeline";
import { RuleBreaker } from "@/components/landing/RuleBreaker";

const STEPS = [
  {
    title: "A caller opens a vault",
    body: "They fix the rules once: one market, a leverage cap, a price band, a profit share and an exit notice. Then they put in their own USDC.",
  },
  {
    title: "Followers deposit USDC",
    body: "You get shares at the vault's current value. The vault can only grow to a set multiple of the caller's own stake: 10x at a 10% stake, never more than 20x.",
  },
  {
    title: "The caller trades the whole vault",
    body: "Each trade is one Phoenix order from the vault's account, checked against the rules before and after it fills.",
  },
  {
    title: "Anyone can leave",
    body: "Followers withdraw their share whenever the market can take their slice. The caller has to give notice and keep their stake while followers remain.",
  },
];

export default function Home() {
  return (
    <>
      <section className="relative isolate grid gap-12 pb-12 pt-12 sm:pt-20 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:items-center lg:gap-16">
        {/* A faint order-book grid behind the hero, fading out toward the edges. */}
        <div aria-hidden className="hero-grid pointer-events-none absolute -inset-x-6 -top-10 bottom-0 -z-10 sm:-inset-x-16" />
        <div>
          <HeroHeadline
            text="Trade alongside a caller without handing them your money."
            className="text-[2.75rem] font-semibold leading-[1.02] text-ink sm:text-[3.5rem]"
          />
          <HeroRise delay={0.45}>
            <p className="mt-6 max-w-[46ch] text-[1.0625rem] leading-relaxed text-ink-2">
              A caller runs one Phoenix perps account for everyone in their vault. A Solana program holds the money and
              checks every trade. It has no admin instruction, so nobody can move deposits or rewrite a vault&rsquo;s rules.
            </p>
          </HeroRise>
          <HeroRise delay={0.58} className="mt-8 flex flex-wrap items-center gap-3">
            <PrimaryCta href="/vaults">Browse vaults</PrimaryCta>
            <SecondaryCta href="/create" note="For traders with a following">
              Create a vault
            </SecondaryCta>
          </HeroRise>
        </div>
        <HeroRise delay={0.3} className="min-w-0 rounded-xl border border-line bg-surface p-4 shadow-[0_1px_0_rgba(16,19,24,0.04),0_24px_48px_-28px_rgba(16,19,24,0.18)] sm:p-7">
          <OneFill />
        </HeroRise>
      </section>

      <NetworkStats />
      <ProblemTimeline />
      <RuleBreaker />

      <section aria-labelledby="how-title" className="mt-24">
        <h2 id="how-title" className="text-3xl font-semibold sm:text-4xl">
          How a vault works
        </h2>
        <RevealGroup as="ol" gap={0.08} className="mt-10 grid gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map((s, i) => (
            <RevealItem as="li" key={s.title} className="bg-surface p-5">
              <p className="tabular flex size-7 items-center justify-center rounded-full border border-line-strong text-sm text-ink-2">{i + 1}</p>
              <h3 className="mt-4 text-lg font-semibold leading-snug">{s.title}</h3>
              <p className="mt-2 text-[0.9375rem] leading-relaxed text-ink-2">{s.body}</p>
            </RevealItem>
          ))}
        </RevealGroup>
      </section>

      <FollowLinkPreview />
      <Audience />
      <Compare />
      <Faq />
      <FinalCta />
    </>
  );
}
