import { PublicKey } from "@solana/web3.js";

/** This site's own origin, for server code that has to call back into it. */
/** Telegram bot username (no @). Its deep link t.me/<bot>?start=<vault> opens a vault's card in chat. */
export const TELEGRAM_BOT = process.env.NEXT_PUBLIC_TELEGRAM_BOT || "CoattailVaultsBot";

/** The site's own address, for absolute links (Telegram buttons, share links, link previews). */
export const SITE_URL =
  process.env.NEXT_PUBLIC_SITE_URL ||
  (process.env.VERCEL_ENV === "production"
    ? "https://www.coattail.xyz"
    : process.env.VERCEL_URL
      ? `https://${process.env.VERCEL_URL}`
      : "http://localhost:3000");

/**
 * JSON-RPC endpoint. Set NEXT_PUBLIC_RPC_URL to point at devnet, mainnet or a local fork. In the
 * read-only demo (NEXT_PUBLIC_SNAPSHOT=1) it is this site's /api/rpc, which replays a recording.
 */
/**
 * Mainnet's public RPC refuses requests from browsers, so on mainnet the browser goes through this
 * site's /api/rpc, which forwards to MAINNET_RPC_URL (a server-only setting, so an RPC key never
 * reaches the browser) or the public endpoint. Server code talks to that upstream directly.
 */
export const MAINNET_UPSTREAM = process.env.MAINNET_RPC_URL || "https://api.mainnet-beta.solana.com";

export const RPC_URL =
  process.env.NEXT_PUBLIC_SNAPSHOT === "1"
    ? `${typeof window !== "undefined" ? window.location.origin : SITE_URL}/api/rpc`
    : process.env.NEXT_PUBLIC_NETWORK === "mainnet"
      ? typeof window !== "undefined"
        ? `${window.location.origin}/api/rpc`
        : MAINNET_UPSTREAM
      : process.env.NEXT_PUBLIC_RPC_URL || "http://127.0.0.1:8899";

/** True when the RPC endpoint is on this machine (local validator or fork). */
/**
 * Which network this build serves. The hosted sandbox (NEXT_PUBLIC_SNAPSHOT=1) and mainnet
 * (NEXT_PUBLIC_NETWORK=mainnet) are two deployments of the same code; anything else is a local
 * or test network.
 */
export const NETWORK: "sandbox" | "mainnet" | "local" =
  process.env.NEXT_PUBLIC_SNAPSHOT === "1" ? "sandbox" : process.env.NEXT_PUBLIC_NETWORK === "mainnet" ? "mainnet" : "local";
export const IS_MAINNET = NETWORK === "mainnet";
export const MAINNET_SITE = "https://coattail.xyz";
export const SANDBOX_SITE = "https://sandbox.coattail.xyz";

export const IS_LOCAL_RPC = !IS_MAINNET && /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?/i.test(RPC_URL);

/** Coattail program, from `declare_id!` in programs/coattail/src/lib.rs. */
export const PROGRAM_ID = new PublicKey("7JZsEEpHFbjE6RpmwcWzoucuL6vuhP9h72VfM5WAJ4Cc");

/** Fixed Phoenix addresses. The program checks these with `#[account(address = ...)]`. */
export const PHOENIX_PROGRAM_ID = new PublicKey("EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih");
export const HAWKEYE_PROGRAM_ID = new PublicKey("RiSeVw3ZjNfsaXPRb4mgaqYaEEt41pNNJoDvVh7pgQj");
export const EMBER_PROGRAM_ID = new PublicKey("EMBERpYNE6ehWmXymZZS2skiFmCa9V5dp14e1iduM5qy");
export const PHOENIX_LOG_AUTHORITY = new PublicKey("GdxfTLSsdSY37G6fZoYtdGDSfgFnbT2EmRpuePZxWShS");
export const PHOENIX_GLOBAL_CONFIG = new PublicKey("2zskx2iyCvb6Stg7RBZkt1f6MrF4dpYtMG3yMvKwqtUZ");

/**
 * Phoenix Flight (builder codes) and Coattail's builder, fixed in the program (phoenix.rs). Vault
 * orders routed through Flight pay Coattail this fee on top of Phoenix's; withdrawals never do.
 */
export const FLIGHT_PROGRAM_ID = new PublicKey("F1ightu9cujFYo34k9CabifLrJT8qzfDVM2Q7BqhJn2W");
export const FLIGHT_GLOBAL_STATE = new PublicKey("8nccjm9jfLCCLvwEsuWy9N6Afanv32FkCBSvryuZeQc5");
export const COATTAIL_BUILDER = new PublicKey("J3uSrLcbpHi8CKqyi2vhnNcsCeU4JD6JdBy5RzTsWMqR");
export const COATTAIL_BUILDER_STATE = new PublicKey("AjFyPKRSDtFzgHSwKraq8sovjjXwbFjnyRrWzcW2omSv");
/** The builder's Phoenix trader account, where Flight pays the fee: PDA ["trader", builder, [0, 0]]. */
export const COATTAIL_BUILDER_TRADER = new PublicKey("GLYWLYqTpGk4DJofKYeeRAwNu5zr6fqMimvHdaDs6jqT");
export const COATTAIL_BUILDER_FEE_BPS = 2;
/** The hosted sandbox's stop keeper (the server fires reached stops as this wallet; see lib/server/sandbox.ts). */
export const SANDBOX_KEEPER = new PublicKey("F4iQzQxjL7H2VxKNsXW3gyg7uKjbRYVwN3YdJPZUxCHK");

export const TOKEN_PROGRAM_ID = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
export const ASSOCIATED_TOKEN_PROGRAM_ID = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
export const COMPUTE_BUDGET_PROGRAM_ID = new PublicKey("ComputeBudget111111111111111111111111111111");

/**
 * Phoenix GlobalTraderIndex and ActiveTraderBuffer arena accounts. Every instruction that touches
 * Phoenix passes these as remaining accounts (GTI first, then ATB). Phoenix can add arenas over
 * time; extend these lists when it does.
 */
export const PHOENIX_GTI: PublicKey[] = [new PublicKey("HCrPXLByGqRh2szQi3gj7oRdRVBNi1gccAyn4CQCT3HK")];
export const PHOENIX_ATB: PublicKey[] = [new PublicKey("2U32rSzzrQS3eVmGHsnbw5kcqKF3wQXpHGd3hMq5YJok")];

/** Compute budget for transactions that CPI into Phoenix (matches the integration tests). */
export const PHOENIX_COMPUTE_UNITS = 1_400_000;

/**
 * Order-size and price units for a Phoenix market.
 * - price (USD) = ticks * tickSize * 10^baseLotDecimals / 1e6
 * - size (base units, e.g. SOL) = baseLots / 10^baseLotDecimals
 */
export type MarketParams = {
  symbol: string;
  /** Tick size in quote lots per base lot. */
  tickSize: number;
  baseLotDecimals: number;
  /** True when these numbers are known for this exact orderbook (listed below or read on-chain). */
  verified?: boolean;
};

export const MARKET_PROFILES = {
  /** SOL-PERP on Phoenix mainnet. */
  "SOL-mainnet": { symbol: "SOL", tickSize: 100, baseLotDecimals: 2 },
  /** SOL-PERP on the local test exchange used by the integration tests. */
  "SOL-local": { symbol: "SOL", tickSize: 10, baseLotDecimals: 2 },
} satisfies Record<string, MarketParams>;

/**
 * Known markets by orderbook address. Add entries here as markets are confirmed; a vault whose
 * market is not listed falls back to DEFAULT_MARKET.
 */
export const KNOWN_MARKETS: Record<string, MarketParams> = {
  // SOL-PERP on Phoenix mainnet (also on a local mainnet fork).
  "71Si24E4uc3oCaPbPZTozC1ptSNNqygjjebxSmErSsC2": { ...MARKET_PROFILES["SOL-mainnet"], verified: true },
  // SOL-PERP on the local test exchange used by the integration tests.
  CByKdU5zCv8Z6Wf99nv7AbfXiLk1fCptyhAkq7cTJgAD: { ...MARKET_PROFILES["SOL-local"], verified: true },
};

/** Placeholder for a market whose parameters have not been read yet. Trading stays disabled. */
export const UNKNOWN_MARKET: MarketParams = { symbol: "Unknown", tickSize: 100, baseLotDecimals: 2, verified: false };

export function marketParamsFor(market: PublicKey): MarketParams {
  return KNOWN_MARKETS[market.toBase58()] ?? UNKNOWN_MARKET;
}

/** "SOL-PERP", or "Unknown market" until the orderbook has been read. */
export function marketLabel(market: PublicKey): string {
  const m = marketParamsFor(market);
  return m.verified ? `${m.symbol}-PERP` : "Unknown market";
}

/** Record parameters read from a market's orderbook account. */
export function registerMarket(market: PublicKey, params: MarketParams) {
  KNOWN_MARKETS[market.toBase58()] = { ...params, verified: true };
}

/**
 * Optional defaults for the Create vault form's Phoenix accounts. Leave a field empty to require
 * the caller to fill it in; the form can also copy these from an existing vault on the cluster.
 */
export const CREATE_DEFAULTS = {
  // Phoenix mainnet SOL-PERP and its collateral rails (valid on mainnet and on a mainnet fork).
  usdcMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  market: "71Si24E4uc3oCaPbPZTozC1ptSNNqygjjebxSmErSsC2",
  spline: "EVhkquLbfm5rDRXtZu9FoyDSXX5mYq2EYU6yD8zfKEqM",
  assetId: "0",
  perpAssetMap: "2nHGAaEw3D5dd4hVueaUNoygkQFmoeKqRQWnSPqSMFUC",
  globalVault: "csZXgw2G58hbiWc9ndxaxrQVYVvqdXgQzYLuznEzHJu",
  withdrawQueue: "3c3NTwpg7yW91FxijkHBXwVH1xUifun3Z8TC5eW5Si3K",
  emberState: "6ur7v6AXNpnHeEb6xuk7PyezvZ1i5GrgYyWZkNCpzbRz",
  emberVault: "FKcEb4TdPDTRuMnQDpSEPQBcrm15S73xiUD6Qf8ZLUkq",
  phusdMint: "PhUsd11YkbjSaWjFncfAAmatntsjx3MgDR9B6g1ks3A",
};

/**
 * Show the browser "Demo wallet" (a burner key in localStorage). On by default only for a local
 * RPC; set NEXT_PUBLIC_ENABLE_DEMO_WALLET=1 to show it elsewhere (for example a hosted test cluster).
 */
export const SHOW_DEMO_WALLET =
  IS_LOCAL_RPC || process.env.NEXT_PUBLIC_ENABLE_DEMO_WALLET === "1" || process.env.NEXT_PUBLIC_SNAPSHOT === "1";
