"use client";

import { WalletReadyState, type WalletName } from "@solana/wallet-adapter-base";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { LAMPORTS_PER_SOL } from "@solana/web3.js";
import { useEffect, useRef, useState } from "react";

import { IS_LOCAL_RPC } from "@/config";
import { DEMO_WALLET_NAME, demoProfile, resetDemoWallet } from "@/lib/demoWallet";
import { SNAPSHOT } from "@/lib/snapshot";
import { shortAddress } from "@/lib/format";
import { Button, cx } from "./ui";

/** Wallet-library errors, re-dispatched by Providers. */
export const WALLET_ERROR_EVENT = "coattail-wallet-error";
/** How long a connect may wait on the wallet before it is reset. */
const CONNECT_TIMEOUT_MS = 45_000;

export function WalletButton() {
  const { wallets, wallet, publicKey, connected, connecting, select, connect, disconnect } = useWallet();
  const { connection } = useConnection();
  const dialog = useRef<HTMLDialogElement>(null);
  const [menu, setMenu] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  // The wallet list only exists in the browser, so render it only while the dialog is open.
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenu(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setMenu(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [menu]);

  useEffect(() => {
    if (open && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [open]);

  // A wallet that needs unlocking or approval opens its own window, which can land behind the
  // browser. Say so while we wait, and give up after a while instead of spinning forever.
  const [hint, setHint] = useState<string | null>(null);
  useEffect(() => {
    if (!connecting) return;
    const name = wallet?.adapter.name ?? "your wallet";
    const timer = setTimeout(() => {
      disconnect().catch(() => {});
      setHint(`${name} didn't answer. Open the ${name} extension, unlock it, and try again.`);
    }, CONNECT_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [connecting, wallet, disconnect]);
  useEffect(() => {
    const onError = (e: Event) => {
      if (connected) return;
      const msg = String((e as CustomEvent).detail ?? "");
      setHint(/reject|denied|cancel/i.test(msg) ? "The connection was cancelled in the wallet." : `Could not connect: ${msg}`);
    };
    window.addEventListener(WALLET_ERROR_EVENT, onError);
    return () => window.removeEventListener(WALLET_ERROR_EVENT, onError);
  }, [connected]);

  const choose = (name: WalletName) => {
    // Selecting the wallet that is already selected does not trigger a connect, so connect directly.
    setHint(null);
    if (wallet?.adapter.name === name) connect().catch(() => setNote("Could not connect."));
    else select(name);
    dialog.current?.close();
  };

  if (connected && publicKey) {
    const isDemo = wallet?.adapter.name === DEMO_WALLET_NAME;
    return (
      <div className="relative" ref={menuRef}>
        <Button variant="secondary" onClick={() => setMenu((m) => !m)} aria-expanded={menu} aria-haspopup="menu">
          {wallet ? <WalletIcon src={wallet.adapter.icon} className="size-4 rounded-sm" /> : null}
          <span className="tabular">{shortAddress(publicKey)}</span>
        </Button>
        {menu ? (
          <div
            role="menu"
            className="absolute right-0 top-12 z-40 w-72 rounded-lg border border-line bg-surface p-2 shadow-[0_8px_24px_-12px_rgba(20,32,27,0.35)]"
          >
            <p className="px-2 pb-2 pt-1 text-xs text-ink-2">
              {wallet?.adapter.name}
              {isDemo ? ` (${demoProfile()}), local demo only` : ""}
            </p>
            <p className="break-all px-2 pb-2 text-sm tabular text-ink">{publicKey.toBase58()}</p>
            <MenuItem
              onClick={() => {
                navigator.clipboard?.writeText(publicKey.toBase58());
                setNote("Address copied.");
              }}
            >
              Copy address
            </MenuItem>
            {isDemo && IS_LOCAL_RPC ? (
              <MenuItem
                onClick={async () => {
                  setNote("Requesting 2 SOL…");
                  try {
                    const sig = await connection.requestAirdrop(publicKey, 2 * LAMPORTS_PER_SOL);
                    await connection.confirmTransaction(sig, "confirmed");
                    setNote("Airdropped 2 SOL for fees.");
                  } catch {
                    setNote("Airdrop failed. Is a local validator running?");
                  }
                }}
              >
                Airdrop 2 SOL (local)
              </MenuItem>
            ) : null}
            {isDemo ? (
              <MenuItem
                onClick={async () => {
                  await disconnect();
                  resetDemoWallet();
                  setMenu(false);
                }}
              >
                Forget demo key
              </MenuItem>
            ) : null}
            <MenuItem
              onClick={async () => {
                await disconnect();
                setMenu(false);
              }}
            >
              Disconnect
            </MenuItem>
            {note ? (
              <p role="status" className="px-2 pt-2 text-xs text-ink-2">
                {note}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <>
      <div className="relative">
        <Button onClick={() => setOpen(true)} busy={connecting}>
          {connecting ? "Connecting" : "Connect wallet"}
        </Button>
        {connecting || hint ? (
          <div
            role="status"
            className="absolute right-0 top-12 z-40 w-72 rounded-lg border border-line bg-surface p-3 text-sm leading-relaxed text-ink-2 shadow-[0_8px_24px_-12px_rgba(20,32,27,0.35)]"
          >
            {connecting
              ? `Waiting for ${wallet?.adapter.name ?? "your wallet"}: unlock it and approve the connection in its window. It may have opened behind this one.`
              : hint}
            <button
              type="button"
              className="mt-2 block font-medium text-accent-strong underline underline-offset-2"
              onClick={() => {
                if (connecting) disconnect().catch(() => {});
                setHint(null);
              }}
            >
              {connecting ? "Cancel" : "Dismiss"}
            </button>
          </div>
        ) : null}
      </div>
      <dialog
        ref={dialog}
        aria-labelledby="connect-title"
        className="m-auto w-[min(26rem,calc(100vw-2rem))] rounded-lg border border-line bg-surface p-0 text-ink backdrop:bg-ink/40"
        onClose={() => setOpen(false)}
        onClick={(e) => e.target === dialog.current && dialog.current?.close()}
      >
        <div className="p-5">
          <div className="flex items-center justify-between">
            <h2 id="connect-title" className="text-base font-semibold">
              Connect a wallet
            </h2>
            <button
              className="rounded-md px-2 py-1 text-sm text-ink-2 hover:text-ink"
              onClick={() => dialog.current?.close()}
            >
              Close
            </button>
          </div>
          <ul className="mt-4 space-y-2">
            {(open ? wallets : []).map((w) => {
              const isDemo = w.adapter.name === DEMO_WALLET_NAME;
              const usable = w.readyState === WalletReadyState.Installed || w.readyState === WalletReadyState.Loadable;
              return (
                <li key={w.adapter.name}>
                  {usable ? (
                    <button
                      onClick={() => choose(w.adapter.name)}
                      className={cx(
                        "flex w-full items-center gap-3 rounded-lg border border-line px-3 py-3 text-left hover:border-ink-2",
                        isDemo && "border-dashed",
                      )}
                    >
                      <WalletIcon src={w.adapter.icon} className="size-7 rounded-md" />
                      <span className="flex-1">
                        <span className="block text-sm font-medium">{w.adapter.name}</span>
                        {isDemo ? (
                          <span className="block text-xs text-caution">
                            {SNAPSHOT
                              ? demoProfile() === "caller"
                                ? "Sandbox: act as the caller of the demo vaults."
                                : "Sandbox: act as a follower with demo USDC."
                              : "Local demo only. A throwaway key stored in this browser."}
                          </span>
                        ) : w.readyState === WalletReadyState.Installed ? (
                          <span className="block text-xs text-ink-2">Detected</span>
                        ) : null}
                      </span>
                    </button>
                  ) : (
                    <a
                      href={w.adapter.url}
                      target="_blank"
                      rel="noreferrer"
                      className="flex w-full items-center gap-3 rounded-lg border border-line px-3 py-3 text-left hover:border-ink-2"
                    >
                      <WalletIcon src={w.adapter.icon} className="size-7 rounded-md opacity-70" />
                      <span className="flex-1">
                        <span className="block text-sm font-medium">{w.adapter.name}</span>
                        <span className="block text-xs text-ink-2">Not installed. Opens the download page.</span>
                      </span>
                    </a>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      </dialog>
    </>
  );
}

function MenuItem({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <button role="menuitem" onClick={onClick} className="block w-full rounded-md px-2 py-2 text-left text-sm hover:bg-sunken">
      {children}
    </button>
  );
}

/** Wallet icons are data URIs supplied by the adapters, so next/image adds nothing here. */
function WalletIcon({ src, className }: { src: string; className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" className={className} />;
}
