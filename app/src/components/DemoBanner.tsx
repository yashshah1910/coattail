"use client";

import { useEffect, useState } from "react";

import { SANDBOX_EVENT, resetSandbox, sandboxTxs } from "@/lib/sandboxClient";
import { SNAPSHOT } from "@/lib/snapshot";

/**
 * Shown on every page of the hosted demo. Deposits, trades and withdrawals run the real Coattail and
 * Phoenix programs against a copy of a mainnet fork's state, for this browser only.
 */
export function DemoBanner() {
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!SNAPSHOT) return;
    const update = () => setCount(sandboxTxs().length);
    update();
    window.addEventListener(SANDBOX_EVENT, update);
    window.addEventListener("storage", update);
    return () => {
      window.removeEventListener(SANDBOX_EVENT, update);
      window.removeEventListener("storage", update);
    };
  }, []);
  if (!SNAPSHOT) return null;
  return (
    <div className="border-b border-caution/30 bg-caution-soft">
      <p className="mx-auto max-w-6xl px-4 py-2 text-sm leading-relaxed text-ink sm:px-6">
        <span className="font-medium text-caution">Sandbox demo.</span> Deposits, trades and withdrawals run the real Coattail
        and Phoenix programs against a copy of a Solana mainnet fork, in this browser only. Try it as the{" "}
        {/* Full page loads on purpose: switching demo wallet reconnects the wallet provider. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a className="font-medium underline underline-offset-2" href="/vault/2Z243JLUtp7bsDnuZEAmSgD5hfpa7i1MnTghw8fUYHoD?as=follower">
          follower
        </a>{" "}
        or the{" "}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a className="font-medium underline underline-offset-2" href="/vault/2Z243JLUtp7bsDnuZEAmSgD5hfpa7i1MnTghw8fUYHoD/caller?as=caller">
          caller
        </a>
        .
        {count > 0 ? (
          <>
            {" "}
            You&rsquo;ve sent {count} transaction{count === 1 ? "" : "s"}.{" "}
            <button
              type="button"
              onClick={() => {
                resetSandbox();
                window.location.reload();
              }}
              className="font-medium underline underline-offset-2"
            >
              Start over
            </button>
          </>
        ) : null}
      </p>
    </div>
  );
}
