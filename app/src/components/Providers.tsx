"use client";

import { Buffer } from "buffer";
import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { PhantomWalletAdapter } from "@solana/wallet-adapter-phantom";
import { SolflareWalletAdapter } from "@solana/wallet-adapter-solflare";
import { MotionConfig } from "motion/react";
import { useCallback, useMemo } from "react";

import { RPC_URL, SHOW_DEMO_WALLET } from "@/config";
import { DemoWalletAdapter } from "@/lib/demoWallet";
import { WALLET_ERROR_EVENT } from "./WalletButton";
import { sandboxFetch } from "@/lib/sandboxClient";
import { SNAPSHOT } from "@/lib/snapshot";

// In the hosted demo, ?as=caller or ?as=follower opens the app already connected as that demo wallet.
if (SNAPSHOT && typeof window !== "undefined" && new URLSearchParams(window.location.search).has("as")) {
  try {
    window.localStorage.setItem("coattail.wallet", JSON.stringify("Demo wallet"));
  } catch {
    // Storage blocked: the visitor picks the demo wallet from the menu.
  }
}

// @solana/web3.js and spl-token expect a global Buffer in the browser.
if (typeof globalThis !== "undefined" && !(globalThis as { Buffer?: unknown }).Buffer) {
  (globalThis as { Buffer?: unknown }).Buffer = Buffer;
}

export function Providers({ children }: { children: React.ReactNode }) {
  const wallets = useMemo(() => {
    const list = [new PhantomWalletAdapter(), new SolflareWalletAdapter()];
    return SHOW_DEMO_WALLET ? [...list, new DemoWalletAdapter()] : list;
  }, []);

  // Every action shows its own outcome (including program errors), so the wallet library does not
  // log them. Its errors are passed on as an event; the wallet button shows the ones that happen
  // while connecting (locked wallet, rejected request), which nothing else would report.
  const onError = useCallback((error: Error) => {
    window.dispatchEvent(new CustomEvent(WALLET_ERROR_EVENT, { detail: error?.message || error?.name || "Wallet error" }));
  }, []);

  return (
    <ConnectionProvider endpoint={RPC_URL} config={{ commitment: "confirmed", ...(SNAPSHOT ? { fetch: sandboxFetch } : {}) }}>
      <WalletProvider wallets={wallets} autoConnect localStorageKey="coattail.wallet" onError={onError}>
        <MotionConfig reducedMotion="user">{children}</MotionConfig>
      </WalletProvider>
    </ConnectionProvider>
  );
}
