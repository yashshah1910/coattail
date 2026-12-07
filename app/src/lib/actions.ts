/**
 * Solana Actions (Blinks) helpers. A caller can post their vault link in Telegram or X; wallets that
 * support Actions render it as a card with deposit buttons, and the transaction is built here.
 * Spec: https://solana.com/docs/advanced/actions
 */

export const ACTIONS_CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,PUT,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, Content-Encoding, Accept-Encoding",
  "Access-Control-Expose-Headers": "X-Action-Version, X-Blockchain-Ids",
  "Content-Type": "application/json",
  "X-Action-Version": "2.4",
  // Solana mainnet (a local mainnet fork reports the same genesis).
  "X-Blockchain-Ids": "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d",
};

export function actionsJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: ACTIONS_CORS_HEADERS });
}

export function actionError(message: string, status = 400): Response {
  return actionsJson({ message }, status);
}

/** Preset deposit sizes shown as buttons on the Blink, in USDC. */
export const PRESET_DEPOSITS = [50, 100, 250];

/** Smallest deposit the program accepts (1 USDC, in micro-USDC). */
export const MIN_DEPOSIT_MICRO = 1_000_000n;

/** Parse a USDC amount like "50" or "12.5" into micro-USDC; null if invalid or not positive. */
export function parseUsdcAmount(raw: string | null): bigint | null {
  if (!raw || !/^\d+(\.\d{1,6})?$/.test(raw.trim())) return null;
  const [whole, frac = ""] = raw.trim().split(".");
  const micro = BigInt(whole) * 1_000_000n + BigInt(frac.padEnd(6, "0"));
  return micro > 0n ? micro : null;
}
