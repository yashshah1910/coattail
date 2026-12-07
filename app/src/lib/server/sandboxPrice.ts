/**
 * Moving SOL's price in the hosted sandbox, the way it moves on Phoenix: every SOL oracle reports
 * the new price (UpdateOraclePricesWithOrdering), and every market maker's spline is re-centred on
 * it (UpdateSplinePrice). The sandbox doesn't check signatures, so these run as the real oracles and
 * makers would send them; Phoenix's own code then recomputes the mark, and the vaults' value, margin
 * and withdrawals follow from that.
 */
import { address } from "@solana/kit";
import { PublicKey, TransactionInstruction } from "@solana/web3.js";
import type { LiteSVM } from "litesvm";

const PHOENIX = new PublicKey("EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih");
const LOG_AUTHORITY = new PublicKey("GdxfTLSsdSY37G6fZoYtdGDSfgFnbT2EmRpuePZxWShS");
const GLOBAL_CONFIG = new PublicKey("2zskx2iyCvb6Stg7RBZkt1f6MrF4dpYtMG3yMvKwqtUZ");

/** The five oracles that report SOL on Phoenix mainnet (from the perp asset map). */
export const SANDBOX_ORACLES = [
  "FfVWtidfYnnSmn8busTvySZEbS9zNUqKjotBnsor7jC7",
  "HBZtx2DHMe99Mb8uvXVebQvziZny9AMBbK9iMAkZJ5dv",
  "DkcfmHmwPem2VvnBVVrAmqzfeuPZJKfB76VuAdbqAAcD",
  "CHA5V5cmWKfa99EFJpwtqrih56CSj3yVXNksg2mmrQQ3",
  "ADe8ZhhfhWMsS3jmhvi7UiC8RH3f5KnK9DMk5oH8vU74",
].map((k) => new PublicKey(k));

const UPDATE_ORACLE_PRICES = Buffer.from("a4000efa3ac61918", "hex");
const UPDATE_SPLINE_PRICE = Buffer.from("2d9bc83425d6bb8c", "hex");
/** Global config: the oracle authority is the 4th key of the authority set at offset 40. */
const ORACLE_AUTHORITY_OFFSET = 40 + 32 * 3;
/** Spline collection: 112-byte header (num_splines at 72), then 1336-byte splines. */
const SPLINE_HEADER = 112;
const SPLINE_LEN = 1336;
/** Trader account header: discriminant (8), sequence number (16), key (32), authority (32). */
const TRADER_AUTHORITY_OFFSET = 56;

const ro = (k: PublicKey, isSigner = false) => ({ pubkey: k, isSigner, isWritable: false });
const w = (k: PublicKey) => ({ pubkey: k, isSigner: false, isWritable: true });

function data(svm: LiteSVM, key: PublicKey): Buffer | null {
  const a = svm.getAccount(address(key.toBase58()));
  return a.exists ? Buffer.from(a.data) : null;
}

export function oraclePermission(svm: LiteSVM, oracle: PublicKey): PublicKey {
  const gc = data(svm, GLOBAL_CONFIG);
  if (!gc) throw new Error("Phoenix global config missing from the sandbox");
  const authority = new PublicKey(gc.subarray(ORACLE_AUTHORITY_OFFSET, ORACLE_AUTHORITY_OFFSET + 32));
  return PublicKey.findProgramAddressSync([Buffer.from("permission"), authority.toBuffer(), oracle.toBuffer()], PHOENIX)[0];
}

/** Active splines in a market's spline collection, with each maker's trader account and mid price. */
export function splineMakers(svm: LiteSVM, spline: PublicKey): { trader: PublicKey; mid: bigint }[] {
  const sc = data(svm, spline);
  if (!sc) return [];
  const out: { trader: PublicKey; mid: bigint }[] = [];
  const n = sc.readUInt32LE(72);
  for (let i = 0; i < n; i++) {
    const base = SPLINE_HEADER + SPLINE_LEN * i;
    if (base + SPLINE_LEN > sc.length) break;
    const mid = sc.readBigUInt64LE(base + 40);
    if (sc[base + 32] && mid > 0n) out.push({ trader: new PublicKey(sc.subarray(base, base + 32)), mid });
  }
  return out;
}

/**
 * Instructions that move the market from `fromTicks` to `toTicks` (mark price ticks; one tick is
 * one cent on SOL-PERP). `nowMs` must be later than the oracles' last report.
 */
export function priceMoveInstructions(
  svm: LiteSVM,
  market: { perpAssetMap: PublicKey; spline: PublicKey; symbol: string; usdPerTick: number },
  fromTicks: bigint,
  toTicks: bigint,
  nowMs: bigint,
): TransactionInstruction[][] {
  const usdThousandths = BigInt(Math.round(Number(toTicks) * market.usdPerTick * 1000));
  const oracleIxs = SANDBOX_ORACLES.map((oracle) => {
    const d = Buffer.alloc(8 + 8 + 4 + 16 + 10 + 9 + 1);
    let o = UPDATE_ORACLE_PRICES.copy(d, 0);
    d.writeBigUInt64LE(nowMs, o);
    o += 8;
    d.writeUInt32LE(1, o);
    o += 4;
    Buffer.from(market.symbol).copy(d, o);
    o += 16;
    // Option<Price> perp price, then spot price; Price is { value: u64, expo: u8 } in thousandths.
    d[o++] = 1;
    d.writeBigUInt64LE(usdThousandths, o);
    o += 8;
    d[o++] = 3;
    d.writeBigUInt64LE(usdThousandths, o);
    o += 8;
    d[o++] = 3;
    d[o++] = 0;
    return new TransactionInstruction({
      programId: PHOENIX,
      keys: [ro(PHOENIX), ro(LOG_AUTHORITY), ro(GLOBAL_CONFIG), ro(oracle, true), w(oraclePermission(svm, oracle)), w(market.perpAssetMap)],
      data: d,
    });
  });
  const splineIxs = splineShiftInstructions(svm, market.spline, (mid) => mid + (toTicks - fromTicks));
  // Several transactions: nine instructions don't fit in one.
  return [oracleIxs.slice(0, 3), oracleIxs.slice(3), splineIxs].filter((g) => g.length > 0);
}

/** Re-centre every active maker spline on a new mid price (absolute ticks), as each maker would. */
export function splineShiftInstructions(svm: LiteSVM, spline: PublicKey, nextMid: (mid: bigint) => bigint): TransactionInstruction[] {
  return splineMakers(svm, spline).flatMap(({ trader, mid }) => {
    const ta = data(svm, trader);
    if (!ta) return [];
    const authority = new PublicKey(ta.subarray(TRADER_AUTHORITY_OFFSET, TRADER_AUTHORITY_OFFSET + 32));
    const next = nextMid(mid);
    if (next <= 0n) return [];
    const d = Buffer.alloc(18);
    UPDATE_SPLINE_PRICE.copy(d, 0);
    d.writeBigUInt64LE(next, 8);
    d[16] = 0; // user_update_slot: None
    d[17] = 1; // refresh_regions
    return [new TransactionInstruction({ programId: PHOENIX, keys: [ro(PHOENIX), ro(LOG_AUTHORITY), ro(authority, true), ro(trader), w(spline)], data: d })];
  });
}
