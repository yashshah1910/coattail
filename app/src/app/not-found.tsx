import Link from "next/link";

export default function NotFound() {
  return (
    <div className="mx-auto max-w-md py-28 text-center">
      <svg aria-hidden viewBox="0 0 28 28" className="mx-auto size-10 opacity-60">
        <path d="M3 14h8" stroke="var(--ink-3)" strokeWidth="3" strokeLinecap="round" />
        <path d="M11 14c5 0 6-8 13-8" fill="none" stroke="var(--ink-3)" strokeWidth="2" strokeLinecap="round" strokeDasharray="2 3" />
        <path d="M11 14h13" fill="none" stroke="var(--ink-3)" strokeWidth="2.6" strokeLinecap="round" strokeDasharray="2 3" />
        <path d="M11 14c5 0 6 8 13 8" fill="none" stroke="var(--ink-3)" strokeWidth="1.5" strokeLinecap="round" strokeDasharray="2 3" />
      </svg>
      <h1 className="mt-6 text-2xl font-semibold">This page doesn&rsquo;t exist</h1>
      <p className="mt-2 text-ink-2">Check the address, or go back to the list of vaults on this network.</p>
      <Link
        href="/vaults"
        className="mt-6 inline-flex h-11 items-center rounded-md bg-accent-fill px-5 font-medium text-on-accent transition-colors hover:bg-accent-fill-hover"
      >
        See all vaults
      </Link>
    </div>
  );
}
