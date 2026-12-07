/**
 * Vault account decoding. Layout = Anchor `#[account] Vault` in programs/coattail/src/state.rs:
 * 8-byte discriminator sha256("account:Vault")[..8], then the fields in declaration order (borsh).
 */
import { Connection, PublicKey } from "@solana/web3.js";
import bs58Encode from "./base58";

import { PROGRAM_ID } from "@/config";
import { Reader, bytesEqual } from "./bytes";

export const VAULT_DISCRIMINATOR = Uint8Array.from([211, 8, 232, 43, 2, 152, 117, 119]);
/** 8 discriminator + Vault::INIT_SPACE (515). */
export const VAULT_ACCOUNT_SIZE = 523;

/** NAV per share and the high-water mark are scaled by this (math::PRICE_SCALE). */
export const PRICE_SCALE = 1_000_000_000_000n;
export const BPS = 10_000;
/** USDC and vault shares both use 6 decimals. */
export const USDC_DECIMALS = 6;

export type Mandate = {
  maxLeverageBps: number;
  priceBandBps: number;
  minCallerStakeBps: number;
  profitShareBps: number;
  callerNoticeSecs: bigint;
};

export type PhoenixConfig = {
  market: PublicKey;
  spline: PublicKey;
  assetId: number;
  perpAssetMap: PublicKey;
  globalVault: PublicKey;
  withdrawQueue: PublicKey;
  emberState: PublicKey;
  emberVault: PublicKey;
  phusdMint: PublicKey;
};

export type VaultStatus = "Active" | "WindingDown" | "Closed";

export type Vault = {
  address: PublicKey;
  caller: PublicKey;
  vaultId: bigint;
  shareMint: PublicKey;
  callerShares: bigint;
  usdcMint: PublicKey;
  vaultUsdc: PublicKey;
  vaultPhusd: PublicKey;
  traderAccount: PublicKey;
  phoenix: PhoenixConfig;
  mandate: Mandate;
  status: VaultStatus;
  highWaterMark: bigint;
  callerUnlockTs: bigint;
  bump: number;
  shareMintBump: number;
  vaultUsdcBump: number;
  vaultPhusdBump: number;
};

/** Mandate limits from `Mandate::is_valid` in state.rs. */
export const MANDATE_LIMITS = {
  maxLeverageBps: { min: 10_000, max: 100_000 },
  priceBandBps: { min: 1, max: 100 },
  minCallerStakeBps: { min: 500, max: 5_000 },
  profitShareBps: { min: 0, max: 5_000 },
  callerNoticeSecs: { min: 86_400 },
} as const;

export function mandateProblems(m: Mandate): string[] {
  const p: string[] = [];
  const L = MANDATE_LIMITS;
  // Written as !(in range) so NaN from an empty or invalid input counts as a problem.
  const inRange = (v: number, lo: number, hi: number) => Number.isInteger(v) && v >= lo && v <= hi;
  if (!inRange(m.maxLeverageBps, L.maxLeverageBps.min, L.maxLeverageBps.max))
    p.push("Max leverage must be between 1x and 10x.");
  if (!inRange(m.priceBandBps, L.priceBandBps.min, L.priceBandBps.max))
    p.push("Price band must be between 0.01% and 1%.");
  if (!inRange(m.minCallerStakeBps, L.minCallerStakeBps.min, L.minCallerStakeBps.max))
    p.push("Minimum caller stake must be between 5% and 50%.");
  if (!inRange(m.profitShareBps, L.profitShareBps.min, L.profitShareBps.max)) p.push("Profit share must be between 0% and 50%.");
  if (m.callerNoticeSecs < BigInt(L.callerNoticeSecs.min)) p.push("Exit notice must be at least 24 hours.");
  return p;
}

export function decodeVault(address: PublicKey, data: Uint8Array): Vault {
  if (data.length < VAULT_ACCOUNT_SIZE || !bytesEqual(data.subarray(0, 8), VAULT_DISCRIMINATOR)) {
    throw new Error("Not a Coattail vault account");
  }
  const r = new Reader(data).skip(8);
  const caller = r.pubkey();
  const vaultId = r.u64();
  const shareMint = r.pubkey();
  const callerShares = r.u64();
  const usdcMint = r.pubkey();
  const vaultUsdc = r.pubkey();
  const vaultPhusd = r.pubkey();
  const traderAccount = r.pubkey();
  const phoenix: PhoenixConfig = {
    market: r.pubkey(),
    spline: r.pubkey(),
    assetId: r.u32(),
    perpAssetMap: r.pubkey(),
    globalVault: r.pubkey(),
    withdrawQueue: r.pubkey(),
    emberState: r.pubkey(),
    emberVault: r.pubkey(),
    phusdMint: r.pubkey(),
  };
  const mandate: Mandate = {
    maxLeverageBps: r.u32(),
    priceBandBps: r.u16(),
    minCallerStakeBps: r.u16(),
    profitShareBps: r.u16(),
    callerNoticeSecs: r.i64(),
  };
  const statusTag = r.u8();
  if (statusTag > 2) throw new Error("Unknown vault status");
  return {
    address,
    caller,
    vaultId,
    shareMint,
    callerShares,
    usdcMint,
    vaultUsdc,
    vaultPhusd,
    traderAccount,
    phoenix,
    mandate,
    status: statusTag === 0 ? "Active" : statusTag === 1 ? "WindingDown" : "Closed",
    highWaterMark: r.u128(),
    callerUnlockTs: r.i64(),
    bump: r.u8(),
    shareMintBump: r.u8(),
    vaultUsdcBump: r.u8(),
    vaultPhusdBump: r.u8(),
  };
}

export async function fetchVault(connection: Connection, address: PublicKey): Promise<Vault | null> {
  const info = await connection.getAccountInfo(address);
  if (!info || !info.owner.equals(PROGRAM_ID)) return null;
  return decodeVault(address, info.data);
}

/** Every Vault account owned by the program, found by discriminator. */
export async function fetchAllVaults(connection: Connection): Promise<Vault[]> {
  const accounts = await connection.getProgramAccounts(PROGRAM_ID, {
    filters: [{ memcmp: { offset: 0, bytes: bs58Encode(VAULT_DISCRIMINATOR) } }],
  });
  const out: Vault[] = [];
  for (const a of accounts) {
    try {
      out.push(decodeVault(a.pubkey, a.account.data));
    } catch {
      // Skip accounts from an older layout rather than failing the whole list.
    }
  }
  return out;
}

// ---------- Derived numbers ----------

/** Total shares = follower share-token supply + caller shares held in vault state. */
export function totalShares(v: Vault, followerSupply: bigint): bigint {
  return followerSupply + v.callerShares;
}

/** Largest total supply the caller's stake allows (math::max_supply). */
export function maxSupply(v: Vault): bigint {
  if (v.mandate.minCallerStakeBps === 0) return BigInt(Number.MAX_SAFE_INTEGER);
  return (v.callerShares * BigInt(BPS)) / BigInt(v.mandate.minCallerStakeBps);
}

/** Caller's share of the vault in [0, 1]. */
export function callerStakeFraction(v: Vault, followerSupply: bigint): number {
  const total = totalShares(v, followerSupply);
  if (total === 0n) return 0;
  return Number((v.callerShares * 1_000_000n) / total) / 1_000_000;
}

/** Share of capacity used in [0, 1]; capacity = caller stake / min stake. */
export function capacityUsed(v: Vault, followerSupply: bigint): number {
  const cap = maxSupply(v);
  if (cap === 0n) return 0;
  return Math.min(1, Number((totalShares(v, followerSupply) * 1_000_000n) / cap) / 1_000_000);
}

/** NAV per share as a float (USDC per share), defined as 1.0 for an empty vault. */
export function navPerShare(nav: bigint, total: bigint): number {
  if (total === 0n) return 1;
  return Number((nav * PRICE_SCALE) / total) / Number(PRICE_SCALE);
}

export function highWaterMark(v: Vault): number {
  return Number(v.highWaterMark) / Number(PRICE_SCALE);
}

/**
 * NAV per share after the profit share the program pays at the start of every deposit and withdrawal
 * (mirror of math::performance_fee): what a share is actually priced at in that transaction.
 */
export function navPerShareAfterFee(v: Vault, nav: bigint, total: bigint): number {
  if (total === 0n) return 1;
  const nps = (nav * PRICE_SCALE) / total;
  if (nps <= v.highWaterMark || v.mandate.profitShareBps === 0) return Number(nps) / Number(PRICE_SCALE);
  const gain = ((nps - v.highWaterMark) * total) / PRICE_SCALE;
  const feeValue = (gain * BigInt(v.mandate.profitShareBps)) / BigInt(BPS);
  if (feeValue === 0n || feeValue >= nav) return Number(nps) / Number(PRICE_SCALE);
  const feeShares = (feeValue * total) / (nav - feeValue);
  return Number((nav * PRICE_SCALE) / (total + feeShares)) / Number(PRICE_SCALE);
}

/** Follower shares the vault can still accept before hitting its cap. */
export function remainingCapacityShares(v: Vault, followerSupply: bigint): bigint {
  const cap = maxSupply(v);
  const total = totalShares(v, followerSupply);
  return cap > total ? cap - total : 0n;
}
