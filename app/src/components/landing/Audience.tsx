import { Reveal } from "../motion/Reveal";

/** What each side gets. Two plain columns, not a card grid. */

const FOLLOW = [
  ["The caller's exact fill", "You're in the same order at the same price. Nobody fills ahead of you."],
  ["Your money stays withdrawable", "Take your share out when you like. Your slice of an open trade is closed for you, and you set the least you'll accept."],
  ["Limits you can read first", "Leverage, price band and the one market it trades are fixed on-chain before you deposit."],
  ["A stop that doesn't need the caller", "Once the caller sets a stop, they can only tighten it, and anyone can fire it when SOL gets there, even if the caller is away."],
  ["A track record that can't be edited", "The vault's NAV history comes from the chain, not a screenshot."],
];

const CALL = [
  ["Paid when followers make money", "Earn a share of gains above the high-water mark, never on losses or churn."],
  ["Your record speaks for itself", "Every trade and its result is public and verifiable."],
  ["Room grows with your stake", "The vault can hold up to 10x your own money at a 10% minimum stake (the floor is 5%, so never more than 20x)."],
  ["One link for your group", "Post the follow link. On X, members can deposit straight from the post."],
];

function Column({ title, items }: { title: string; items: string[][] }) {
  return (
    <div>
      <h3 className="border-b border-line pb-3 text-lg font-semibold">{title}</h3>
      <dl className="divide-y divide-line">
        {items.map(([t, d]) => (
          <div key={t} className="py-4">
            <dt className="font-medium text-ink">{t}</dt>
            <dd className="mt-1 text-[0.9375rem] leading-relaxed text-ink-2">{d}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function Audience() {
  return (
    <section aria-labelledby="audience-title" className="mt-24">
      <h2 id="audience-title" className="max-w-[40rem] text-3xl font-semibold sm:text-4xl">
        Fair to followers. Worth it for callers.
      </h2>
      <div className="mt-10 grid gap-12 md:grid-cols-2 md:gap-16">
        <Reveal>
          <Column title="If you follow" items={FOLLOW} />
        </Reveal>
        <Reveal delay={0.08}>
          <Column title="If you call" items={CALL} />
        </Reveal>
      </div>
    </section>
  );
}
