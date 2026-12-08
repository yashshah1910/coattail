//! Coattail: program-enforced trading vaults on Phoenix perps.
//!
//! A caller runs a vault; followers deposit USDC and own shares. The vault PDA is the authority of
//! one Phoenix trader account, so every trade is a single trade for everyone. The program enforces
//! the caller's stake, exit notice, trading mandate and high-water-mark profit share. There is no
//! admin instruction: nobody can move funds except depositors withdrawing their own share.

use anchor_lang::prelude::*;

pub mod errors;
pub mod instructions;
pub mod math;
pub mod phoenix;
pub mod state;

use instructions::*;
use state::{Mandate, PhoenixConfig};

declare_id!("7JZsEEpHFbjE6RpmwcWzoucuL6vuhP9h72VfM5WAJ4Cc");

#[program]
pub mod coattail {
    use super::*;

    /// Create a vault and its Phoenix trader account. The caller seeds it with `caller_deposit`.
    pub fn create_vault(
        ctx: Context<CreateVault>,
        vault_id: u64,
        mandate: Mandate,
        config: PhoenixConfig,
    ) -> Result<()> {
        instructions::create_vault::create_vault_handler(ctx, vault_id, mandate, config)
    }

    /// Caller adds their own USDC to the vault (their stake).
    pub fn caller_deposit<'info>(
        ctx: Context<'info, CallerDeposit<'info>>,
        amount: u64,
        gti_count: u8,
        atb_count: u8,
    ) -> Result<()> {
        instructions::deposit::caller_deposit_handler(ctx, amount, gti_count, atb_count)
    }

    /// A follower deposits USDC and receives vault shares at the current NAV.
    pub fn deposit<'info>(
        ctx: Context<'info, Deposit<'info>>,
        amount: u64,
        gti_count: u8,
        atb_count: u8,
    ) -> Result<()> {
        instructions::deposit::deposit_handler(ctx, amount, gti_count, atb_count)
    }

    /// A follower burns shares and receives their pro-rata USDC, at least `min_usdc_out` or nothing
    /// happens. Closing their slice of an open position may cost at most `max_unwind_bps` of its
    /// value (0 = the 0.5% default; up to the mandate's price band). Allowed at any time.
    pub fn withdraw<'info>(
        ctx: Context<'info, Withdraw<'info>>,
        shares: u64,
        min_usdc_out: u64,
        max_unwind_bps: u16,
        gti_count: u8,
        atb_count: u8,
    ) -> Result<()> {
        instructions::withdraw::withdraw_handler(ctx, shares, min_usdc_out, max_unwind_bps, gti_count, atb_count)
    }

    /// Caller withdraws after their notice period, keeping their minimum stake while followers remain.
    pub fn caller_withdraw<'info>(
        ctx: Context<'info, CallerWithdraw<'info>>,
        shares: u64,
        min_usdc_out: u64,
        max_unwind_bps: u16,
        gti_count: u8,
        atb_count: u8,
    ) -> Result<()> {
        instructions::withdraw::caller_withdraw_handler(ctx, shares, min_usdc_out, max_unwind_bps, gti_count, atb_count)
    }

    /// After an exit's notice period, with the position closed, wind the vault down for good.
    pub fn close_vault<'info>(ctx: Context<'info, CloseVault<'info>>, gti_count: u8, atb_count: u8) -> Result<()> {
        instructions::close::close_handler(ctx, gti_count, atb_count)
    }

    /// Caller places an immediate-or-cancel order for the whole vault, within the mandate.
    pub fn trade<'info>(
        ctx: Context<'info, Trade<'info>>,
        side: u8,
        base_lots: u64,
        limit_price_ticks: u64,
        reduce_only: bool,
        gti_count: u8,
        atb_count: u8,
    ) -> Result<()> {
        instructions::trade::trade_handler(
            ctx,
            side,
            base_lots,
            limit_price_ticks,
            reduce_only,
            gti_count,
            atb_count,
        )
    }

    /// Caller sets the vault's stop-loss price on the open position (`below` = protects a long, fires
    /// when the mark falls to the price; otherwise a short). It must not be reached yet and, while it
    /// protects a position, can only move closer to the mark. 0 removes a stop that protects nothing.
    pub fn set_stop<'info>(ctx: Context<'info, SetStop<'info>>, trigger_price_ticks: u64, below: bool, gti_count: u8, atb_count: u8) -> Result<()> {
        instructions::trade::set_stop_handler(ctx, trigger_price_ticks, below, gti_count, atb_count)
    }

    /// Anyone fires a reached stop: one reduce-only order at the band edge closes the position.
    pub fn trigger_stop<'info>(ctx: Context<'info, TriggerStop<'info>>, max_base_lots: u64, gti_count: u8, atb_count: u8) -> Result<()> {
        instructions::trade::trigger_stop_handler(ctx, max_base_lots, gti_count, atb_count)
    }

    /// Caller announces an exit. From now on only position-reducing trades are allowed, and the
    /// caller can withdraw once the notice period has passed.
    pub fn request_exit(ctx: Context<CallerOnly>) -> Result<()> {
        instructions::exit::request(ctx)
    }

    /// Caller cancels an announced exit and resumes normal trading.
    pub fn cancel_exit(ctx: Context<CallerOnly>) -> Result<()> {
        instructions::exit::cancel(ctx)
    }
}
