"use client";

import NumberFlow from "@number-flow/react";
import { AnimatePresence, motion, useInView, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";

import { cx } from "../ui";

/**
 * A follow link, played out once when it scrolls into view: the caller pastes it into their group,
 * it unfurls into the vault's rules and deposit buttons (a Solana Action, see /api/actions/follow),
 * and a follower deposits. The steps on the left follow along. A generic chat, not any one app.
 */

const LINK = "coattail.app/vault/8kPq…3vZn";

const RULES = [
  { v: "3x", k: "max leverage" },
  { v: "±1%", k: "price band" },
  { v: "10%", k: "caller stake" },
  { v: "20%", k: "of new highs" },
  { v: "24h", k: "exit notice" },
];

const STEPS = [
  { title: "The caller posts their vault's link", body: "In Telegram, Discord or X, wherever their group already is." },
  { title: "It opens as the vault's rules", body: "Wallets that support Solana Blinks show the mandate and deposit buttons before anyone pays." },
  { title: "A follower taps and signs once", body: "They're in the next trade at the same fill as the caller. The program still checks every rule." },
];

// 0 idle, 1 typing, 2 sent, 3 unfurled, 4 pressing, 5 deposited
type Phase = 0 | 1 | 2 | 3 | 4 | 5;

const stepOf = (p: Phase) => (p <= 2 ? 0 : p === 3 ? 1 : 2);

export function FollowLinkPreview() {
  const reduce = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { once: true, margin: "-120px" });
  const [phase, setPhase] = useState<Phase>(0);
  const [typed, setTyped] = useState(0);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  const play = useCallback(() => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
    const at = (ms: number, fn: () => void) => timers.current.push(setTimeout(fn, ms));
    if (reduce) {
      at(0, () => {
        setTyped(LINK.length);
        setPhase(5);
      });
      return;
    }
    at(0, () => {
      setTyped(0);
      setPhase(1);
    });
    for (let i = 1; i <= LINK.length; i++) at(250 + i * 32, () => setTyped(i));
    const sent = 250 + LINK.length * 32 + 350;
    at(sent, () => setPhase(2));
    at(sent + 650, () => setPhase(3));
    at(sent + 2600, () => setPhase(4));
    at(sent + 3000, () => setPhase(5));
  }, [reduce]);

  useEffect(() => {
    if (inView) play();
  }, [inView, play]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const step = stepOf(phase);
  const started = phase > 0;

  return (
    <section aria-labelledby="follow-title" className="mt-24 grid gap-12 lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)] lg:gap-20">
      <div>
        <h2 id="follow-title" className="text-3xl font-semibold sm:text-4xl">
          Followers join from the group chat.
        </h2>
        <p className="mt-4 text-[1.0625rem] leading-relaxed text-ink-2">
          Every vault has a follow link. Nobody has to find an app or read a docs page first.
        </p>
        <ol className="mt-10">
          {STEPS.map((s, i) => {
            const active = started && i === step;
            const done = started && i < step;
            return (
              <li key={s.title} className="relative grid grid-cols-[1.75rem_minmax(0,1fr)] gap-3 pb-7 last:pb-0">
                {i < STEPS.length - 1 ? (
                  <span aria-hidden className="absolute bottom-0 left-[0.8125rem] top-8 w-px bg-line-strong">
                    <span
                      className="block w-px origin-top bg-accent transition-transform duration-700 ease-[var(--ease-out-quint)]"
                      style={{ height: "100%", transform: `scaleY(${done ? 1 : 0})` }}
                    />
                  </span>
                ) : null}
                <span
                  aria-hidden
                  className={cx(
                    "flex size-7 items-center justify-center rounded-full border text-xs tabular transition-colors duration-300",
                    active ? "border-accent bg-accent text-on-accent" : done ? "border-accent text-accent-strong" : "border-line-strong text-ink-3",
                  )}
                >
                  {i + 1}
                </span>
                <div className="pt-0.5">
                  <p className={cx("font-medium transition-colors duration-300", active || done || !started ? "text-ink" : "text-ink-2")}>{s.title}</p>
                  <p className="mt-1 text-sm leading-relaxed text-ink-2">{s.body}</p>
                </div>
              </li>
            );
          })}
        </ol>
        <button
          type="button"
          onClick={play}
          disabled={phase > 0 && phase < 5}
          className="mt-8 text-sm text-ink-2 underline decoration-line-strong underline-offset-4 transition-colors hover:text-ink disabled:opacity-0"
        >
          Play it again
        </button>
      </div>

      {/* The chat */}
      <div ref={ref} className="relative min-w-0 lg:pt-2" aria-label="Example: a follow link posted in a group chat">
        <div className="flex min-h-[30rem] flex-col justify-end gap-5">
          <Message who="Rahul" role="caller">
            Moving the group to a Coattail vault. Same trades as always, but you get my exact fill and I can&rsquo;t
            touch your deposit.
          </Message>

          <AnimatePresence initial={false}>
            {phase >= 2 ? (
              <motion.div
                key="link"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
              >
                <Message who="Rahul" role="caller" continued>
                  <span className="text-accent-strong underline decoration-accent/40 underline-offset-2">{LINK}</span>
                  <AnimatePresence initial={false}>
                    {phase >= 3 ? <BlinkCard key="card" phase={phase} reduce={!!reduce} /> : null}
                  </AnimatePresence>
                </Message>
              </motion.div>
            ) : null}
          </AnimatePresence>

          <AnimatePresence initial={false}>
            {phase >= 5 ? (
              <motion.div
                key="mei"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1], delay: reduce ? 0 : 0.5 }}
              >
                <Message who="Mei">In with 100. The rules were right there, so it was an easy yes.</Message>
              </motion.div>
            ) : null}
          </AnimatePresence>

          {/* Composer */}
          <div className="flex items-center gap-3 rounded-full border border-line-strong bg-sunken py-2 pl-4 pr-2">
            <span className="min-w-0 flex-1 truncate text-sm">
              {phase === 1 && typed > 0 ? (
                <span className="text-ink">
                  {LINK.slice(0, typed)}
                  <span aria-hidden className="ml-px inline-block h-4 w-px translate-y-0.5 animate-pulse bg-ink" />
                </span>
              ) : (
                <span className="text-ink-3">Message SOL swing calls</span>
              )}
            </span>
            <span
              aria-hidden
              className={cx(
                "flex size-8 items-center justify-center rounded-full transition-colors duration-200",
                phase === 1 && typed === LINK.length ? "bg-accent text-on-accent" : "bg-raised text-ink-3",
              )}
            >
              <svg viewBox="0 0 16 16" className="size-4">
                <path d="M8 13V3.5M3.5 8 8 3.5 12.5 8" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}

function BlinkCard({ phase, reduce }: { phase: Phase; reduce: boolean }) {
  const pressing = phase === 4;
  const deposited = phase >= 5;
  return (
    <motion.div
      initial={reduce ? false : { opacity: 0, height: 0, scale: 0.98 }}
      animate={{ opacity: 1, height: "auto", scale: 1 }}
      transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
      className="mt-2 max-w-[27rem] origin-top-left overflow-hidden"
    >
      <div className="rounded-lg border border-line-strong bg-surface">
        <div className="flex items-start gap-3 p-4 pb-3">
          <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-md bg-accent-soft">
            <svg viewBox="0 0 28 28" className="size-6 text-accent">
              <path d="M3 14h8" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" />
              <path d="M11 14c5 0 6-8 13-8M11 14h13M11 14c5 0 6 8 13 8" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </span>
          <div className="min-w-0">
            <p className="text-xs text-ink-3">coattail.app</p>
            <p className="font-semibold leading-snug text-ink">Follow Rahul&rsquo;s SOL-PERP vault</p>
          </div>
          <span className="ml-auto shrink-0 text-right text-xs text-ink-2">
            <span className="block text-sm font-medium tabular text-ink">
              <NumberFlow value={deposited ? 38 : 37} />
            </span>
            followers
          </span>
        </div>

        {/* The mandate, as the card's picture */}
        <dl className="grid grid-cols-5 border-y border-line">
          {RULES.map((r, i) => (
            <motion.div
              key={r.k}
              initial={reduce ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3, delay: reduce ? 0 : 0.25 + i * 0.07, ease: [0.22, 1, 0.36, 1] }}
              className={cx("flex flex-col-reverse px-2 py-3 text-center", i > 0 && "border-l border-line")}
            >
              <dt className="mt-1.5 text-[0.6875rem] leading-tight text-ink-3">{r.k}</dt>
              <dd className="text-lg font-semibold tabular leading-none text-ink">{r.v}</dd>
            </motion.div>
          ))}
        </dl>

        <div className="p-4 pt-3">
          <div className="grid grid-cols-3 gap-2">
            {[50, 100, 250].map((a) => {
              const isPick = a === 100;
              return (
                <span
                  key={a}
                  className={cx(
                    "flex h-9 items-center justify-center rounded-md text-sm font-medium transition-[transform,background-color,color] duration-150",
                    isPick && pressing ? "scale-[0.96] bg-accent-strong text-on-accent" : "",
                    isPick && deposited ? "bg-gain-soft text-gain" : "",
                    !(isPick && (pressing || deposited)) ? "bg-accent text-on-accent" : "",
                    deposited && !isPick ? "opacity-40" : "",
                  )}
                >
                  {isPick && deposited ? "Deposited" : `${a} USDC`}
                </span>
              );
            })}
          </div>
          <p className="mt-3 min-h-[1.25rem] text-xs text-ink-2">
            {deposited ? (
              <span className="text-gain">Mei deposited 100 USDC and received 98.71 shares.</span>
            ) : (
              "Withdraw your share any time. Your slice of an open trade is closed for you."
            )}
          </p>
        </div>
      </div>
    </motion.div>
  );
}

function Message({ who, role, continued, children }: { who: string; role?: string; continued?: boolean; children: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      {continued ? (
        <span aria-hidden className="w-8 shrink-0" />
      ) : (
        <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-full bg-raised text-sm font-medium text-ink-2">
          {who[0]}
        </span>
      )}
      <div className="min-w-0 flex-1">
        {continued ? null : (
          <p className="text-sm">
            <span className="font-medium text-ink">{who}</span>
            {role ? <span className="ml-2 text-xs text-accent-strong">{role}</span> : null}
          </p>
        )}
        <div className="mt-0.5 text-[0.9375rem] leading-relaxed text-ink-2">{children}</div>
      </div>
    </div>
  );
}
