"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import { useEffect, useRef, useState } from "react";

import { sandboxTxs } from "@/lib/sandboxClient";
import { SNAPSHOT } from "@/lib/snapshot";
import { Panel, cx } from "./ui";

const SUGGESTIONS = [
  "What happens to my money if SOL drops 10%?",
  "What can the caller do with my deposit?",
  "How do I get my money out right now?",
  "How does the caller get paid?",
];

type State = { kind: "idle" } | { kind: "asking"; question: string; answer: string } | { kind: "done"; question: string; answer: string } | { kind: "error"; question: string; message: string };

/**
 * Questions about this vault, answered by Claude from data the server reads from Solana. Hidden
 * when the server has no Anthropic API key.
 */
export function VaultAssistant({ address }: { address: string }) {
  const { publicKey } = useWallet();
  const [enabled, setEnabled] = useState(false);
  const [text, setText] = useState("");
  const [state, setState] = useState<State>({ kind: "idle" });
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/ask")
      .then((r) => r.json())
      .then((j: { enabled?: boolean }) => alive && setEnabled(!!j.enabled))
      .catch(() => {});
    return () => {
      alive = false;
      abort.current?.abort();
    };
  }, []);

  if (!enabled) return null;

  async function ask(question: string) {
    const q = question.trim();
    if (!q) return;
    abort.current?.abort();
    const ctrl = new AbortController();
    abort.current = ctrl;
    setText("");
    setState({ kind: "asking", question: q, answer: "" });
    try {
      const res = await fetch("/api/ask", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ vault: address, question: q, wallet: publicKey?.toBase58(), ...(SNAPSHOT ? { sandbox: sandboxTxs() } : {}) }),
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        setState({ kind: "error", question: q, message: j.error ?? "The assistant didn't answer." });
        return;
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let answer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        answer += dec.decode(value, { stream: true });
        setState({ kind: "asking", question: q, answer });
      }
      setState({ kind: "done", question: q, answer });
    } catch (e) {
      if ((e as Error).name !== "AbortError") setState({ kind: "error", question: q, message: "The connection dropped. Try again." });
    }
  }

  const busy = state.kind === "asking";

  return (
    <Panel
      title="Ask about this vault"
      description="Answers come from this vault's rules and live numbers on Solana. They explain; they don't advise."
    >
      <div className="flex flex-wrap gap-2">
        {SUGGESTIONS.map((s) => (
          <button
            key={s}
            type="button"
            disabled={busy}
            onClick={() => ask(s)}
            className="rounded-full border border-line-strong px-3 py-1.5 text-left text-sm text-ink-2 transition-colors hover:border-ink-3 hover:text-ink disabled:opacity-50"
          >
            {s}
          </button>
        ))}
      </div>

      <form
        className="mt-4 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          ask(text);
        }}
      >
        <label htmlFor="vault-q" className="sr-only">
          Your question
        </label>
        <input
          id="vault-q"
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={500}
          placeholder="Or ask your own question"
          autoComplete="off"
          className="h-10 min-w-0 flex-1 rounded-md border border-line-strong bg-sunken px-3 text-sm text-ink placeholder:text-ink-3 focus:border-accent focus:outline-none"
        />
        <button
          type="submit"
          disabled={busy || !text.trim()}
          className="h-10 shrink-0 rounded-md bg-accent-fill px-4 text-sm font-medium text-on-accent transition-colors hover:bg-accent-fill-hover disabled:opacity-50"
        >
          Ask
        </button>
      </form>

      {state.kind !== "idle" ? (
        <div className="mt-5 border-t border-line pt-4" aria-live="polite">
          <p className="text-sm font-medium text-ink">{state.question}</p>
          {state.kind === "error" ? (
            <p className="mt-2 text-sm text-loss">{state.message}</p>
          ) : (
            <p className={cx("mt-2 whitespace-pre-wrap text-[0.9375rem] leading-relaxed text-ink-2", busy && !state.answer && "animate-pulse")}>
              {state.answer || "Reading the vault…"}
              {busy && state.answer ? <span aria-hidden className="ml-0.5 inline-block h-4 w-1.5 translate-y-0.5 animate-pulse bg-ink-3" /> : null}
            </p>
          )}
          {state.kind === "done" ? (
            <p className="mt-3 text-xs text-ink-2">Written by Claude from on-chain data. Check the numbers above before acting on them.</p>
          ) : null}
        </div>
      ) : null}
    </Panel>
  );
}
