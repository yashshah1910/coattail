/**
 * Read-only Phoenix views and unit conversions.
 *
 * The vault's live equity and position come from Hawkeye, Phoenix's read-only margin program. Its
 * views return their result as program return data, so the app simulates a Hawkeye instruction
 * (no signature, nothing sent) and decodes the return data with the same offsets the program uses
 * in programs/coattail/src/phoenix.rs.
 */
import {
  Connection,
  PublicKey,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import { unpackAccount, unpackMint } from "@solana/spl-token";
import { Buffer } from "buffer";

import {
  HAWKEYE_PROGRAM_ID,
  PHOENIX_GLOBAL_CONFIG,
  PHOENIX_PROGRAM_ID,
  type MarketParams,
} from "@/config";
import { Writer } from "./bytes";
import { DEFAULT_ARENAS, type Arenas } from "./coattail";
import { BPS, PRICE_SCALE, totalShares, type Vault } from "./vault";

export const HAWKEYE_DISCRIMINATORS = {
  view_margin: [178, 10, 124, 173, 236, 210, 117, 6],
  view_margin_for_asset: [32, 18, 175, 254, 161, 237, 77, 155],
} as const;

export type Margin = {
  collateral: bigint;
  withdrawable: bigint;
  unrealizedPnl: bigint;
  unsettledFunding: bigint;
  /** collateral + unrealized PnL + unsettled funding, micro-USD. */
  equity: bigint;
};

export type AssetView = {
  baseLots: bigint;
  markPriceTicks: bigint;
  /** Signed position value in micro-USD. */
  positionValue: bigint;
};

export function hawkeyeIx(vault: Vault, data: Buffer, arenas: Arenas = DEFAULT_ARENAS): TransactionInstruction {
  const ro = (pubkey: PublicKey) => ({ pubkey, isSigner: false, isWritable: false });
  return new TransactionInstruction({
    programId: HAWKEYE_PROGRAM_ID,
    keys: [
      ro(PHOENIX_PROGRAM_ID),
      ro(PHOENIX_GLOBAL_CONFIG),
      ...arenas.gti.map(ro),
      ...arenas.atb.map(ro),
      ro(vault.phoenix.perpAssetMap),
      ro(vault.traderAccount),
    ],
    data,
  });
}

async function simulateReturn(
  connection: Connection,
  feePayer: PublicKey,
  ix: TransactionInstruction,
): Promise<Uint8Array> {
  const msg = new TransactionMessage({
    payerKey: feePayer,
    recentBlockhash: PublicKey.default.toBase58(),
    instructions: [ix],
  }).compileToV0Message();
  const res = await connection.simulateTransaction(new VersionedTransaction(msg), {
    sigVerify: false,
    replaceRecentBlockhash: true,
    commitment: "confirmed",
  });
  if (res.value.err) throw new Error("Phoenix view failed: the vault's trader account may not be onboarded yet");
  const rd = res.value.returnData;
  if (!rd || rd.programId !== HAWKEYE_PROGRAM_ID.toBase58()) throw new Error("Phoenix view returned no data");
  return Buffer.from(rd.data[0], "base64");
}

const dv = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

export function decodeMargin(rd: Uint8Array): Margin {
  if (rd.length !== 112) throw new Error("Unexpected Hawkeye margin view size");
  const v = dv(rd);
  const collateral = v.getBigInt64(16, true);
  const withdrawable = v.getBigUint64(40, true);
  const unrealizedPnl = v.getBigInt64(88, true);
  const unsettledFunding = v.getBigInt64(104, true);
  return { collateral, withdrawable, unrealizedPnl, unsettledFunding, equity: collateral + unrealizedPnl + unsettledFunding };
}

export function decodeAssetView(rd: Uint8Array, assetId: number): AssetView {
  if (rd.length !== 128) throw new Error("Unexpected Hawkeye asset view size");
  const v = dv(rd);
  if (v.getUint32(8, true) !== assetId) throw new Error("Hawkeye returned a different asset");
  return {
    baseLots: v.getBigInt64(24, true),
    markPriceTicks: v.getBigUint64(40, true),
    positionValue: v.getBigInt64(56, true),
  };
}

export async function viewMargin(connection: Connection, vault: Vault, arenas = DEFAULT_ARENAS): Promise<Margin> {
  const data = new Writer().bytes(HAWKEYE_DISCRIMINATORS.view_margin).toBuffer();
  return decodeMargin(await simulateReturn(connection, vault.caller, hawkeyeIx(vault, data, arenas)));
}

export async function viewAsset(connection: Connection, vault: Vault, arenas = DEFAULT_ARENAS): Promise<AssetView> {
  const data = new Writer()
    .bytes(HAWKEYE_DISCRIMINATORS.view_margin_for_asset)
    .u32(vault.phoenix.assetId)
    .bytes([0, 0, 0, 0])
    .toBuffer();
  return decodeAssetView(
    await simulateReturn(connection, vault.caller, hawkeyeIx(vault, data, arenas)),
    vault.phoenix.assetId,
  );
}

export type Balances = {
  followerSupply: bigint;
  idleUsdc: bigint;
  idlePhusd: bigint;
};

export async function fetchBalances(connection: Connection, vault: Vault): Promise<Balances> {
  const [mint, usdc, phusd] = await connection.getMultipleAccountsInfo([
    vault.shareMint,
    vault.vaultUsdc,
    vault.vaultPhusd,
  ]);
  return {
    followerSupply: mint ? unpackMint(vault.shareMint, mint).supply : 0n,
    idleUsdc: usdc ? unpackAccount(vault.vaultUsdc, usdc).amount : 0n,
    idlePhusd: phusd ? unpackAccount(vault.vaultPhusd, phusd).amount : 0n,
  };
}

export type LiveState = Balances & {
  totalShares: bigint;
  /** null when the Phoenix views could not be read (e.g. trader account not onboarded). */
  margin: Margin | null;
  asset: AssetView | null;
  /** Vault NAV in micro-USDC: Phoenix equity + idle USDC + idle PhUSD (common::vault_nav). */
  nav: bigint;
  navPerShare: number;
  /** False when Phoenix's margin view failed for a vault with shares: NAV is then unknown, not zero. */
  navKnown: boolean;
  phoenixError: string | null;
};

export async function fetchLiveState(
  connection: Connection,
  vault: Vault,
  opts: { withPosition?: boolean } = {},
): Promise<LiveState> {
  const balances = await fetchBalances(connection, vault);
  let margin: Margin | null = null;
  let asset: AssetView | null = null;
  let phoenixError: string | null = null;
  try {
    [margin, asset] = await Promise.all([
      viewMargin(connection, vault),
      opts.withPosition === false ? Promise.resolve(null) : viewAsset(connection, vault),
    ]);
  } catch (e) {
    phoenixError = e instanceof Error ? e.message : String(e);
  }
  const total = totalShares(vault, balances.followerSupply);
  let nav = (margin?.equity ?? 0n) + balances.idleUsdc + balances.idlePhusd;
  if (nav < 0n) nav = 0n;
  const nps = total === 0n ? 1 : Number((nav * PRICE_SCALE) / total) / Number(PRICE_SCALE);
  const navKnown = margin !== null || total === 0n;
  return { ...balances, totalShares: total, margin, asset, nav, navPerShare: nps, navKnown, phoenixError };
}

// ---------- Units ----------

/** price (USD) = ticks * tickSize * 10^baseLotDecimals / 1e6 */
export function ticksToUsd(ticks: bigint | number, m: MarketParams): number {
  return (Number(ticks) * m.tickSize * 10 ** m.baseLotDecimals) / 1e6;
}

export function usdToTicks(usd: number, m: MarketParams): bigint {
  return BigInt(Math.round((usd * 1e6) / (m.tickSize * 10 ** m.baseLotDecimals)));
}

export function unitsToLots(units: number, m: MarketParams): bigint {
  return BigInt(Math.round(units * 10 ** m.baseLotDecimals));
}

export function lotsToUnits(lots: bigint | number, m: MarketParams): number {
  return Number(lots) / 10 ** m.baseLotDecimals;
}

/** Smallest price step for the market, in USD. */
export function tickUsd(m: MarketParams): number {
  return ticksToUsd(1, m);
}

/** Inclusive tick range allowed by `math::within_band` around `mark`. */
export function priceBandTicks(markTicks: bigint, bandBps: number): { lo: bigint; hi: bigint } {
  const d = (markTicks * BigInt(bandBps)) / BigInt(BPS);
  return { lo: markTicks - d, hi: markTicks + d };
}

/** Mirrors math::within_band exactly. */
export function withinBand(priceTicks: bigint, markTicks: bigint, bandBps: number): boolean {
  if (markTicks === 0n) return false;
  const diff = priceTicks > markTicks ? priceTicks - markTicks : markTicks - priceTicks;
  return diff * BigInt(BPS) <= markTicks * BigInt(bandBps);
}
