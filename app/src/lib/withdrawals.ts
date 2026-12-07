/**
 * The least a withdrawal may pay before the program refuses it (`min_usdc_out`). A withdrawal sells
 * the withdrawer's slice of any open position first; this bounds how much that sale may cost.
 */

/** The program's entry and exit spread (0.1%), kept by the vault for the other holders. */
export const SPREAD = 0.001;

/** Phoenix charges 0.50 USDC per withdrawal today. */
export const PHOENIX_WITHDRAW_FEE_USD = 0.5;
/** Default allowance for the unwind: half a percent of the slice's value (the program's default). */
export const DEFAULT_UNWIND_TOLERANCE = 0.005;

export type MinPayoutInput = {
  /** Shares being redeemed (6 decimals). */
  shares: bigint;
  totalShares: bigint;
  /** NAV per share in USDC. */
  navPerShare: number;
  /** Absolute value of the vault's open position in micro-USD (0 when flat). */
  positionValueMicro: bigint;
  /** Allowed cost of closing the slice, as a fraction of its value (e.g. 0.0025). */
  tolerance: number;
};

export type MinPayout = {
  /** What the shares are worth before the unwind, in USD. */
  value: number;
  /** Value of the withdrawer's slice of the open position, in USD. */
  slice: number;
  /** The floor sent to the program, in micro-USDC. */
  minMicro: bigint;
};

export function minPayout(i: MinPayoutInput): MinPayout {
  const value = (Number(i.shares) / 1e6) * i.navPerShare;
  const fraction = i.totalShares > 0n ? Number(i.shares) / Number(i.totalShares) : 0;
  const slice = (Number(i.positionValueMicro < 0n ? -i.positionValueMicro : i.positionValueMicro) / 1e6) * fraction;
  // Unwind allowance + Phoenix's fee + 0.1% for the mark moving between now and the transaction.
  // The exit spread applies unless these are the last shares in the vault.
  const spread = i.shares < i.totalShares ? value * SPREAD : 0;
  const floor = value - spread - slice * i.tolerance - PHOENIX_WITHDRAW_FEE_USD - value * 0.001;
  return { value, slice, minMicro: BigInt(Math.max(0, Math.floor(floor * 1e6))) };
}
