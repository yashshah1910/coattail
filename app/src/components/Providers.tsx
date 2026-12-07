"use client";

import { Buffer } from "buffer";
import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { PhantomWalletAdapter } from "@solana/wallet-adapter-phantom";
import { SolflareWalletAdapter } from "@solana/wallet-adapter-solflare";
import { useMemo } from "react";

import { RPC_URL, SHOW_DEMO_WALLET } from "@/config";
import { DemoWalletAdapter } from "@/lib/demoWallet";

// @solana/web3.js and spl-token expect a global Buffer in the browser.
if (typeof globalThis !== "undefined" && !(globalThis as { Buffer?: unknown }).Buffer) {
  (globalThis as { Buffer?: unknown }).Buffer = Buffer;
}

export function Providers({ children }: { children: React.ReactNode }) {
  const wallets = useMemo(() => {
    const list = [new PhantomWalletAdapter(), new SolflareWalletAdapter()];
    return SHOW_DEMO_WALLET ? [...list, new DemoWalletAdapter()] : list;
  }, []);

  return (
    <ConnectionProvider endpoint={RPC_URL} config={{ commitment: "confirmed" }}>
      <WalletProvider wallets={wallets} autoConnect localStorageKey="coattail.wallet">
        {children}
      </WalletProvider>
    </ConnectionProvider>
  );
}
