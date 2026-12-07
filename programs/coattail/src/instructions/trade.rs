use anchor_lang::prelude::*;

use crate::errors::CoattailError;
use crate::instructions::common::Traded;
use crate::math;
use crate::phoenix::{
    self, split_arenas, PhoenixAccounts, HAWKEYE_PROGRAM_ID, PHOENIX_GLOBAL_CONFIG,
    PHOENIX_LOG_AUTHORITY, PHOENIX_PROGRAM_ID, SIDE_ASK, SIDE_BID,
};
use crate::state::*;
use crate::vault_seeds;

#[derive(Accounts)]
pub struct Trade<'info> {
    pub caller: Signer<'info>,
    #[account(has_one = caller @ CoattailError::NotCaller)]
    pub vault: Box<Account<'info, Vault>>,
    /// CHECK: fixed program id.
    #[account(address = PHOENIX_PROGRAM_ID)]
    pub phoenix_program: UncheckedAccount<'info>,
    /// CHECK: fixed address.
    #[account(address = PHOENIX_LOG_AUTHORITY)]
    pub log_authority: UncheckedAccount<'info>,
    /// CHECK: fixed address.
    #[account(mut, address = PHOENIX_GLOBAL_CONFIG)]
    pub global_config: UncheckedAccount<'info>,
    /// CHECK: fixed program id.
    #[account(address = HAWKEYE_PROGRAM_ID)]
    pub hawkeye_program: UncheckedAccount<'info>,
    /// CHECK: must be the vault's trader account.
    #[account(mut, address = vault.trader_account)]
    pub trader_account: UncheckedAccount<'info>,
    /// CHECK: must be the vault's perp asset map.
    #[account(mut, address = vault.phoenix.perp_asset_map)]
    pub perp_asset_map: UncheckedAccount<'info>,
    /// CHECK: the one market the mandate allows.
    #[account(mut, address = vault.phoenix.market @ CoattailError::MarketNotAllowed)]
    pub orderbook: UncheckedAccount<'info>,
    /// CHECK: that market's spline collection.
    #[account(mut, address = vault.phoenix.spline @ CoattailError::MarketNotAllowed)]
    pub spline: UncheckedAccount<'info>,
}

pub fn trade_handler<'info>(
    ctx: Context<'info, Trade<'info>>,
    side: u8,
    base_lots: u64,
    limit_price_ticks: u64,
    reduce_only: bool,
    gti_count: u8,
    atb_count: u8,
) -> Result<()> {
    require!(side == SIDE_BID || side == SIDE_ASK, CoattailError::MathError);
    require!(base_lots > 0, CoattailError::ZeroAmount);
    let a = ctx.accounts;
    let v = &a.vault;
    let (gti, atb) = split_arenas(ctx.remaining_accounts, gti_count, atb_count)?;

    // A caller who announced an exit may only reduce risk.
    let reduce_only = reduce_only || v.status == VaultStatus::WindingDown;

    let authority = v.to_account_info();
    let p = PhoenixAccounts {
        phoenix_program: a.phoenix_program.as_ref(),
        log_authority: a.log_authority.as_ref(),
        global_config: a.global_config.as_ref(),
        hawkeye_program: a.hawkeye_program.as_ref(),
        authority: &authority,
        trader_account: a.trader_account.as_ref(),
        perp_asset_map: a.perp_asset_map.as_ref(),
        gti,
        atb,
    };

    // 1. Price band against the mark *before* the trade, so the vault's own order can't move the reference.
    let pre = phoenix::view_asset(&p, v.phoenix.asset_id)?;
    require!(
        math::within_band(limit_price_ticks, pre.mark_price_ticks, v.mandate.price_band_bps),
        CoattailError::OutsidePriceBand
    );

    // 2. One order for the whole vault: caller and followers get the same fill by construction.
    let seeds: &[&[u8]] = vault_seeds!(v);
    let client_order_id = Clock::get()?.slot as u128;
    let fill = phoenix::place_ioc(
        &p,
        a.orderbook.as_ref(),
        a.spline.as_ref(),
        side,
        limit_price_ticks,
        base_lots,
        reduce_only,
        client_order_id,
        &[seeds],
    )?;

    // 3. Leverage cap after the trade. Reducing risk is always allowed.
    let margin = phoenix::view_margin(&p)?;
    let post = phoenix::view_asset(&p, v.phoenix.asset_id)?;
    let equity = margin.equity().max(0);
    let equity_u64 = u64::try_from(equity).map_err(|_| error!(CoattailError::MathError))?;
    let notional = post.position_value.unsigned_abs();
    if !reduce_only {
        require!(
            math::leverage_ok(notional, equity_u64, v.mandate.max_leverage_bps),
            CoattailError::LeverageTooHigh
        );
    }

    emit!(Traded {
        vault: v.key(),
        side,
        requested_base_lots: base_lots,
        filled_base_lots: fill.base_lots,
        filled_quote_lots: fill.quote_lots,
        limit_price_ticks,
        mark_price_ticks: pre.mark_price_ticks,
        position_base_lots: post.base_lots,
        equity: equity_u64 as i64,
    });
    Ok(())
}
