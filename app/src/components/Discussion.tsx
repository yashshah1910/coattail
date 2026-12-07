"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import { useEffect, useState } from "react";

import { shortAddress, timeAgo } from "@/lib/format";
import { commentMessage, encodeSignature, type Comment } from "@/lib/social";
import { SNAPSHOT } from "@/lib/snapshot";
import { Button, cx } from "./ui";

export function useComments(address: string) {
  const [comments, setComments] = useState<Comment[] | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    fetch(`/api/vault/${address}/comments`)
      .then((r) => r.json())
      .then((j: { comments?: Comment[] }) => alive && setComments(j.comments ?? []))
      .catch(() => alive && setComments([]));
    return () => {
      alive = false;
    };
  }, [address, tick]);
  return { comments, refresh: () => setTick((t) => t + 1) };
}

/**
 * Comments on a vault. Each is signed by the commenter's wallet, and the server notes whether
 * that wallet was the caller or a holder when it posted, so holders' voices are easy to find.
 */
export function Discussion({ address, comments, onPosted }: { address: string; comments: Comment[] | null; onPosted: () => void }) {
  const { publicKey, signMessage } = useWallet();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "holders">("all");

  async function post(e: React.FormEvent) {
    e.preventDefault();
    const t = text.trim();
    if (!t || !publicKey || !signMessage) return;
    setBusy(true);
    setError(null);
    try {
      const signedAt = new Date().toISOString();
      const sig = await signMessage(new TextEncoder().encode(commentMessage(address, t, signedAt)));
      const res = await fetch(`/api/vault/${address}/comments`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ wallet: publicKey.toBase58(), text: t, signedAt, signature: encodeSignature(sig) }),
      });
      const j = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(j.error ?? "Couldn't post.");
        return;
      }
      setText("");
      onPosted();
    } catch {
      setError("The wallet didn't sign. Nothing was posted.");
    } finally {
      setBusy(false);
    }
  }

  const shown = (comments ?? []).filter((c) => filter === "all" || c.role !== "visitor");

  return (
    <section aria-labelledby="discussion-title" className="rounded-lg border border-line bg-surface p-5 sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="discussion-title" className="text-base font-semibold">
            Discussion
          </h2>
          <p className="mt-1 text-sm text-ink-2">Every comment is signed by a wallet. Badges show who held shares when they wrote it.</p>
        </div>
        <div role="radiogroup" aria-label="Show" className="flex rounded-md border border-line p-0.5 text-sm">
          {(["all", "holders"] as const).map((f) => (
            <button
              key={f}
              type="button"
              role="radio"
              aria-checked={filter === f}
              onClick={() => setFilter(f)}
              className={cx("rounded px-2.5 py-1", filter === f ? "bg-raised text-ink" : "text-ink-2 hover:text-ink")}
            >
              {f === "all" ? "Everyone" : "Holders only"}
            </button>
          ))}
        </div>
      </div>

      {SNAPSHOT ? (
        <p className="mt-5 rounded-md bg-sunken px-3 py-2.5 text-sm text-ink-2">
          Comments are read-only in the hosted demo. Each one below is signed by the wallet that wrote it, and marked when that
          wallet held shares.
        </p>
      ) : publicKey ? (
        signMessage ? (
          <form onSubmit={post} className="mt-5">
            <label htmlFor="comment" className="sr-only">
              Your comment
            </label>
            <textarea
              id="comment"
              rows={3}
              maxLength={500}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Ask the caller something, or share how it's going"
              className="w-full resize-y rounded-md border border-line-strong bg-sunken px-3 py-2 text-sm text-ink placeholder:text-ink-3 focus:border-accent focus:outline-none"
            />
            <div className="mt-2 flex items-center justify-between gap-3">
              <p className={cx("text-xs", error ? "text-loss" : "text-ink-2")}>{error ?? `${text.length}/500. Your wallet signs it; no transaction, no fee.`}</p>
              <Button type="submit" busy={busy} disabled={!text.trim()}>
                Sign and post
              </Button>
            </div>
          </form>
        ) : (
          <p className="mt-5 rounded-md bg-sunken px-3 py-2.5 text-sm text-ink-2">This wallet can&rsquo;t sign messages, so it can&rsquo;t comment.</p>
        )
      ) : (
        <p className="mt-5 rounded-md bg-sunken px-3 py-2.5 text-sm text-ink-2">Connect a wallet to comment.</p>
      )}

      <ul className="mt-6 divide-y divide-line">
        {comments === null ? (
          <li className="py-4 text-sm text-ink-2">Loading comments…</li>
        ) : shown.length === 0 ? (
          <li className="py-4 text-sm text-ink-2">{filter === "all" ? "No comments yet. Be the first to ask the caller something." : "No comments from holders yet."}</li>
        ) : (
          shown.map((c) => (
            <li key={c.id} className="flex gap-3 py-4">
              <span
                aria-hidden
                className={cx(
                  "flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-medium",
                  c.role === "caller" ? "bg-accent-soft text-accent-strong" : "bg-raised text-ink-2",
                )}
              >
                {c.wallet.slice(0, 2)}
              </span>
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                  <span className="chain text-ink">{shortAddress(c.wallet)}</span>
                  {c.role === "caller" ? (
                    <span className="rounded bg-accent-soft px-1.5 py-0.5 text-xs font-medium text-accent-strong">Caller</span>
                  ) : c.role === "holder" ? (
                    <span className="rounded bg-gain-soft px-1.5 py-0.5 text-xs font-medium text-gain">Holder, {(c.share * 100).toFixed(c.share < 0.1 ? 1 : 0)}%</span>
                  ) : null}
                  <span className="text-xs text-ink-2" suppressHydrationWarning>{timeAgo(Math.floor(Date.parse(c.signedAt) / 1000))}</span>
                </p>
                <p className="mt-1 whitespace-pre-wrap break-words text-[0.9375rem] leading-relaxed text-ink">{c.text}</p>
              </div>
            </li>
          ))
        )}
      </ul>
    </section>
  );
}
