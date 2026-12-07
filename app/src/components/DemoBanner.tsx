import { SNAPSHOT, SNAPSHOT_META } from "@/lib/snapshot";

/** Shown on every page of the read-only demo, so nobody mistakes the recording for a live app. */
export function DemoBanner() {
  if (!SNAPSHOT) return null;
  const when = SNAPSHOT_META.recordedAt
    ? new Date(SNAPSHOT_META.recordedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
    : null;
  return (
    <div className="border-b border-caution/30 bg-caution-soft">
      <p className="mx-auto max-w-6xl px-4 py-2 text-sm leading-relaxed text-ink sm:px-6">
        <span className="font-medium text-caution">Read-only demo.</span> Recorded from a Solana mainnet fork with Phoenix&rsquo;s
        real programs{when ? ` on ${when}` : ""}. Deposits, trades and withdrawals are switched off here; the video shows them live.{" "}
        <a className="font-medium underline underline-offset-2" href="https://github.com/yashshah1910/coattail" target="_blank" rel="noreferrer">
          Code on GitHub
        </a>
      </p>
    </div>
  );
}
