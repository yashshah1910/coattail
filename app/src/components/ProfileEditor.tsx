"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import { useState } from "react";

import { cleanProfile, encodeSignature, profileMessage, profileProblems, proofText, type CallerProfile, type StoredProfile } from "@/lib/social";
import { SNAPSHOT } from "@/lib/snapshot";

import { useCallerProfile } from "./CallerProfile";
import { Button, Field, Panel, cx, inputClass } from "./ui";

/**
 * The caller's public profile: name, bio and accounts, signed by the caller wallet. Each social
 * account can then be verified with a public post that contains the vault address.
 */
export function ProfileEditor({ address }: { address: string }) {
  const { profile, setProfile } = useCallerProfile(address);
  // Key the form on the saved profile so it resets when that loads or changes.
  return <ProfileForm key={profile?.signedAt ?? "none"} address={address} saved={profile} onSaved={setProfile} />;
}

function ProfileForm({ address, saved, onSaved }: { address: string; saved: StoredProfile | null; onSaved: (p: StoredProfile) => void }) {
  const { signMessage } = useWallet();
  const [form, setForm] = useState<CallerProfile>({
    name: saved?.name ?? "",
    bio: saved?.bio ?? "",
    x: saved?.x ?? "",
    telegram: saved?.telegram ?? "",
    website: saved?.website ?? "",
  });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const clean = cleanProfile(form);
  const problems = profileProblems(clean);
  const set = (k: keyof CallerProfile) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm({ ...form, [k]: e.target.value });

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!signMessage || problems.length) return;
    setBusy(true);
    setMsg(null);
    try {
      const signedAt = new Date().toISOString();
      const sig = await signMessage(new TextEncoder().encode(profileMessage(address, clean, signedAt)));
      const res = await fetch(`/api/vault/${address}/profile`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ profile: clean, signedAt, signature: encodeSignature(sig) }),
      });
      const j = (await res.json()) as { profile?: StoredProfile; error?: string };
      if (!res.ok || !j.profile) setMsg({ tone: "error", text: j.error ?? "Couldn't save." });
      else onSaved(j.profile);
    } catch {
      setMsg({ tone: "error", text: "The wallet didn't sign. Nothing was saved." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title="Your public profile" description="Shown on the vault page. Your wallet signs it, so followers know it came from you.">
      <form onSubmit={save}>
        {/* Profiles are stored server-side; the hosted demo shows them but can't save changes. */}
        <fieldset disabled={SNAPSHOT} className="space-y-4">
        <Field label="Name">{(id) => <input id={id} className={inputClass} maxLength={40} value={form.name} onChange={set("name")} placeholder="How followers know you" />}</Field>
        <Field label="About you" hint="What you trade and how. Up to 280 characters.">
          {(id, d) => (
            <textarea id={id} aria-describedby={d} rows={3} maxLength={280} className={`${inputClass.replace("h-11", "")} py-2`} value={form.bio} onChange={set("bio")} />
          )}
        </Field>
        <Field label="X handle">{(id) => <input id={id} className={inputClass} value={form.x} onChange={set("x")} placeholder="@yourname" autoComplete="off" />}</Field>
        <Field label="Telegram channel">{(id) => <input id={id} className={inputClass} value={form.telegram} onChange={set("telegram")} placeholder="@yourchannel" autoComplete="off" />}</Field>
        <Field label="Website">{(id) => <input id={id} className={inputClass} value={form.website} onChange={set("website")} placeholder="https://" autoComplete="off" />}</Field>
        {problems.length ? <p className="text-sm text-loss">{problems[0]}</p> : null}
        {msg ? <p className={cx("text-sm", msg.tone === "error" ? "text-loss" : "text-gain")}>{msg.text}</p> : null}
        <Button type="submit" className="w-full" busy={busy} disabled={SNAPSHOT || !signMessage || problems.length > 0}>
          {saved ? "Sign and update" : "Sign and save"}
        </Button>
        {SNAPSHOT ? (
          <p className="text-xs text-ink-2">Profiles are read-only in the hosted demo.</p>
        ) : saved ? (
          <p className="text-xs text-ink-2">Saved. Changing a handle removes its verification.</p>
        ) : null}
        </fieldset>
      </form>

      {saved && !SNAPSHOT && (saved.x || saved.telegram) ? (
        <div className="mt-6 border-t border-line pt-5">
          <h3 className="text-sm font-semibold">Verify your accounts</h3>
          <p className="mt-1 text-sm leading-relaxed text-ink-2">Post this from the account, then paste the post&rsquo;s link:</p>
          <CopyLine text={proofText(address)} />
          <div className="mt-4 space-y-4">
            {saved.x ? <VerifyRow address={address} kind="x" label={`X @${saved.x}`} done={saved.verified.x} onVerified={onSaved} /> : null}
            {saved.telegram ? <VerifyRow address={address} kind="telegram" label={`Telegram @${saved.telegram}`} done={saved.verified.telegram} onVerified={onSaved} /> : null}
          </div>
        </div>
      ) : null}
    </Panel>
  );
}

function CopyLine({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-2 flex items-center gap-2 rounded-md border border-line bg-sunken p-2">
      <code className="chain min-w-0 flex-1 break-all text-xs text-ink">{text}</code>
      <button
        type="button"
        className="shrink-0 rounded px-2 py-1 text-xs font-medium text-accent-strong hover:bg-raised"
        onClick={() => {
          navigator.clipboard?.writeText(text).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          });
        }}
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

function VerifyRow({
  address,
  kind,
  label,
  done,
  onVerified,
}: {
  address: string;
  kind: "x" | "telegram";
  label: string;
  done?: string;
  onVerified: (p: StoredProfile) => void;
}) {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (done) {
    return (
      <p className="text-sm">
        <span className="font-medium text-gain">Verified</span> <span className="text-ink-2">{label}</span>{" "}
        <a href={done} target="_blank" rel="noreferrer" className="text-xs text-ink-2 underline underline-offset-2">
          proof
        </a>
      </p>
    );
  }
  async function verify() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/vault/${address}/verify`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind, url }),
      });
      const j = (await res.json()) as { profile?: StoredProfile; error?: string };
      if (!res.ok || !j.profile) setError(j.error ?? "Couldn't verify.");
      else onVerified(j.profile);
    } catch {
      setError("Couldn't reach the server.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div>
      <label htmlFor={`proof-${kind}`} className="block text-sm font-medium text-ink">
        {label}
      </label>
      <div className="mt-1.5 flex gap-2">
        <input
          id={`proof-${kind}`}
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder={kind === "x" ? "https://x.com/you/status/…" : "https://t.me/yourchannel/42"}
          className={cx(inputClass, "min-w-0 flex-1 text-sm")}
          autoComplete="off"
        />
        <Button type="button" variant="secondary" busy={busy} disabled={!url.trim()} onClick={verify}>
          Verify
        </Button>
      </div>
      {error ? <p className="mt-1.5 text-sm text-loss">{error}</p> : null}
    </div>
  );
}
