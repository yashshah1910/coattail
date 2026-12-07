"use client";

import { useCallback, useEffect, useState } from "react";

import { shortAddress } from "@/lib/format";
import { explorerAddressUrl } from "@/lib/tx";
import type { StoredProfile } from "@/lib/social";
import { cx } from "./ui";

export function useCallerProfile(address: string) {
  const [profile, setProfile] = useState<StoredProfile | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    fetch(`/api/vault/${address}/profile`)
      .then((r) => r.json())
      .then((j: { profile?: StoredProfile | null }) => alive && setProfile(j.profile ?? null))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [address, tick]);
  const refresh = useCallback(() => setTick((t) => t + 1), []);
  return { profile, setProfile, refresh };
}

/** Who runs the vault: name, bio and accounts, each marked verified or not. */
export function CallerCard({ caller, profile }: { caller: string; profile: StoredProfile | null }) {
  const name = profile?.name || `Caller ${shortAddress(caller)}`;
  return (
    <div className="flex min-w-0 items-start gap-3">
      <span aria-hidden className="flex size-11 shrink-0 items-center justify-center rounded-full bg-accent-soft text-lg font-semibold text-accent-strong">
        {(profile?.name || "C").slice(0, 1).toUpperCase()}
      </span>
      <div className="min-w-0">
        <p className="text-sm text-ink-2">
          Run by <span className="font-medium text-ink">{name}</span>{" "}
          <a className="chain text-xs text-ink-2 underline decoration-line underline-offset-4 hover:text-ink" href={explorerAddressUrl(caller)} target="_blank" rel="noreferrer">
            {shortAddress(caller, 4)}
          </a>
        </p>
        {profile?.bio ? <p className="mt-1 max-w-[60ch] text-sm leading-relaxed text-ink-2">{profile.bio}</p> : null}
        {profile && (profile.x || profile.telegram || profile.website) ? (
          <ul className="mt-2 flex flex-wrap gap-2">
            {profile.x ? <Account label={`@${profile.x}`} service="X" href={`https://x.com/${profile.x}`} verified={profile.verified.x} /> : null}
            {profile.telegram ? (
              <Account label={`@${profile.telegram}`} service="Telegram" href={`https://t.me/${profile.telegram}`} verified={profile.verified.telegram} />
            ) : null}
            {profile.website ? <Account label={profile.website.replace(/^https:\/\//, "")} service="Website" href={profile.website} /> : null}
          </ul>
        ) : null}
      </div>
    </div>
  );
}

function Account({ label, service, href, verified }: { label: string; service: string; href: string; verified?: string }) {
  const checkable = service !== "Website";
  return (
    <li>
      <a
        href={verified ?? href}
        target="_blank"
        rel="noreferrer nofollow"
        title={verified ? `Verified: a public post by this account names this vault` : checkable ? "Not verified yet" : undefined}
        className={cx(
          "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors",
          verified ? "border-gain/40 text-ink hover:border-gain" : "border-line-strong text-ink-2 hover:text-ink",
        )}
      >
        <span className="text-ink-3">{service}</span>
        <span className="font-medium">{label}</span>
        {verified ? (
          <span className="inline-flex items-center gap-0.5 text-gain">
            <svg aria-hidden viewBox="0 0 12 12" className="size-3">
              <path d="M2.5 6.2 5 8.5l4.5-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            Verified
          </span>
        ) : checkable ? (
          <span className="text-ink-3">Unverified</span>
        ) : null}
      </a>
    </li>
  );
}
