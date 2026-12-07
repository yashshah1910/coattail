import { PrimaryCta, SecondaryCta } from "./Cta";

/** Closing band: the two things a visitor can do next. */
export function FinalCta() {
  return (
    <section
      aria-labelledby="final-title"
      className="relative mt-28 overflow-hidden rounded-lg border border-line bg-surface px-6 py-12 sm:px-12 sm:py-16"
    >
      {/* One order line splitting into many: the product's mark, drawn large and quiet. */}
      <svg aria-hidden viewBox="0 0 600 240" preserveAspectRatio="none" className="pointer-events-none absolute inset-y-0 right-0 hidden h-full w-[55%] opacity-[0.22] md:block">
        <path d="M0 120h220" stroke="var(--accent)" strokeWidth="3" fill="none" />
        {[-96, -64, -32, 0, 32, 64, 96].map((dy) => (
          <path key={dy} d={`M220 120c120 0 150 ${dy} 380 ${dy}`} stroke="var(--accent)" strokeWidth={dy === 0 ? 3 : 1.5} fill="none" />
        ))}
      </svg>
      <div className="relative max-w-[34rem]">
        <h2 id="final-title" className="text-3xl font-semibold leading-tight sm:text-[2.5rem]">
          Same trade. Same price. Rules nobody can bend.
        </h2>
        <p className="mt-4 text-[1.0625rem] leading-relaxed text-ink-2">
          Find a caller whose rules you like, or open a vault for the people who already follow you.
        </p>
        <div className="mt-8 flex flex-wrap items-center gap-3">
          <PrimaryCta href="/vaults" size="xl">
            Browse vaults
          </PrimaryCta>
          <SecondaryCta href="/create" note="Set the rules, then add your stake">
            Run a vault
          </SecondaryCta>
        </div>
      </div>
    </section>
  );
}
