use anchor_lang::prelude::*;

pub const VAULT_SEED: &[u8] = b"vault";
pub const SHARE_MINT_SEED: &[u8] = b"shares";
pub const VAULT_USDC_SEED: &[u8] = b"vault_usdc";
pub const VAULT_PHUSD_SEED: &[u8] = b"vault_phusd";

/// Limits on what the caller may do with the vault. Fixed at creation; nobody can change them.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, PartialEq, Eq, InitSpace)]
pub struct Mandate {
    /// Max position notional / vault equity, in bps (30_000 = 3x).
    pub max_leverage_bps: u32,
    /// Max distance of an order's limit price from the pre-trade mark price, in bps (at most 1%).
    pub price_band_bps: u16,
    /// Caller must own at least this share of the vault, in bps (1_000 = 10%).
    pub min_caller_stake_bps: u16,
    /// Caller's cut of gains above the high-water mark, in bps (2_000 = 20%).
    pub profit_share_bps: u16,
    /// Seconds between a caller announcing an exit and being able to withdraw.
    pub caller_notice_secs: i64,
}

impl Mandate {
    pub fn is_valid(&self) -> bool {
        (10_000..=100_000).contains(&self.max_leverage_bps)
            && (1..=100).contains(&self.price_band_bps)
            && (500..=5_000).contains(&self.min_caller_stake_bps)
            && self.profit_share_bps <= 5_000
            && self.caller_notice_secs >= 86_400
    }
}

/// Phoenix and Ember accounts the vault is bound to. Set once at creation.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, PartialEq, Eq, InitSpace)]
pub struct PhoenixConfig {
    /// The one market (orderbook account) this vault may trade.
    pub market: Pubkey,
    /// The market's spline collection.
    pub spline: Pubkey,
    /// Phoenix asset id of the market.
    pub asset_id: u32,
    pub perp_asset_map: Pubkey,
    pub global_vault: Pubkey,
    pub withdraw_queue: Pubkey,
    pub ember_state: Pubkey,
    pub ember_vault: Pubkey,
    /// Phoenix collateral mint (PhUSD).
    pub phusd_mint: Pubkey,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, PartialEq, Eq, InitSpace)]
pub enum VaultStatus {
    /// Caller may open and close positions.
    Active,
    /// Caller announced an exit: only position-reducing trades are allowed.
    WindingDown,
    /// Wound down for good: flat, no trading, no deposits. Followers withdraw whenever they like and
    /// the caller may take out their whole stake.
    Closed,
}

#[account]
#[derive(InitSpace)]
pub struct Vault {
    /// The trader who runs this vault.
    pub caller: Pubkey,
    /// Lets one caller run several vaults.
    pub vault_id: u64,
    /// SPL mint of follower shares. Mint authority is this vault PDA.
    pub share_mint: Pubkey,
    /// Caller's shares. Kept in vault state (not as tokens) so the stake can't be moved elsewhere.
    pub caller_shares: u64,
    /// Collateral mint (USDC).
    pub usdc_mint: Pubkey,
    /// Vault-owned USDC and PhUSD token accounts used to move funds in and out of Phoenix.
    pub vault_usdc: Pubkey,
    pub vault_phusd: Pubkey,
    /// Phoenix trader account whose authority is this vault PDA.
    pub trader_account: Pubkey,
    pub phoenix: PhoenixConfig,
    pub mandate: Mandate,
    pub status: VaultStatus,
    /// NAV per share (scaled by math::PRICE_SCALE) above which profit share is paid.
    pub high_water_mark: u128,
    /// Unix time after which a winding-down caller may withdraw.
    pub caller_unlock_ts: i64,
    pub bump: u8,
    pub share_mint_bump: u8,
    pub vault_usdc_bump: u8,
    pub vault_phusd_bump: u8,
}

impl Vault {
    pub fn total_shares(&self, follower_supply: u64) -> Option<u64> {
        follower_supply.checked_add(self.caller_shares)
    }
}

/// How much the vault has paid, versus the mark read before each order, in the current 24-hour
/// window. Kept in its own account so the vault's layout never changes.
#[account]
#[derive(InitSpace)]
pub struct TradeBudget {
    pub vault: Pubkey,
    /// Unix hour (seconds / 3600) of the newest bucket.
    pub hour: i64,
    /// Cost in quote lots (micro-USD) of fills away from the mark, one bucket per hour for the
    /// current hour and the 24 before it, indexed by `hour % BUDGET_HOURS`. Covering 25 hours means
    /// every fill in the last 24 hours is always counted.
    pub buckets: [u64; crate::math::BUDGET_HOURS],
    pub bump: u8,
}

/// What fills away from the mark have handed to counterparties over the last 30 days, one bucket
/// per day. Kept apart from `TradeBudget` so existing accounts keep their layout.
#[account]
#[derive(InitSpace)]
pub struct MonthlyBudget {
    pub vault: Pubkey,
    /// Unix day (seconds / 86400) of the newest bucket.
    pub day: i64,
    /// Price cost in quote lots, indexed by `day % BUDGET_DAYS`.
    pub buckets: [u64; crate::math::BUDGET_DAYS],
    pub bump: u8,
}

/// The vault's stop-loss, set by the caller. Anyone may fire it once the mark reaches the price,
/// so it protects followers even if the caller is away. Kept apart from the vault so its layout
/// never changes.
#[account]
#[derive(InitSpace)]
pub struct StopLoss {
    pub vault: Pubkey,
    /// Mark price, in Phoenix ticks, at which the stop fires. 0 = no stop.
    pub trigger_price_ticks: u64,
    /// True: protects a long, fires when the mark falls to the price. False: protects a short,
    /// fires when the mark rises to it.
    pub below: bool,
    pub bump: u8,
}
