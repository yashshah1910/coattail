/**
 * Hand-encoded Coattail instructions. Each function mirrors the matching helper in
 * tests/src/lib.rs: Anchor discriminator sha256("global:<name>")[..8] followed by borsh args,
 * and the exact account order of the program's `#[derive(Accounts)]` structs (with the nested
 * `Rails` struct flattened in field order, then the GTI and ATB arenas as remaining accounts).
 */
import { AccountMeta, PublicKey, TransactionInstruction } from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { Buffer } from "buffer";

import {
  COATTAIL_BUILDER,
  COATTAIL_BUILDER_STATE,
  COATTAIL_BUILDER_TRADER,
  COMPUTE_BUDGET_PROGRAM_ID,
  FLIGHT_GLOBAL_STATE,
  FLIGHT_PROGRAM_ID,
  EMBER_PROGRAM_ID,
  HAWKEYE_PROGRAM_ID,
  PHOENIX_ATB,
  PHOENIX_GLOBAL_CONFIG,
  PHOENIX_GTI,
  PHOENIX_LOG_AUTHORITY,
  PHOENIX_PROGRAM_ID,
  PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from "@/config";
import { Writer } from "./bytes";
import type { Mandate, PhoenixConfig } from "./vault";

/** sha256("global:<name>")[..8], checked against sha256 in coattail.test.ts. */
export const IX_DISCRIMINATORS = {
  create_vault: [29, 237, 247, 208, 193, 82, 54, 135],
  caller_deposit: [147, 104, 24, 29, 2, 157, 141, 15],
  deposit: [242, 35, 198, 137, 82, 225, 242, 182],
  withdraw: [183, 18, 70, 156, 148, 109, 161, 34],
  caller_withdraw: [36, 235, 107, 179, 240, 99, 193, 194],
  trade: [178, 144, 26, 216, 241, 187, 206, 130],
  request_exit: [121, 186, 203, 74, 138, 218, 135, 151],
  cancel_exit: [32, 59, 254, 50, 60, 16, 49, 75],
  close_vault: [141, 103, 17, 126, 72, 75, 29, 29],
  set_stop: [231, 201, 169, 101, 182, 97, 251, 98],
  trigger_stop: [248, 232, 192, 71, 8, 21, 146, 174],
} as const;

export type InstructionName = keyof typeof IX_DISCRIMINATORS;

export const SIDE_BID = 0;
export const SIDE_ASK = 1;
export type Side = typeof SIDE_BID | typeof SIDE_ASK;

const VAULT_SEED = Buffer.from("vault");
const SHARE_MINT_SEED = Buffer.from("shares");
const VAULT_USDC_SEED = Buffer.from("vault_usdc");
const VAULT_PHUSD_SEED = Buffer.from("vault_phusd");

function u64le(v: bigint | number): Buffer {
  return new Writer().u64(v).toBuffer();
}

// ---------- PDAs ----------

export function findVaultAddress(caller: PublicKey, vaultId: bigint | number, programId = PROGRAM_ID): PublicKey {
  return PublicKey.findProgramAddressSync([VAULT_SEED, caller.toBuffer(), u64le(vaultId)], programId)[0];
}

export function findShareMint(vault: PublicKey, programId = PROGRAM_ID): PublicKey {
  return PublicKey.findProgramAddressSync([SHARE_MINT_SEED, vault.toBuffer()], programId)[0];
}

export function findVaultUsdc(vault: PublicKey, programId = PROGRAM_ID): PublicKey {
  return PublicKey.findProgramAddressSync([VAULT_USDC_SEED, vault.toBuffer()], programId)[0];
}

export function findVaultPhusd(vault: PublicKey, programId = PROGRAM_ID): PublicKey {
  return PublicKey.findProgramAddressSync([VAULT_PHUSD_SEED, vault.toBuffer()], programId)[0];
}

/** Phoenix trader account for an authority: PDA ["trader", authority, [0, 0]] under Phoenix. */
/** The vault's trade-budget account: the daily cap on fills away from the mark. */
export function findTradeBudget(vault: PublicKey, programId = PROGRAM_ID): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from("trade_budget"), vault.toBuffer()], programId)[0];
}

/** The vault's 30-day account: the cap on what fills away from the mark hand to counterparties. */
export function findMonthlyBudget(vault: PublicKey, programId = PROGRAM_ID): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from("monthly_budget"), vault.toBuffer()], programId)[0];
}

/** Opening trades stop at 0.5% of the vault a day; every trade stops at 1% handed away in 30 days (same as the program). */
export const OPENING_BUDGET_BPS = 50;
export const MONTHLY_BUDGET_BPS = 100;
const BUDGET_HOURS = 25;
const BUDGET_DAYS = 31;

/**
 * Sum of the ring buckets the program still counts at `now` (in the ring's unit: hours or days).
 * Layout: 8 discriminator, 32 vault, i64 newest unit, n x u64 buckets, u8 bump.
 */
function ringUsed(data: Uint8Array | null, now: number, n: number): bigint {
  if (!data || data.length < 48 + n * 8) return 0n;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const last = Number(view.getBigInt64(40, true));
  let used = 0n;
  for (let i = 0; i < n; i++) {
    // Bucket i holds the most recent unit u <= last with u % n == i.
    const u = last - (((last - i) % n) + n) % n;
    if (now - u < n) used += view.getBigUint64(48 + i * 8, true);
  }
  return used;
}

/** Cost (micro-USD) of fills away from the mark in the current hour and the 24 before it. */
export function tradeBudgetUsed(data: Uint8Array | null, nowSec: number): bigint {
  return ringUsed(data, Math.floor(nowSec / 3600), BUDGET_HOURS);
}

/** Price paid away from the mark (micro-USD) in the current day and the 30 before it. */
export function monthlyBudgetUsed(data: Uint8Array | null, nowSec: number): bigint {
  return ringUsed(data, Math.floor(nowSec / 86_400), BUDGET_DAYS);
}

/** The vault's stop-loss account: PDA ["stop", vault]. */
export function findStop(vault: PublicKey, programId = PROGRAM_ID): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from("stop"), vault.toBuffer()], programId)[0];
}

export type StopLoss = { triggerPriceTicks: bigint; below: boolean };

/** Stop account: 8 discriminator, vault (32), trigger price (u64), below (bool), bump. Null if none is set. */
export function parseStop(data: Uint8Array | null): StopLoss | null {
  if (!data || data.length < 49) return null;
  const b = Buffer.from(data);
  const triggerPriceTicks = b.readBigUInt64LE(40);
  return triggerPriceTicks > 0n ? { triggerPriceTicks, below: b[48] === 1 } : null;
}

/** True once the mark has reached the stop on the side it protects. */
export function stopReached(stop: StopLoss | null, positionBaseLots: bigint, markTicks: bigint): boolean {
  if (!stop) return false;
  return stop.below ? positionBaseLots > 0n && markTicks <= stop.triggerPriceTicks : positionBaseLots < 0n && markTicks >= stop.triggerPriceTicks;
}

export function findTraderAccount(authority: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("trader"), authority.toBuffer(), Buffer.from([0, 0])],
    PHOENIX_PROGRAM_ID,
  )[0];
}

export function ataAddress(owner: PublicKey, mint: PublicKey): PublicKey {
  return getAssociatedTokenAddressSync(mint, owner, true);
}

// ---------- Shared instructions ----------

/** ComputeBudget SetComputeUnitLimit (tag 2, u32 units). */
/** The vault's market and its spline, writable: withdrawals close the withdrawer's slice of the position. */
function marketMetas(v: VaultKeys): AccountMeta[] {
  return [w(v.phoenix.market), w(v.phoenix.spline)];
}

export function computeBudgetIx(units: number): TransactionInstruction {
  return new TransactionInstruction({
    programId: COMPUTE_BUDGET_PROGRAM_ID,
    keys: [],
    data: new Writer().u8(2).u32(units).toBuffer(),
  });
}

/** Associated token account CreateIdempotent: safe to include even if the account exists. */
export function createAtaIdempotentIx(payer: PublicKey, owner: PublicKey, mint: PublicKey): TransactionInstruction {
  return createAssociatedTokenAccountIdempotentInstruction(payer, ataAddress(owner, mint), owner, mint);
}

// ---------- Coattail ----------

/** The vault fields an instruction needs. A decoded `Vault` satisfies this. */
export type VaultKeys = {
  address: PublicKey;
  caller: PublicKey;
  shareMint: PublicKey;
  usdcMint: PublicKey;
  vaultUsdc: PublicKey;
  vaultPhusd: PublicKey;
  traderAccount: PublicKey;
  phoenix: PhoenixConfig;
};

export type Arenas = { gti: PublicKey[]; atb: PublicKey[] };
export const DEFAULT_ARENAS: Arenas = { gti: PHOENIX_GTI, atb: PHOENIX_ATB };

const w = (pubkey: PublicKey): AccountMeta => ({ pubkey, isSigner: false, isWritable: true });
const ro = (pubkey: PublicKey): AccountMeta => ({ pubkey, isSigner: false, isWritable: false });
const signer = (pubkey: PublicKey, isWritable = false): AccountMeta => ({ pubkey, isSigner: true, isWritable });

function disc(name: InstructionName): Writer {
  return new Writer().bytes(IX_DISCRIMINATORS[name]);
}

function arenaMetas(a: Arenas): AccountMeta[] {
  return [...a.gti, ...a.atb].map(w);
}

function counts(wr: Writer, a: Arenas): Writer {
  return wr.u8(a.gti.length).u8(a.atb.length);
}

/** `Rails` accounts, flattened in struct field order. */
export function railsMetas(v: VaultKeys): AccountMeta[] {
  return [
    w(v.vaultUsdc),
    w(v.vaultPhusd),
    ro(v.usdcMint),
    w(v.phoenix.phusdMint),
    ro(EMBER_PROGRAM_ID),
    ro(v.phoenix.emberState),
    w(v.phoenix.emberVault),
    ro(PHOENIX_PROGRAM_ID),
    ro(PHOENIX_LOG_AUTHORITY),
    w(PHOENIX_GLOBAL_CONFIG),
    ro(HAWKEYE_PROGRAM_ID),
    w(v.traderAccount),
    w(v.phoenix.perpAssetMap),
    w(v.phoenix.globalVault),
    w(v.phoenix.withdrawQueue),
    ro(TOKEN_PROGRAM_ID),
    // Read by the program: nothing earlier in the transaction may move the mark.
    ro(INSTRUCTIONS_SYSVAR_ID),
  ];
}

const SYSTEM_PROGRAM_ID = new PublicKey("11111111111111111111111111111111");
const INSTRUCTIONS_SYSVAR_ID = new PublicKey("Sysvar1nstructions1111111111111111111111111");

export type CreateVaultArgs = {
  caller: PublicKey;
  vaultId: bigint;
  usdcMint: PublicKey;
  mandate: Mandate;
  config: PhoenixConfig;
};

export function encodeMandate(wr: Writer, m: Mandate): Writer {
  return wr
    .u32(m.maxLeverageBps)
    .u16(m.priceBandBps)
    .u16(m.minCallerStakeBps)
    .u16(m.profitShareBps)
    .i64(m.callerNoticeSecs);
}

export function encodePhoenixConfig(wr: Writer, c: PhoenixConfig): Writer {
  return wr
    .pubkey(c.market)
    .pubkey(c.spline)
    .u32(c.assetId)
    .pubkey(c.perpAssetMap)
    .pubkey(c.globalVault)
    .pubkey(c.withdrawQueue)
    .pubkey(c.emberState)
    .pubkey(c.emberVault)
    .pubkey(c.phusdMint);
}

export function createVaultIx(a: CreateVaultArgs, programId = PROGRAM_ID): TransactionInstruction {
  const vault = findVaultAddress(a.caller, a.vaultId, programId);
  const wr = disc("create_vault").u64(a.vaultId);
  encodeMandate(wr, a.mandate);
  encodePhoenixConfig(wr, a.config);
  return new TransactionInstruction({
    programId,
    keys: [
      signer(a.caller, true),
      w(vault),
      w(findShareMint(vault, programId)),
      ro(a.usdcMint),
      ro(a.config.phusdMint),
      w(findVaultUsdc(vault, programId)),
      w(findVaultPhusd(vault, programId)),
      ro(a.config.market),
      ro(a.config.spline),
      ro(SYSTEM_PROGRAM_ID),
      ro(TOKEN_PROGRAM_ID),
      // Checked against: the vault's Phoenix and Ember accounts must be the exchange's own.
      ro(PHOENIX_GLOBAL_CONFIG),
      ro(a.config.emberVault),
    ],
    data: wr.toBuffer(),
  });
}

export function callerDepositIx(v: VaultKeys, amount: bigint, arenas = DEFAULT_ARENAS, programId = PROGRAM_ID) {
  return new TransactionInstruction({
    programId,
    keys: [
      signer(v.caller),
      w(v.address),
      ro(v.shareMint),
      w(ataAddress(v.caller, v.usdcMint)),
      ...railsMetas(v),
      ...arenaMetas(arenas),
    ],
    data: counts(disc("caller_deposit").u64(amount), arenas).toBuffer(),
  });
}

export function depositIx(
  v: VaultKeys,
  owner: PublicKey,
  amount: bigint,
  arenas = DEFAULT_ARENAS,
  programId = PROGRAM_ID,
) {
  return new TransactionInstruction({
    programId,
    keys: [
      signer(owner),
      w(v.address),
      w(v.shareMint),
      w(ataAddress(owner, v.usdcMint)),
      w(ataAddress(owner, v.shareMint)),
      ...railsMetas(v),
      ...arenaMetas(arenas),
    ],
    data: counts(disc("deposit").u64(amount), arenas).toBuffer(),
  });
}

/**
 * Withdraw `shares`; the program reverts unless the payout is at least `minUsdcOut` (micro-USDC) and
 * closing the withdrawer's slice costs at most `maxUnwindBps` of its value (0 = the program's 0.5%
 * default; it never allows more than the mandate's band).
 */
export function withdrawIx(
  v: VaultKeys,
  owner: PublicKey,
  shares: bigint,
  minUsdcOut: bigint,
  maxUnwindBps = 0,
  arenas = DEFAULT_ARENAS,
  programId = PROGRAM_ID,
) {
  return new TransactionInstruction({
    programId,
    keys: [
      signer(owner),
      w(v.address),
      w(v.shareMint),
      w(ataAddress(owner, v.usdcMint)),
      w(ataAddress(owner, v.shareMint)),
      ...railsMetas(v),
      ...marketMetas(v),
      ...arenaMetas(arenas),
    ],
    data: counts(disc("withdraw").u64(shares).u64(minUsdcOut).u16(maxUnwindBps), arenas).toBuffer(),
  });
}

/** Wind the vault down for good: after an exit's notice period, with the position flat. */
export function closeVaultIx(v: VaultKeys, arenas = DEFAULT_ARENAS, programId = PROGRAM_ID) {
  return new TransactionInstruction({
    programId,
    keys: [
      signer(v.caller),
      w(v.address),
      ro(PHOENIX_PROGRAM_ID),
      ro(PHOENIX_LOG_AUTHORITY),
      ro(PHOENIX_GLOBAL_CONFIG),
      ro(HAWKEYE_PROGRAM_ID),
      ro(v.traderAccount),
      ro(v.phoenix.perpAssetMap),
      ...arenaMetas(arenas),
    ],
    data: counts(disc("close_vault"), arenas).toBuffer(),
  });
}

export function callerWithdrawIx(v: VaultKeys, shares: bigint, minUsdcOut: bigint, maxUnwindBps = 0, arenas = DEFAULT_ARENAS, programId = PROGRAM_ID) {
  return new TransactionInstruction({
    programId,
    keys: [
      signer(v.caller),
      w(v.address),
      ro(v.shareMint),
      w(ataAddress(v.caller, v.usdcMint)),
      ...railsMetas(v),
      ...marketMetas(v),
      ...arenaMetas(arenas),
    ],
    data: counts(disc("caller_withdraw").u64(shares).u64(minUsdcOut).u16(maxUnwindBps), arenas).toBuffer(),
  });
}

export type TradeArgs = {
  /** Normally the vault's caller. Anyone else is rejected on-chain with NotCaller. */
  signer: PublicKey;
  side: Side;
  baseLots: bigint;
  limitPriceTicks: bigint;
  reduceOnly: boolean;
  /** Route through Phoenix Flight so Coattail's builder collects its fee. Falls back to direct when Flight can't take the order. */
  viaFlight?: boolean;
};

/** The five accounts that route a vault order through Flight with Coattail's builder. */
export function flightMetas(): AccountMeta[] {
  return [ro(FLIGHT_PROGRAM_ID), ro(FLIGHT_GLOBAL_STATE), ro(COATTAIL_BUILDER), w(COATTAIL_BUILDER_TRADER), ro(COATTAIL_BUILDER_STATE)];
}

export function tradeIx(v: VaultKeys, t: TradeArgs, arenas = DEFAULT_ARENAS, programId = PROGRAM_ID) {
  const wr = disc("trade").u8(t.side).u64(t.baseLots).u64(t.limitPriceTicks).bool(t.reduceOnly);
  return new TransactionInstruction({
    programId,
    keys: [
      // Writable: the caller pays for the trade-budget account on the vault's first trade.
      signer(t.signer, true),
      ro(v.address),
      ro(PHOENIX_PROGRAM_ID),
      ro(PHOENIX_LOG_AUTHORITY),
      w(PHOENIX_GLOBAL_CONFIG),
      ro(HAWKEYE_PROGRAM_ID),
      w(v.traderAccount),
      w(v.phoenix.perpAssetMap),
      w(v.phoenix.market),
      w(v.phoenix.spline),
      w(findTradeBudget(v.address, programId)),
      ro(SYSTEM_PROGRAM_ID),
      // Read by the program: nothing before the trade in this transaction may move the mark.
      ro(INSTRUCTIONS_SYSVAR_ID),
      w(findMonthlyBudget(v.address, programId)),
      // A trade that leaves the stop nothing to protect clears it.
      w(findStop(v.address, programId)),
      ...arenaMetas(arenas),
      ...(t.viaFlight ? flightMetas() : []),
    ],
    data: counts(wr, arenas).toBuffer(),
  });
}

/** Caller sets the vault's stop (`below` = protects a long), or removes it with a price of 0. */
export function setStopIx(v: VaultKeys, triggerPriceTicks: bigint, below: boolean, arenas = DEFAULT_ARENAS, programId = PROGRAM_ID) {
  return new TransactionInstruction({
    programId,
    keys: [
      signer(v.caller, true),
      ro(v.address),
      w(findStop(v.address, programId)),
      ro(SYSTEM_PROGRAM_ID),
      // Read through Hawkeye: the stop must protect the open position and not be reached yet.
      ro(PHOENIX_PROGRAM_ID),
      ro(PHOENIX_LOG_AUTHORITY),
      w(PHOENIX_GLOBAL_CONFIG),
      ro(HAWKEYE_PROGRAM_ID),
      w(v.traderAccount),
      w(v.phoenix.perpAssetMap),
      ro(INSTRUCTIONS_SYSVAR_ID),
      ...arenaMetas(arenas),
    ],
    data: counts(disc("set_stop").u64(triggerPriceTicks).bool(below), arenas).toBuffer(),
  });
}

/**
 * Anyone fires a reached stop: one reduce-only order closes the vault's position, or at most
 * `maxBaseLots` of it (0 = all), so a large position can close in pieces.
 */
export function triggerStopIx(
  v: VaultKeys,
  keeper: PublicKey,
  opts: { viaFlight?: boolean; maxBaseLots?: bigint } = {},
  arenas = DEFAULT_ARENAS,
  programId = PROGRAM_ID,
) {
  return new TransactionInstruction({
    programId,
    keys: [
      signer(keeper, true),
      ro(v.address),
      w(findStop(v.address, programId)),
      ro(PHOENIX_PROGRAM_ID),
      ro(PHOENIX_LOG_AUTHORITY),
      w(PHOENIX_GLOBAL_CONFIG),
      ro(HAWKEYE_PROGRAM_ID),
      w(v.traderAccount),
      w(v.phoenix.perpAssetMap),
      w(v.phoenix.market),
      w(v.phoenix.spline),
      w(findTradeBudget(v.address, programId)),
      ro(SYSTEM_PROGRAM_ID),
      ro(INSTRUCTIONS_SYSVAR_ID),
      w(findMonthlyBudget(v.address, programId)),
      ...arenaMetas(arenas),
      ...(opts.viaFlight ? flightMetas() : []),
    ],
    data: counts(disc("trigger_stop").u64(opts.maxBaseLots ?? 0n), arenas).toBuffer(),
  });
}

export function requestExitIx(v: VaultKeys, programId = PROGRAM_ID) {
  return new TransactionInstruction({
    programId,
    keys: [signer(v.caller), w(v.address)],
    data: disc("request_exit").toBuffer(),
  });
}

export function cancelExitIx(v: VaultKeys, programId = PROGRAM_ID) {
  return new TransactionInstruction({
    programId,
    keys: [signer(v.caller), w(v.address)],
    data: disc("cancel_exit").toBuffer(),
  });
}

/** Program error names by Anchor custom error code (6000 + variant index), from errors.rs. */
export const PROGRAM_ERRORS: { name: string; message: string }[] = [
  { name: "NotCaller", message: "Only the vault's caller can do this" },
  { name: "InvalidMandate", message: "Mandate parameters are out of range" },
  { name: "MarketNotAllowed", message: "Market is not allowed by this vault's mandate" },
  { name: "OutsidePriceBand", message: "Order price is outside the allowed band around the mark price" },
  { name: "LeverageTooHigh", message: "Trade would exceed the vault's leverage cap" },
  { name: "VaultAtCapacity", message: "Deposit would push the caller below their minimum stake" },
  { name: "CallerStakeTooLow", message: "Caller must keep their minimum stake while followers are in the vault" },
  { name: "NoticePeriodActive", message: "Caller withdrawal is still in its notice period" },
  { name: "NoPendingWithdrawal", message: "No caller withdrawal has been requested" },
  { name: "WindingDown", message: "Vault is winding down: only position-reducing trades are allowed" },
  { name: "ZeroAmount", message: "Amount must be greater than zero" },
  { name: "MathError", message: "Arithmetic overflow or invalid accounting state" },
  { name: "InsufficientFreeCollateral", message: "Not enough free collateral to pay this withdrawal" },
  { name: "PhoenixDataError", message: "Phoenix account data could not be read" },
  { name: "WithdrawalQueued", message: "Phoenix queued or shortened this withdrawal; nothing was changed, try again shortly" },
  { name: "BelowMinimumDeposit", message: "Deposits must be at least 1 USDC" },
  { name: "UnwindIncomplete", message: "Phoenix couldn't close your whole share of the position inside the price band; nothing was changed" },
  { name: "SlippageExceeded", message: "The payout would be below the minimum you set; nothing was changed" },
  { name: "TradeBudgetExceeded", message: "This trade would push what fills away from the mark cost the vault in the last 24 hours past its limit" },
  { name: "UnwindTooCostly", message: "Closing your share of the open position would cost more than the limit you allowed" },
  { name: "TradeNotAlone", message: "A trade may only follow compute-budget instructions in its transaction" },
  { name: "VaultClosed", message: "This vault is closed: no more trades or deposits" },
  { name: "PositionOpen", message: "Close the vault's position first; it can only be closed while flat" },
  { name: "MonthlyBudgetExceeded", message: "This trade would push what fills away from the mark handed to counterparties in the last 30 days past 1% of the vault" },
  { name: "NotAlone", message: "Deposits and withdrawals may only follow compute-budget and token-account setup instructions in their transaction" },
  { name: "InvalidFlightRoute", message: "A Flight route must use Coattail's builder and Flight's own accounts" },
  { name: "InvalidStop", message: "A stop must protect the open position: set it below the mark for a long, above it for a short" },
  { name: "StopNotTriggered", message: "The stop hasn't been reached, or there is no position on the side it protects" },
  { name: "StopAlreadyReached", message: "The mark has already passed that stop price" },
  { name: "StopCanOnlyTighten", message: "A stop on an open position can only move closer to the mark; it is removed when the position closes" },
];

/** Turn a custom program error code (e.g. 0x1773) into a readable message, if it is one of ours. */
/** The Coattail error name for a program error code, e.g. 6019 -> "UnwindTooCostly". */
export function programErrorName(code: number | null): string | null {
  return code === null ? null : (PROGRAM_ERRORS[code - 6000]?.name ?? null);
}

export function describeProgramError(code: number): string | null {
  const e = PROGRAM_ERRORS[code - 6000];
  return e ? `${e.message} (${e.name})` : null;
}
