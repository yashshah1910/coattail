/** Questions people ask before putting money in. Answers match what the program enforces. */

const QA: [string, React.ReactNode][] = [
  [
    "Can the caller take my deposit?",
    "No. The vault's Phoenix account belongs to the vault program, and the program only sends money back to the people who deposited it. The caller can trade within the rules and nothing else. That still leaves trust in two places: a caller can trade badly, and a dishonest caller could trade the vault against their own orders at up to the price band (at most 1%) away from the mark. The program stops new positions once fills away from the mark cost the vault 0.5% in 24 hours, and stops every trade once those fills have handed others 1% of the vault in 30 days. The caller's own stake bears its share of that cost, and every trade is public.",
  ],
  [
    "What if the caller wants out, or disappears?",
    "To withdraw, the caller must announce an exit and wait out the notice period. From that moment the vault only reduces its position and takes no new deposits. You can withdraw whenever the market can take your slice of an open trade, with or without the caller. If the caller set a stop-loss, anyone can fire it once the price reaches it, so the position closes even if the caller has gone quiet.",
  ],
  [
    "What happens if I withdraw in the middle of a trade?",
    "The program closes your share of the open position first, at a price within the vault's band, and pays you your share of the vault after that cost. You set the least you'll accept; if Phoenix can't close your whole share inside the band, or the payout would come in under your minimum, nothing happens and you can try again. Everyone who stays keeps the same leverage they had.",
  ],
  [
    "What does it cost?",
    "Phoenix trading fees on each fill, plus Coattail's 2 bps builder fee on the vault's trades (through Phoenix's builder codes; withdrawals don't pay it), a 0.1% spread on each deposit and withdrawal that stays in the vault for the other holders, Phoenix's withdrawal fee when you withdraw, and the caller's profit share, which is only taken from gains above the vault's previous high. The builder fee can only go to Coattail, never to the caller.",
  ],
  [
    "Can the rules change after I deposit?",
    "Not through the program. A vault's mandate is fixed when it's created and the program has no admin instruction, so neither the caller nor we can change it. The program code itself is still upgradeable while it's in testing; for a mainnet beta the upgrade authority moves to a timelocked multisig, so followers can leave before any change lands, and after the beta it is removed for good.",
  ],
  [
    "Is this audited?",
    "Not yet. The program is open source with unit and integration tests against Phoenix's own programs, but it is experimental. Only deposit what you can afford to lose.",
  ],
];

export function Faq() {
  return (
    <section aria-labelledby="faq-title" className="mt-24 grid gap-10 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] lg:gap-16">
      <div>
        <h2 id="faq-title" className="text-3xl font-semibold sm:text-4xl">
          Questions
        </h2>
        <p className="mt-3 text-ink-2">
          The short answers. The{" "}
          <a
            href="https://github.com/yashshah1910/coattail"
            target="_blank"
            rel="noreferrer"
            className="text-ink underline decoration-line-strong underline-offset-4 transition-colors hover:decoration-ink-2"
          >
            program on GitHub
          </a>{" "}
          has the long ones.
        </p>
      </div>
      <div className="border-t border-line">
        {QA.map(([q, a]) => (
          <details key={q} className="group border-b border-line">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-4 text-[1.0625rem] font-medium text-ink [&::-webkit-details-marker]:hidden">
              {q}
              <svg aria-hidden viewBox="0 0 12 12" className="size-3 shrink-0 text-ink-3 transition-transform duration-200 group-open:rotate-45">
                <path d="M6 1.5v9M1.5 6h9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            </summary>
            <p className="max-w-[62ch] pb-5 text-[0.9375rem] leading-relaxed text-ink-2">{a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
