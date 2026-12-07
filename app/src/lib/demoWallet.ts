/**
 * "Demo wallet": a burner keypair generated in the browser and kept in localStorage, so a demo can
 * run against a local validator or fork without installing a wallet extension.
 *
 * For local demos only. The key never leaves this browser, but localStorage is not a safe place for
 * a key that holds real funds.
 */
import { ed25519 } from "@noble/curves/ed25519";
import {
  BaseMessageSignerWalletAdapter,
  WalletName,
  WalletNotConnectedError,
  WalletReadyState,
  isVersionedTransaction,
  type TransactionOrVersionedTransaction,
} from "@solana/wallet-adapter-base";
import { Keypair, PublicKey } from "@solana/web3.js";

import { READ_ONLY_MESSAGE, SNAPSHOT, SNAPSHOT_META } from "./snapshot";

export const DEMO_WALLET_NAME = "Demo wallet" as WalletName<"Demo wallet">;
const STORAGE_KEY_BASE = "coattail.demo-wallet.v1";
const PROFILE_KEY = "coattail.demo-profile";

/**
 * Demo profile for this browser tab. Open the app with `?as=caller` in one tab and `?as=follower`
 * in another to act as two people at once; each profile keeps its own key. Defaults to "default".
 */
export function demoProfile(): string {
  if (typeof window === "undefined") return "default";
  try {
    const fromUrl = new URLSearchParams(window.location.search).get("as");
    if (fromUrl && /^[a-z0-9-]{1,24}$/i.test(fromUrl)) window.sessionStorage.setItem(PROFILE_KEY, fromUrl);
    return window.sessionStorage.getItem(PROFILE_KEY) ?? "default";
  } catch {
    return "default";
  }
}

function storageKey(): string {
  const p = demoProfile();
  return p === "default" ? STORAGE_KEY_BASE : `${STORAGE_KEY_BASE}:${p}`;
}

const ICON =
  "data:image/svg+xml," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#56645D"/><path d="M9 12h14v10H9z" fill="none" stroke="#fff" stroke-width="2"/><path d="M12 12V9h8v3" fill="none" stroke="#fff" stroke-width="2"/></svg>',
  );

function loadOrCreate(): Keypair {
  try {
    const raw = window.localStorage.getItem(storageKey());
    if (raw) return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw) as number[]));
  } catch {
    // Fall through and create a fresh key.
  }
  const kp = Keypair.generate();
  try {
    window.localStorage.setItem(storageKey(), JSON.stringify(Array.from(kp.secretKey)));
  } catch {
    // Private mode: the key lives for this session only.
  }
  return kp;
}

/** Forget the stored demo key. The next connect creates a new one. */
export function resetDemoWallet() {
  try {
    window.localStorage.removeItem(storageKey());
  } catch {
    // Nothing stored.
  }
}

export class DemoWalletAdapter extends BaseMessageSignerWalletAdapter<"Demo wallet"> {
  name = DEMO_WALLET_NAME;
  url = "https://solana.com/developers";
  icon = ICON;
  supportedTransactionVersions = new Set(["legacy", 0] as const);

  private _keypair: Keypair | null = null;
  /** Read-only demo: the seeded wallet this tab looks through. It holds no key. */
  private _watch: PublicKey | null = null;
  private _connecting = false;

  get publicKey(): PublicKey | null {
    return this._watch ?? this._keypair?.publicKey ?? null;
  }
  get connecting(): boolean {
    return this._connecting;
  }
  get readyState(): WalletReadyState {
    // "Installed" lets the wallet provider reconnect it automatically after a page change.
    return typeof window === "undefined" ? WalletReadyState.Unsupported : WalletReadyState.Installed;
  }

  async connect(): Promise<void> {
    if (SNAPSHOT) {
      this._watch = new PublicKey(demoProfile() === "caller" ? SNAPSHOT_META.caller : SNAPSHOT_META.follower);
      this.emit("connect", this._watch);
      return;
    }
    if (this._keypair) {
      // Already connected (e.g. the provider remounted): announce it again so the UI picks it up.
      this.emit("connect", this._keypair.publicKey);
      return;
    }
    this._connecting = true;
    try {
      this._keypair = loadOrCreate();
      this.emit("connect", this._keypair.publicKey);
    } finally {
      this._connecting = false;
    }
  }

  async disconnect(): Promise<void> {
    this._keypair = null;
    this._watch = null;
    this.emit("disconnect");
  }

  async signTransaction<T extends TransactionOrVersionedTransaction<this["supportedTransactionVersions"]>>(
    tx: T,
  ): Promise<T> {
    // Hosted sandbox: transactions go unsigned; the sandbox runs them without checking signatures.
    if (SNAPSHOT) return tx;
    const kp = this._keypair;
    if (!kp) throw new WalletNotConnectedError();
    if (isVersionedTransaction(tx)) tx.sign([kp]);
    else tx.partialSign(kp);
    return tx;
  }

  async signMessage(message: Uint8Array): Promise<Uint8Array> {
    if (SNAPSHOT) throw new Error(READ_ONLY_MESSAGE);
    const kp = this._keypair;
    if (!kp) throw new WalletNotConnectedError();
    // A Solana secret key is the 32-byte ed25519 seed followed by the public key.
    return ed25519.sign(message, kp.secretKey.slice(0, 32));
  }
}
