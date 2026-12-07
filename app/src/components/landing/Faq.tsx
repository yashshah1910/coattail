/** Questions people ask before putting money in. Answers match what the program enforces. */

const QA: [string, React.ReactNode][] = [
  [
    "Can the caller take my deposit?",
    "No. The vault's Phoenix account belongs to the vault program, and the program only sends money back to the people who deposited it. The caller can trade within the rules and nothing else.",
  ],
  [
    "What if the caller wants out, or disappears?",
    "To withdraw, the caller must announce an exit and wait out the notice period. From that moment the vault only reduces its position and takes no new deposits. You can withdraw at any time, with or without the caller.",
  ],
  [
    "What happens if I withdraw in the middle of a trade?",
    "The program closes your share of the open position first, at a price within the vault's band, and pays you your share of the vault after that cost. Everyone who stays keeps the same leverage they had.",
  ],
  [
    "What does it cost?",
    "Phoenix trading fees on each fill, Phoenix's withdrawal fee when you withdraw, and the caller's profit share, which is only taken from gains above the vault's previous high.",
  ],
  [
    "Can the rules change after I deposit?",
    "No. The mandate is fixed when the vault is created and the program has no admin instruction. Not the caller, not us.",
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
