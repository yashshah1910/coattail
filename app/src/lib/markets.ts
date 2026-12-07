/**
 * Market parameters read from a Phoenix orderbook header, so a vault on any Phoenix market shows its
 * real symbol and converts prices and sizes correctly. Layout: OrderbookHeader in Phoenix's rise SDK
 * (discriminant u64 @0, base_lots_decimals i8 @9, asset_symbol [u8;16] @40, tick_size u64 @56).
 */
import type { Connection, PublicKey } from "@solana/web3.js";

import { KNOWN_MARKETS, PHOENIX_PROGRAM_ID, registerMarket, type MarketParams } from "@/config";

const ORDERBOOK_DISCRIMINATOR = [65, 1, 40, 241, 166, 14, 86, 188];

export function decodeOrderbookHeader(data: Uint8Array): MarketParams | null {
  if (data.length < 64 || ORDERBOOK_DISCRIMINATOR.some((b, i) => data[i] !== b)) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const baseLotDecimals = view.getInt8(9);
  const symbol = new TextDecoder().decode(data.subarray(40, 56)).replace(/\0+$/, "").trim();
  const tickSize = Number(view.getBigUint64(56, true));
  if (!symbol || tickSize <= 0) return null;
  return { symbol, tickSize, baseLotDecimals, verified: true };
}

/** Read and remember a market's parameters unless they are already known. Never throws. */
export async function loadMarket(connection: Connection, market: PublicKey): Promise<void> {
  if (KNOWN_MARKETS[market.toBase58()]?.verified) return;
  try {
    const info = await connection.getAccountInfo(market, "confirmed");
    if (!info || !info.owner.equals(PHOENIX_PROGRAM_ID)) return;
    const params = decodeOrderbookHeader(info.data);
    if (params) registerMarket(market, params);
  } catch {
    // Leave the market unknown; the UI says so and keeps trading disabled.
  }
}
