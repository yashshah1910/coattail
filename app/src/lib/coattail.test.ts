import { createHash } from "node:crypto";
import { Keypair, PublicKey } from "@solana/web3.js";
import { describe, expect, it } from "vitest";

import { COATTAIL_BUILDER, PROGRAM_ID } from "@/config";
import base58Encode from "./base58";
import { Writer } from "./bytes";
import {
  IX_DISCRIMINATORS,
  createVaultIx,
  depositIx,
  encodeMandate,
  encodePhoenixConfig,
  findShareMint,
  findTraderAccount,
  findTradeBudget,
  findVaultAddress,
  findVaultPhusd,
  findVaultUsdc,
  requestExitIx,
  tradeIx,
  withdrawIx,
  type InstructionName,
  tradeBudgetUsed,
  monthlyBudgetUsed,
  findMonthlyBudget,
  findStop,
  parseStop,
  setStopIx,
  stopReached,
  triggerStopIx,
} from "./coattail";
import { EVENT_DISCRIMINATORS, decodeEvent, navHistory, parseEventsFromLogs, type EventName } from "./events";
import { HAWKEYE_DISCRIMINATORS, priceBandTicks, usdToTicks, withinBand } from "./phoenix";
import { VAULT_ACCOUNT_SIZE, VAULT_DISCRIMINATOR, decodeVault, type Mandate, type PhoenixConfig } from "./vault";

const sha = (s: string) => [...createHash("sha256").update(s).digest().subarray(0, 8)];
const key = () => Keypair.generate().publicKey;

const MANDATE: Mandate = {
  maxLeverageBps: 30_000,
  priceBandBps: 100,
  minCallerStakeBps: 1_000,
  profitShareBps: 2_000,
  callerNoticeSecs: 3_600n,
};

function config(): PhoenixConfig {
  return {
    market: key(),
    spline: key(),
    assetId: 7,
    perpAssetMap: key(),
    globalVault: key(),
    withdrawQueue: key(),
    emberState: key(),
    emberVault: key(),
    phusdMint: key(),
  };
}

function vaultBytes(caller: PublicKey, cfg: PhoenixConfig, status: 0 | 1): Uint8Array {
  const vault = findVaultAddress(caller, 1n);
  const wr = new Writer()
    .bytes(VAULT_DISCRIMINATOR)
    .pubkey(caller)
    .u64(1n)
    .pubkey(findShareMint(vault))
    .u64(1_000_000_000n)
    .pubkey(key())
    .pubkey(findVaultUsdc(vault))
    .pubkey(findVaultPhusd(vault))
    .pubkey(findTraderAccount(vault));
  encodePhoenixConfig(wr, cfg);
  encodeMandate(wr, MANDATE);
  wr.u8(status).u64(1_000_000_000_000n).u64(0n).i64(1_700_000_000n).u8(255).u8(254).u8(253).u8(252);
  return wr.toBuffer();
}

describe("discriminators", () => {
  it("instruction discriminators are sha256('global:<name>')[..8]", () => {
    for (const name of Object.keys(IX_DISCRIMINATORS) as InstructionName[]) {
      expect(IX_DISCRIMINATORS[name], name).toEqual(sha(`global:${name}`));
    }
  });

  it("event discriminators are sha256('event:<Name>')[..8]", () => {
    for (const name of Object.keys(EVENT_DISCRIMINATORS) as EventName[]) {
      expect(EVENT_DISCRIMINATORS[name], name).toEqual(sha(`event:${name}`));
    }
  });

  it("Vault account discriminator is sha256('account:Vault')[..8]", () => {
    expect([...VAULT_DISCRIMINATOR]).toEqual(sha("account:Vault"));
  });

  it("Hawkeye view discriminators match the program's constants", () => {
    expect(HAWKEYE_DISCRIMINATORS.view_margin).toEqual(sha("global:view_margin"));
    expect(HAWKEYE_DISCRIMINATORS.view_margin_for_asset).toEqual(sha("global:view_margin_for_asset"));
  });
});

describe("instruction encoding", () => {
  it("create_vault: vault_id, Mandate and PhoenixConfig in borsh order", () => {
    const caller = key();
    const cfg = config();
    const ix = createVaultIx({ caller, vaultId: 1n, usdcMint: key(), mandate: MANDATE, config: cfg });
    // 8 disc + 8 vault_id + (4+2+2+2+8) mandate + (32*2 + 4 + 32*6) config
    expect(ix.data.length).toBe(8 + 8 + 18 + 260);
    expect(ix.data.readUInt32LE(16)).toBe(30_000);
    expect(ix.data.readBigInt64LE(26)).toBe(3_600n);
    expect(new PublicKey(ix.data.subarray(34, 66)).equals(cfg.market)).toBe(true);
    expect(ix.data.readUInt32LE(98)).toBe(7);
    expect(ix.keys).toHaveLength(13);
    // Phoenix's global config and Ember's vault, which the program checks the config against.
    expect(ix.keys[11].pubkey.toBase58()).toBe("2zskx2iyCvb6Stg7RBZkt1f6MrF4dpYtMG3yMvKwqtUZ");
    expect(ix.keys[12].pubkey.equals(cfg.emberVault)).toBe(true);
    expect(ix.keys[0]).toMatchObject({ pubkey: caller, isSigner: true, isWritable: true });
    // The program checks the market and its spline at creation (after the vault token accounts).
    expect(ix.keys[7]).toMatchObject({ pubkey: cfg.market, isSigner: false, isWritable: false });
    expect(ix.keys[8]).toMatchObject({ pubkey: cfg.spline, isSigner: false, isWritable: false });
    expect(ix.keys[1].pubkey.equals(findVaultAddress(caller, 1n))).toBe(true);
    expect(ix.programId.equals(PROGRAM_ID)).toBe(true);
  });

  it("vault PDA uses the u64 little-endian vault id", () => {
    const caller = key();
    const [expected] = PublicKey.findProgramAddressSync(
      [Buffer.from("vault"), caller.toBuffer(), Buffer.from([2, 0, 0, 0, 0, 0, 0, 0])],
      PROGRAM_ID,
    );
    expect(findVaultAddress(caller, 2n).equals(expected)).toBe(true);
  });

  it("deposit/withdraw: 5 named + 17 rails + arenas, counts appended", () => {
    const v = decodeVault(findVaultAddress(key(), 1n), vaultBytes(key(), config(), 0));
    const owner = key();
    const arenas = { gti: [key(), key()], atb: [key()] };
    for (const [ix, extra] of [
      [depositIx(v, owner, 5n, arenas), 0],
      // Withdrawals also pass the market and spline (writable) to close the withdrawer's slice.
      [withdrawIx(v, owner, 5n, 7n, 25, arenas), 2],
    ] as const) {
      expect(ix.keys).toHaveLength(5 + 17 + extra + 3);
      // The rails end with the instructions sysvar: nothing earlier in the transaction may move the mark.
      expect(ix.keys[5 + 16].pubkey.toBase58()).toBe("Sysvar1nstructions1111111111111111111111111");
      // Withdrawals carry a minimum payout and an unwind cost limit after the share count.
      const argBytes = extra ? 18 : 8;
      expect(ix.data.length).toBe(8 + argBytes + 2);
      expect([...ix.data.subarray(8 + argBytes)]).toEqual([2, 1]);
      if (extra) expect(ix.data.readBigUInt64LE(16)).toBe(7n);
      if (extra) expect(ix.data.readUInt16LE(24)).toBe(25);
      expect(ix.keys[0]).toMatchObject({ pubkey: owner, isSigner: true, isWritable: false });
      if (extra) {
        expect(ix.keys[22]).toMatchObject({ pubkey: v.phoenix.market, isWritable: true });
        expect(ix.keys[23]).toMatchObject({ pubkey: v.phoenix.spline, isWritable: true });
      }
    }
  });

  it("trade: side, base_lots, limit ticks, reduce_only, counts", () => {
    const v = decodeVault(findVaultAddress(key(), 1n), vaultBytes(key(), config(), 0));
    const ix = tradeIx(v, { signer: v.caller, side: 1, baseLots: 1000n, limitPriceTicks: 15100n, reduceOnly: true });
    expect([...ix.data.subarray(0, 8)]).toEqual(sha("global:trade"));
    expect(ix.data[8]).toBe(1);
    expect(ix.data.readBigUInt64LE(9)).toBe(1000n);
    expect(ix.data.readBigUInt64LE(17)).toBe(15100n);
    expect(ix.data[25]).toBe(1);
    // 10 named accounts + the trade budget, system program, instructions sysvar, 30-day budget, stop + 2 arena accounts.
    expect(ix.keys).toHaveLength(15 + 2);
    // The instructions sysvar, which the program reads to make sure the trade runs alone.
    expect(ix.keys[12].pubkey.toBase58()).toBe("Sysvar1nstructions1111111111111111111111111");
    expect(ix.keys[0]).toMatchObject({ isSigner: true, isWritable: true });
    expect(ix.keys[1].isWritable).toBe(false);
    expect(ix.keys[8].pubkey.equals(v.phoenix.market)).toBe(true);
    expect(ix.keys[10].pubkey.equals(findTradeBudget(v.address))).toBe(true);
    expect(ix.keys[13]).toMatchObject({ pubkey: findMonthlyBudget(v.address), isWritable: true });
    // The stop, which a trade that leaves it nothing to protect clears.
    expect(ix.keys[14]).toMatchObject({ pubkey: findStop(v.address), isWritable: true });
  });

  it("trade through Flight: the five Flight accounts follow the arenas, Coattail's builder fixed", () => {
    const v = decodeVault(findVaultAddress(key(), 1n), vaultBytes(key(), config(), 0));
    const ix = tradeIx(v, { signer: v.caller, side: 0, baseLots: 10n, limitPriceTicks: 15100n, reduceOnly: false, viaFlight: true });
    expect(ix.keys).toHaveLength(15 + 2 + 5);
    expect(ix.keys[17].pubkey.toBase58()).toBe("F1ightu9cujFYo34k9CabifLrJT8qzfDVM2Q7BqhJn2W");
    expect(ix.keys[19].pubkey.equals(COATTAIL_BUILDER)).toBe(true);
    // Flight pays the fee into the builder's Phoenix trader account: PDA ["trader", builder, [0, 0]].
    expect(ix.keys[20]).toMatchObject({ pubkey: findTraderAccount(COATTAIL_BUILDER), isWritable: true });
    const p = PublicKey.findProgramAddressSync(
      [new PublicKey("EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih").toBuffer(), COATTAIL_BUILDER.toBuffer(), Buffer.from("builder_state")],
      new PublicKey("F1ightu9cujFYo34k9CabifLrJT8qzfDVM2Q7BqhJn2W"),
    )[0];
    expect(ix.keys[21].pubkey.equals(p)).toBe(true);
  });

  it("set_stop and trigger_stop: stop PDA, price and side; anyone signs the trigger", () => {
    const v = decodeVault(findVaultAddress(key(), 1n), vaultBytes(key(), config(), 0));
    const set = setStopIx(v, 6_000n, true);
    expect([...set.data.subarray(0, 8)]).toEqual(sha("global:set_stop"));
    expect(set.data.readBigUInt64LE(8)).toBe(6_000n);
    expect(set.data[16]).toBe(1);
    expect(set.keys[2]).toMatchObject({ pubkey: findStop(v.address), isWritable: true });
    // The program reads the position and mark through Hawkeye, so it gets the vault's Phoenix accounts.
    expect(set.keys[8].pubkey.equals(v.traderAccount)).toBe(true);
    expect(set.keys[10].pubkey.toBase58()).toBe("Sysvar1nstructions1111111111111111111111111");
    expect(set.keys).toHaveLength(11 + 2);
    const keeper = key();
    const fire = triggerStopIx(v, keeper);
    expect([...fire.data.subarray(0, 8)]).toEqual(sha("global:trigger_stop"));
    expect(fire.keys[0]).toMatchObject({ pubkey: keeper, isSigner: true });
    expect(fire.keys[2].pubkey.equals(findStop(v.address))).toBe(true);
    expect(fire.keys).toHaveLength(15 + 2);
    // Size limit (0 = the whole position), then the arena counts.
    expect(fire.data.readBigUInt64LE(8)).toBe(0n);
    expect(triggerStopIx(v, keeper, { maxBaseLots: 400n }).data.readBigUInt64LE(8)).toBe(400n);
  });

  it("stop decoding and when it is reached", () => {
    const d = new Uint8Array(50);
    new DataView(d.buffer).setBigUint64(40, 6_000n, true);
    d[48] = 1;
    const s = parseStop(d);
    expect(s).toEqual({ triggerPriceTicks: 6_000n, below: true });
    expect(stopReached(s, 100n, 6_001n)).toBe(false);
    expect(stopReached(s, 100n, 6_000n)).toBe(true);
    // A stop under the price protects a long; it never fires on a short.
    expect(stopReached(s, -100n, 5_000n)).toBe(false);
    expect(parseStop(new Uint8Array(50))).toBeNull();
  });

  it("request_exit: discriminator only", () => {
    const v = decodeVault(findVaultAddress(key(), 1n), vaultBytes(key(), config(), 0));
    expect(requestExitIx(v).data.length).toBe(8);
  });
});

describe("vault decoding", () => {
  it("round-trips the on-chain layout", () => {
    const caller = key();
    const cfg = config();
    const bytes = vaultBytes(caller, cfg, 1);
    expect(bytes.length).toBe(VAULT_ACCOUNT_SIZE);
    const v = decodeVault(findVaultAddress(caller, 1n), bytes);
    expect(v.caller.equals(caller)).toBe(true);
    expect(v.callerShares).toBe(1_000_000_000n);
    expect(v.phoenix.assetId).toBe(7);
    expect(v.phoenix.phusdMint.equals(cfg.phusdMint)).toBe(true);
    expect(v.mandate).toEqual(MANDATE);
    expect(v.status).toBe("WindingDown");
    expect(v.highWaterMark).toBe(1_000_000_000_000n);
    expect(v.callerUnlockTs).toBe(1_700_000_000n);
    expect(v.vaultPhusdBump).toBe(252);
    // tests/src/lib.rs reads caller_shares at byte 80.
    expect(Buffer.from(bytes).readBigUInt64LE(80)).toBe(1_000_000_000n);
  });
});

describe("events", () => {
  it("decodes Deposited from Coattail's own Program data lines only", () => {
    const vault = key();
    const payload = new Writer()
      .bytes(EVENT_DISCRIMINATORS.Deposited)
      .pubkey(vault)
      .pubkey(key())
      .bool(false)
      .u64(4_000_000_000n)
      .u64(4_000_000_000n)
      .u64(1_000_000_000n)
      .u64(5_000_000_000n)
      .toBuffer()
      .toString("base64");
    const id = PROGRAM_ID.toBase58();
    const other = key().toBase58();
    const logs = [
      `Program ${id} invoke [1]`,
      `Program ${other} invoke [2]`,
      `Program data: ${payload}`,
      `Program ${other} success`,
      `Program data: ${payload}`,
      `Program ${id} success`,
    ];
    const events = parseEventsFromLogs(logs);
    expect(events).toHaveLength(1);
    const e = events[0];
    expect(e.name).toBe("Deposited");
    if (e.name !== "Deposited") return;
    expect(e.vault.equals(vault)).toBe(true);
    expect(e.totalSharesAfter).toBe(5_000_000_000n);

    const hist = navHistory([{ event: e, signature: "s", slot: 1, blockTime: 1 }]);
    expect(hist[0].navPerShare).toBeCloseTo(1, 9);
  });

  it("ignores unknown data", () => {
    expect(decodeEvent(new Uint8Array(16))).toBeNull();
  });
});

describe("price band (mirrors math::within_band tests)", () => {
  it("matches the Rust cases", () => {
    expect(withinBand(100_500n, 100_000n, 50)).toBe(true);
    expect(withinBand(100_501n, 100_000n, 50)).toBe(false);
    expect(withinBand(99_500n, 100_000n, 50)).toBe(true);
    expect(withinBand(100_000n, 0n, 50)).toBe(false);
    expect(priceBandTicks(100_000n, 50)).toEqual({ lo: 99_500n, hi: 100_500n });
  });

  it("converts USD to ticks like tests/src/lib.rs usd_to_ticks", () => {
    expect(usdToTicks(151, { symbol: "SOL", tickSize: 10, baseLotDecimals: 2 })).toBe(151_000n);
    expect(usdToTicks(151, { symbol: "SOL", tickSize: 100, baseLotDecimals: 2 })).toBe(15_100n);
  });
});

describe("base58", () => {
  it("matches PublicKey encoding", () => {
    const k = key();
    expect(base58Encode(k.toBytes())).toBe(k.toBase58());
    expect(base58Encode(new Uint8Array([0, 0, 1]))).toBe("112");
  });
});

describe("navPerShareAfterFee", () => {
  it("matches the program: 100 shares, NAV 1.0 -> 1.5, 20% fee leaves 1.40 per share", async () => {
    const { navPerShareAfterFee, decodeVault } = await import("./vault");
    const v = decodeVault(findVaultAddress(key(), 1n), vaultBytes(key(), config(), 0));
    const nps = navPerShareAfterFee({ ...v, mandate: { ...v.mandate, profitShareBps: 2_000 } }, 150_000_000n, 100_000_000n);
    expect(nps).toBeCloseTo(1.4, 6);
  });
  it("charges nothing at or below the high-water mark", async () => {
    const { navPerShareAfterFee, decodeVault } = await import("./vault");
    const v = decodeVault(findVaultAddress(key(), 1n), vaultBytes(key(), config(), 0));
    expect(navPerShareAfterFee(v, 90_000_000n, 100_000_000n)).toBeCloseTo(0.9, 9);
  });
});

describe("decodeOrderbookHeader", () => {
  it("reads symbol, tick size and lot decimals from a Phoenix orderbook header", async () => {
    const { decodeOrderbookHeader } = await import("./markets");
    const d = new Uint8Array(128);
    d.set([65, 1, 40, 241, 166, 14, 86, 188], 0);
    d[9] = 3; // base lot decimals
    d.set(new TextEncoder().encode("ETH"), 40);
    new DataView(d.buffer).setBigUint64(56, 100n, true);
    expect(decodeOrderbookHeader(d)).toEqual({ symbol: "ETH", tickSize: 100, baseLotDecimals: 3, verified: true });
  });
  it("rejects accounts that are not orderbooks", async () => {
    const { decodeOrderbookHeader } = await import("./markets");
    expect(decodeOrderbookHeader(new Uint8Array(128))).toBeNull();
  });
});

describe("tradeBudgetUsed", () => {
  function account(hour: number, buckets: Record<number, bigint>): Uint8Array {
    const d = new Uint8Array(8 + 32 + 8 + 25 * 8 + 1);
    const v = new DataView(d.buffer);
    v.setBigInt64(40, BigInt(hour), true);
    for (const [h, amt] of Object.entries(buckets)) v.setBigUint64(48 + (Number(h) % 25) * 8, amt, true);
    return d;
  }
  it("counts the current hour and the 24 before it", () => {
    const d = account(1_024, { 1_000: 7n, 1_024: 3n });
    expect(tradeBudgetUsed(d, 1_024 * 3600 + 10)).toBe(10n);
    expect(tradeBudgetUsed(d, 1_025 * 3600)).toBe(3n);
    expect(tradeBudgetUsed(d, 1_049 * 3600)).toBe(0n);
  });
  it("treats a missing account as nothing used", () => {
    expect(tradeBudgetUsed(null, 1)).toBe(0n);
  });
});

describe("monthlyBudgetUsed", () => {
  it("counts the current day and the 30 before it", () => {
    const d = new Uint8Array(8 + 32 + 8 + 31 * 8 + 1);
    const v = new DataView(d.buffer);
    v.setBigInt64(40, 500n, true);
    v.setBigUint64(48 + (470 % 31) * 8, 4n, true);
    v.setBigUint64(48 + (500 % 31) * 8, 6n, true);
    expect(monthlyBudgetUsed(d, 500 * 86_400 + 5)).toBe(10n);
    expect(monthlyBudgetUsed(d, 501 * 86_400)).toBe(6n);
    expect(monthlyBudgetUsed(d, 531 * 86_400)).toBe(0n);
  });
});
