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
    /// Pays for the trade-budget account the first time the vault trades.
    #[account(mut)]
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
    #[account(
        init_if_needed,
        payer = caller,
        space = 8 + TradeBudget::INIT_SPACE,
        seeds = [b"trade_budget", vault.key().as_ref()],
        bump,
    )]
    pub budget: Box<Account<'info, TradeBudget>>,
    pub system_program: Program<'info, System>,
    /// CHECK: the instructions sysvar, read to make sure nothing before the trade can move the mark.
    #[account(address = phoenix::INSTRUCTIONS_SYSVAR @ CoattailError::TradeNotAlone)]
    pub instructions: UncheckedAccount<'info>,
    #[account(
        init_if_needed,
        payer = caller,
        space = 8 + MonthlyBudget::INIT_SPACE,
        seeds = [b"monthly_budget", vault.key().as_ref()],
        bump,
    )]
    pub monthly: Box<Account<'info, MonthlyBudget>>,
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
    phoenix::require_trade_runs_alone(a.instructions.as_ref())?;
    let (gti, atb) = split_arenas(ctx.remaining_accounts, gti_count, atb_count)?;
    phoenix::check_arena_headers(a.global_config.as_ref(), gti, atb)?;

    require!(v.status != VaultStatus::Closed, CoattailError::VaultClosed);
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

    // Equity before the order, at the same mark: what the trade then does to it includes Phoenix's fees.
    let equity_pre = phoenix::view_margin(&p)?.equity().max(0);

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

    // 4. Daily cost cap, after the leverage check. The band limits each order; this limits what fills away from the mark can
    // cost the vault over a day, so a caller can't drain it by trading against their own orders.
    let tick_size = phoenix::orderbook_tick_size(a.orderbook.as_ref(), v.phoenix.asset_id)?;
    let price_cost = math::fill_cost(side == SIDE_BID, fill.base_lots, fill.quote_lots, pre.mark_price_ticks, tick_size)
        .ok_or(error!(CoattailError::MathError))?;
    // Fees don't show in the fill's price, so also count what the trade took from equity; trading
    // back and forth at the mark, paying fees each time, uses up the allowance too.
    // Both at the mark read before the order, so a trade that moves the mark is charged only for its
    // own fill and fees, not for revaluing the rest of the position.
    let back = math::revalue(post.position_value, post.mark_price_ticks, pre.mark_price_ticks).ok_or(error!(CoattailError::MathError))?;
    let equity_drop = u64::try_from((equity_pre - (margin.equity() + back)).max(0)).map_err(|_| error!(CoattailError::MathError))?;
    let cost = price_cost.max(equity_drop);
    let now = Clock::get()?.unix_timestamp;
    let now_hour = now.div_euclid(3_600);
    let b = &mut a.budget;
    if b.vault == Pubkey::default() {
        b.vault = v.key();
        b.bump = ctx.bumps.budget;
    }
    let last_hour = b.hour;
    let used = math::roll_budget(&mut b.buckets, last_hour, now_hour);
    b.hour = now_hour;
    let slot = now_hour.rem_euclid(math::BUDGET_HOURS as i64) as usize;
    b.buckets[slot] = b.buckets[slot].checked_add(cost).ok_or(error!(CoattailError::MathError))?;
    let used = used.checked_add(cost).ok_or(error!(CoattailError::MathError))?;
    // Trades that add risk stop at the daily opening limit. Closing trades don't face the daily limit,
    // so a caller can always cut risk; what they hand to counterparties is still bounded by the
    // 30-day cap below, and closing at or better than the mark hands over nothing.
    if cost > 0 && !reduce_only {
        require!(used <= math::trade_budget_cap(equity_u64), CoattailError::TradeBudgetExceeded);
    }

    // 5. 30-day cap on what fills away from the mark hand to counterparties, so the daily allowance
    // can't be used day after day.
    let now_day = now.div_euclid(86_400);
    let m = &mut a.monthly;
    if m.vault == Pubkey::default() {
        m.vault = v.key();
        m.bump = ctx.bumps.monthly;
    }
    let last_day = m.day;
    let handed = math::roll_budget(&mut m.buckets, last_day, now_day);
    m.day = now_day;
    let dslot = now_day.rem_euclid(math::BUDGET_DAYS as i64) as usize;
    m.buckets[dslot] = m.buckets[dslot].checked_add(price_cost).ok_or(error!(CoattailError::MathError))?;
    let handed = handed.checked_add(price_cost).ok_or(error!(CoattailError::MathError))?;
    if price_cost > 0 {
        require!(handed <= math::monthly_budget_cap(equity_u64), CoattailError::MonthlyBudgetExceeded);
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
