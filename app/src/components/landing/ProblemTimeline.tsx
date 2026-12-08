"use client";

import { motion } from "motion/react";

import { EASE_IN_OUT } from "@/lib/motion";
import { RevealGroup, RevealItem } from "../motion/Reveal";

/**
 * The same call, twice: copied by hand from a group chat, and followed through a vault.
 * Times and prices are an illustration; the late copy's cost is what one copier in ten paid 30
 * seconds late on real Phoenix SOL fills (research/late-copy).
 */

type Beat = { at: string; who: string; what: string; tone?: "loss" | "muted" | "fill" };

const MANUAL: Beat[] = [
  { at: "12:00:00", who: "Caller", what: "Buys SOL at $62.38 in their own account", tone: "muted" },
  { at: "12:00:04", who: "Group chat", what: "“Long SOL here”" },
  { at: "12:00:19", who: "You", what: "See the message, open your app" },
  { at: "12:00:30", who: "You", what: "Buy at $62.57, 0.3% worse: one late copy in ten on real Phoenix fills", tone: "loss" },
  { at: "Later", who: "Caller", what: "Posts a +18% screenshot you can’t check", tone: "muted" },
];

const VAULT: Beat[] = [
  { at: "Slot 478,569,240", who: "Vault", what: "One order fills at $62.38 for the caller and every follower", tone: "fill" },
  { at: "Same slot", who: "Program", what: "Checks band, leverage and stake, or undoes the whole thing" },
  { at: "Always", who: "Anyone", what: "Reads the real track record from the chain" },
];

function Row({ title, note, beats, compact }: { title: string; note: string; beats: Beat[]; compact?: boolean }) {
  return (
    <div className="grid gap-6 border-t border-line py-8 lg:grid-cols-[16rem_minmax(0,1fr)] lg:gap-10">
      <div>
        <h3 className="text-lg font-semibold">{title}</h3>
        <p className="mt-1 text-sm leading-relaxed text-ink-2">{note}</p>
      </div>
      <RevealGroup as="ol" gap={compact ? 0.12 : 0.16} className={`relative grid gap-x-4 gap-y-6 ${compact ? "sm:grid-cols-3" : "sm:grid-cols-5"}`}>
        {/* The time axis draws itself left to right as the beats arrive. */}
        <motion.span
          aria-hidden
          className="absolute left-0 right-0 top-[0.4375rem] hidden h-px origin-left bg-line-strong sm:block"
          initial={{ scaleX: 0 }}
          whileInView={{ scaleX: 1 }}
          viewport={{ once: true, margin: "-60px" }}
          transition={{ duration: compact ? 0.5 : 0.9, ease: EASE_IN_OUT }}
        />
        {beats.map((b, i) => (
          <RevealItem as="li" key={i} className="relative pl-6 sm:pl-0 sm:pt-6">
            <span
              aria-hidden
              className={`absolute left-0 top-1 size-3.5 rounded-full border-2 sm:top-0 ${
                b.tone === "loss"
                  ? "border-loss bg-loss/30"
                  : b.tone === "fill"
                    ? "border-accent bg-accent"
                    : "border-line-strong bg-paper"
              }`}
            />
            <p className="text-xs tabular text-ink-3">{b.at}</p>
            <p className="mt-1 text-sm font-medium text-ink">{b.who}</p>
            <p className={`mt-0.5 text-sm leading-snug ${b.tone === "loss" ? "text-loss" : b.tone === "muted" ? "text-ink-2" : "text-ink-2"}`}>
              {b.what}
            </p>
          </RevealItem>
        ))}
      </RevealGroup>
    </div>
  );
}

export function ProblemTimeline() {
  return (
    <section aria-labelledby="problem-title" className="mt-24">
      <div className="max-w-[46rem]">
        <h2 id="problem-title" className="text-3xl font-semibold sm:text-4xl">
          Following a trader shouldn&rsquo;t mean getting their leftovers.
        </h2>
        <p className="mt-4 text-[1.0625rem] leading-relaxed text-ink-2">
          In most trading groups the caller fills first, you fill late, and the results are whatever the screenshot
          says. Copy-trading keys don&rsquo;t fix it: a key that can&rsquo;t withdraw can still trade you against
          someone else&rsquo;s orders.
        </p>
      </div>
      <div className="mt-10">
        <Row title="Copying a call by hand" note="Every step is a delay, and the price moves while you wait." beats={MANUAL} />
        <Row title="Following a Coattail vault" note="There is nothing to copy. Everyone is in the same order." beats={VAULT} compact />
      </div>
    </section>
  );
}
