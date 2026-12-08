use anchor_lang::prelude::*;

use crate::errors::CoattailError;
use crate::instructions::common::{StopSet, StopTriggered, Traded};
use crate::math;
use crate::phoenix::{
    self, split_arenas, FlightAccounts, PhoenixAccounts, HAWKEYE_PROGRAM_ID, PHOENIX_GLOBAL_CONFIG,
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
    /// CHECK: the vault's stop (PDA ["stop", vault]), which may not exist yet. A trade that leaves
    /// the stop nothing to protect (flat, or on the other side) clears it, so it can't fire on the
    /// caller's next position.
    #[account(mut, seeds = [b"stop", vault.key().as_ref()], bump)]
    pub stop: UncheckedAccount<'info>,
}

/// Everything one vault order needs, for both the caller's trades and a triggered stop.
struct Order<'a, 'info> {
    vault: &'a Account<'info, Vault>,
    p: PhoenixAccounts<'a, 'info>,
    orderbook: &'a AccountInfo<'info>,
    spline: &'a AccountInfo<'info>,
    budget: &'a mut Account<'info, TradeBudget>,
    budget_bump: u8,
    monthly: &'a mut Account<'info, MonthlyBudget>,
    monthly_bump: u8,
    flight: Option<FlightAccounts<'a, 'info>>,
}

struct Placed {
    fill: phoenix::Fill,
    pre: phoenix::AssetView,
    post: phoenix::AssetView,
    equity: u64,
}

/// One order for the whole vault, inside the mandate: price band against the mark read before the
/// order, leverage cap after it, then the daily and 30-day cost caps. A limit of 0 means "the band
/// edge on the order's side", which a stop uses because it can't know the mark in advance. A
/// triggered stop (`stop`) may also use the stop reserve on top of the 30-day cap.
fn place(o: Order<'_, '_>, side: u8, base_lots: u64, limit_price_ticks: u64, reduce_only: bool, stop: bool) -> Result<Placed> {
    let v = o.vault;
    let p = &o.p;

    // 1. Price band against the mark *before* the trade, so the vault's own order can't move the reference.
    let pre = phoenix::view_asset(p, v.phoenix.asset_id)?;
    let limit_price_ticks = if limit_price_ticks == 0 {
        math::band_edge(pre.mark_price_ticks, v.mandate.price_band_bps, side == SIDE_BID).ok_or(error!(CoattailError::MathError))?
    } else {
        limit_price_ticks
    };
    require!(
        math::within_band(limit_price_ticks, pre.mark_price_ticks, v.mandate.price_band_bps),
        CoattailError::OutsidePriceBand
    );

    // Equity before the order, at the same mark: what the trade then does to it includes Phoenix's fees.
    let equity_pre = phoenix::view_margin(p)?.equity().max(0);

    let taker_fees_before = phoenix::orderbook_taker_fees(o.orderbook)?;

    // 2. One order for the whole vault: caller and followers get the same fill by construction.
    let seeds: &[&[u8]] = vault_seeds!(v);
    let client_order_id = Clock::get()?.slot as u128;
    let reported = phoenix::place_ioc(
        p,
        o.orderbook,
        o.spline,
        side,
        limit_price_ticks,
        base_lots,
        reduce_only,
        client_order_id,
        o.flight.as_ref(),
        &[seeds],
    )?;

    // 3. Leverage cap after the trade. Reducing risk is always allowed.
    let margin = phoenix::view_margin(p)?;
    let post = phoenix::view_asset(p, v.phoenix.asset_id)?;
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
    let tick_size = phoenix::orderbook_tick_size(o.orderbook, v.phoenix.asset_id)?;
    // Fees (Phoenix's and the builder's) don't show in the fill's price, so also count what the trade
    // took from equity; trading back and forth at the mark, paying fees each time, uses up the
    // allowance too. Both at the mark read before the order, so a trade that moves the mark is charged
    // only for its own fill and fees, not for revaluing the rest of the position.
    let back = math::revalue(post.position_value, post.mark_price_ticks, pre.mark_price_ticks).ok_or(error!(CoattailError::MathError))?;
    let equity_drop = u64::try_from((equity_pre - (margin.equity() + back)).max(0)).map_err(|_| error!(CoattailError::MathError))?;
    let (fill, price_cost) = match reported {
        Some(fill) => {
            let price_cost = math::fill_cost(side == SIDE_BID, fill.base_lots, fill.quote_lots, pre.mark_price_ticks, tick_size)
                .ok_or(error!(CoattailError::MathError))?;
            (fill, price_cost)
        }
        // Through Flight there is no fill report. The size is what the position moved; what the fill
        // handed to counterparties is what the trade took from equity less the two fees, which go to
        // Phoenix and Coattail, never to a counterparty: Phoenix's (read from the market's running
        // total) and the builder's.
        None => {
            let base_lots = (post.base_lots - pre.base_lots).unsigned_abs();
            let at_mark = (base_lots as u128)
                .checked_mul(pre.mark_price_ticks as u128)
                .and_then(|x| x.checked_mul(tick_size as u128))
                .ok_or(error!(CoattailError::MathError))?;
            let taker_fee = phoenix::orderbook_taker_fees(o.orderbook)?.saturating_sub(taker_fees_before) as u128;
            let builder_fee = at_mark * phoenix::COATTAIL_BUILDER_FEE_BPS as u128 / math::BPS;
            let price_cost = (equity_drop as u128).saturating_sub(taker_fee + builder_fee);
            let quote = if side == SIDE_BID { at_mark + price_cost } else { at_mark.saturating_sub(price_cost) };
            let quote_lots = u64::try_from(quote).map_err(|_| error!(CoattailError::MathError))?;
            (phoenix::Fill { base_lots, quote_lots }, price_cost as u64)
        }
    };
    let cost = price_cost.max(equity_drop);
    let now = Clock::get()?.unix_timestamp;
    let now_hour = now.div_euclid(3_600);
    let b = o.budget;
    if b.vault == Pubkey::default() {
        b.vault = v.key();
        b.bump = o.budget_bump;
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
    let m = o.monthly;
    if m.vault == Pubkey::default() {
        m.vault = v.key();
        m.bump = o.monthly_bump;
    }
    let last_day = m.day;
    let handed = math::roll_budget(&mut m.buckets, last_day, now_day);
    m.day = now_day;
    let dslot = now_day.rem_euclid(math::BUDGET_DAYS as i64) as usize;
    m.buckets[dslot] = m.buckets[dslot].checked_add(price_cost).ok_or(error!(CoattailError::MathError))?;
    let handed = handed.checked_add(price_cost).ok_or(error!(CoattailError::MathError))?;
    if price_cost > 0 {
        let cap = if stop { math::stop_budget_cap(equity_u64) } else { math::monthly_budget_cap(equity_u64) };
        require!(handed <= cap, CoattailError::MonthlyBudgetExceeded);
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
    Ok(Placed { fill, pre, post, equity: equity_u64 })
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
    require!(base_lots > 0 && limit_price_ticks > 0, CoattailError::ZeroAmount);
    let a = ctx.accounts;
    phoenix::require_trade_runs_alone(a.instructions.as_ref())?;
    let (gti, atb, rest) = split_arenas(ctx.remaining_accounts, gti_count, atb_count)?;
    phoenix::check_arena_headers(a.global_config.as_ref(), gti, atb)?;
    let flight = phoenix::flight_accounts(rest)?;

    require!(a.vault.status != VaultStatus::Closed, CoattailError::VaultClosed);
    // A caller who announced an exit may only reduce risk.
    let reduce_only = reduce_only || a.vault.status == VaultStatus::WindingDown;

    let authority = a.vault.to_account_info();
    let order = Order {
        vault: &a.vault,
        p: PhoenixAccounts {
            phoenix_program: a.phoenix_program.as_ref(),
            log_authority: a.log_authority.as_ref(),
            global_config: a.global_config.as_ref(),
            hawkeye_program: a.hawkeye_program.as_ref(),
            authority: &authority,
            trader_account: a.trader_account.as_ref(),
            perp_asset_map: a.perp_asset_map.as_ref(),
            gti,
            atb,
        },
        orderbook: a.orderbook.as_ref(),
        spline: a.spline.as_ref(),
        budget: &mut a.budget,
        budget_bump: ctx.bumps.budget,
        monthly: &mut a.monthly,
        monthly_bump: ctx.bumps.monthly,
        flight,
    };
    let placed = place(order, side, base_lots, limit_price_ticks, reduce_only, false)?;
    clear_stale_stop(a.stop.as_ref(), a.vault.key(), placed.pre.base_lots, placed.post.base_lots)
}

/// A stop protects the position it was set on: once a trade leaves the vault flat, or on the other
/// side, the stop is cleared rather than left waiting for the caller's next position. A trade that
/// opens from flat clears any stop too: it was set on an earlier position (one a withdrawal or a
/// liquidation closed).
fn clear_stale_stop<'info>(stop: &'info AccountInfo<'info>, vault: Pubkey, pre_base_lots: i64, position_base_lots: i64) -> Result<()> {
    if stop.owner != &crate::ID || stop.data_is_empty() {
        return Ok(());
    }
    let mut s: Account<StopLoss> = Account::try_from(stop)?;
    let stale = s.trigger_price_ticks > 0
        && (pre_base_lots == 0 || if s.below { position_base_lots <= 0 } else { position_base_lots >= 0 });
    if stale {
        s.trigger_price_ticks = 0;
        s.exit(&crate::ID)?;
        emit!(StopSet { vault, trigger_price_ticks: 0, below: s.below });
    }
    Ok(())
}

#[derive(Accounts)]
pub struct SetStop<'info> {
    #[account(mut)]
    pub caller: Signer<'info>,
    #[account(has_one = caller @ CoattailError::NotCaller)]
    pub vault: Box<Account<'info, Vault>>,
    #[account(
        init_if_needed,
        payer = caller,
        space = 8 + StopLoss::INIT_SPACE,
        seeds = [b"stop", vault.key().as_ref()],
        bump,
    )]
    pub stop: Box<Account<'info, StopLoss>>,
    pub system_program: Program<'info, System>,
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
    /// CHECK: the instructions sysvar: nothing before this may move the mark the stop is checked against.
    #[account(address = phoenix::INSTRUCTIONS_SYSVAR @ CoattailError::TradeNotAlone)]
    pub instructions: UncheckedAccount<'info>,
}

/// The caller sets the vault's stop, checked against the position and the mark read now:
/// - it must protect the open position (`below` for a long: fires when the mark falls to the price;
///   otherwise a short, when it rises to it), and the mark must not have reached it yet, so a caller
///   can't set a stop only to fire it straight away into their own quotes;
/// - while it protects a position it can only move closer to the mark, never further away or off,
///   so a caller can't take the protection away once followers rely on it. It is cleared when the
///   position closes; a price of 0 removes a stop that protects nothing.
pub fn set_stop_handler<'info>(
    ctx: Context<'info, SetStop<'info>>,
    trigger_price_ticks: u64,
    below: bool,
    gti_count: u8,
    atb_count: u8,
) -> Result<()> {
    let a = ctx.accounts;
    require!(a.vault.status != VaultStatus::Closed, CoattailError::VaultClosed);
    phoenix::require_trade_runs_alone(a.instructions.as_ref())?;
    let (gti, atb, _) = split_arenas(ctx.remaining_accounts, gti_count, atb_count)?;
    phoenix::check_arena_headers(a.global_config.as_ref(), gti, atb)?;
    let authority = a.vault.to_account_info();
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
    let now = phoenix::view_asset(&p, a.vault.phoenix.asset_id)?;
    let s = &mut a.stop;
    if s.vault == Pubkey::default() {
        s.vault = a.vault.key();
        s.bump = ctx.bumps.stop;
    }
    let protecting = s.trigger_price_ticks > 0 && if s.below { now.base_lots > 0 } else { now.base_lots < 0 };
    if trigger_price_ticks == 0 {
        require!(!protecting, CoattailError::StopCanOnlyTighten);
    } else {
        require!(if below { now.base_lots > 0 } else { now.base_lots < 0 }, CoattailError::InvalidStop);
        let unreached = if below { now.mark_price_ticks > trigger_price_ticks } else { now.mark_price_ticks < trigger_price_ticks };
        require!(unreached, CoattailError::StopAlreadyReached);
        if protecting {
            let tighter = below == s.below
                && if below { trigger_price_ticks >= s.trigger_price_ticks } else { trigger_price_ticks <= s.trigger_price_ticks };
            require!(tighter, CoattailError::StopCanOnlyTighten);
        }
    }
    s.trigger_price_ticks = trigger_price_ticks;
    s.below = below;
    emit!(StopSet { vault: a.vault.key(), trigger_price_ticks, below });
    Ok(())
}

#[derive(Accounts)]
pub struct TriggerStop<'info> {
    /// Anyone: a follower, a keeper or the app. Pays for budget accounts if the vault never traded.
    #[account(mut)]
    pub keeper: Signer<'info>,
    pub vault: Box<Account<'info, Vault>>,
    #[account(mut, seeds = [b"stop", vault.key().as_ref()], bump = stop.bump, has_one = vault)]
    pub stop: Box<Account<'info, StopLoss>>,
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
        payer = keeper,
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
        payer = keeper,
        space = 8 + MonthlyBudget::INIT_SPACE,
        seeds = [b"monthly_budget", vault.key().as_ref()],
        bump,
    )]
    pub monthly: Box<Account<'info, MonthlyBudget>>,
}

/// Anyone may fire a reached stop: it closes the vault's whole position with one reduce-only order
/// at the band edge, under the same band and cost caps as the caller's own trades, except that it may
/// also use the stop reserve on the 30-day cap, so a caller who used the cap up can't block it. It
/// works without the caller, so a stop the caller set protects followers even if the caller
/// disappears. `max_base_lots` (0 = all) closes it in pieces; until the vault is flat the stop stays
/// and can be fired again.
pub fn trigger_stop_handler<'info>(ctx: Context<'info, TriggerStop<'info>>, max_base_lots: u64, gti_count: u8, atb_count: u8) -> Result<()> {
    let a = ctx.accounts;
    phoenix::require_trade_runs_alone(a.instructions.as_ref())?;
    let (gti, atb, rest) = split_arenas(ctx.remaining_accounts, gti_count, atb_count)?;
    phoenix::check_arena_headers(a.global_config.as_ref(), gti, atb)?;
    let flight = phoenix::flight_accounts(rest)?;
    require!(a.vault.status != VaultStatus::Closed, CoattailError::VaultClosed);
    let trigger = a.stop.trigger_price_ticks;
    let below = a.stop.below;
    require!(trigger > 0, CoattailError::StopNotTriggered);

    let authority = a.vault.to_account_info();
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
    let now = phoenix::view_asset(&p, a.vault.phoenix.asset_id)?;
    // A stop below the price protects a long; above, a short. Either way it only ever closes.
    let reached = if below {
        now.base_lots > 0 && now.mark_price_ticks <= trigger
    } else {
        now.base_lots < 0 && now.mark_price_ticks >= trigger
    };
    require!(reached, CoattailError::StopNotTriggered);
    let side = if below { SIDE_ASK } else { SIDE_BID };
    // 0 closes everything. A smaller size lets a keeper close a large position in pieces when one
    // order would cost more than the caps have left, or when the book is thin.
    let held = now.base_lots.unsigned_abs();
    let size = if max_base_lots == 0 { held } else { held.min(max_base_lots) };

    let vault_key = a.vault.key();
    let order = Order {
        vault: &a.vault,
        p,
        orderbook: a.orderbook.as_ref(),
        spline: a.spline.as_ref(),
        budget: &mut a.budget,
        budget_bump: ctx.bumps.budget,
        monthly: &mut a.monthly,
        monthly_bump: ctx.bumps.monthly,
        flight,
    };
    let placed = place(order, side, size, 0, true, true)?;
    let flat = placed.post.base_lots == 0;
    if flat {
        a.stop.trigger_price_ticks = 0;
    }
    emit!(StopTriggered {
        vault: vault_key,
        trigger_price_ticks: trigger,
        mark_price_ticks: placed.pre.mark_price_ticks,
        filled_base_lots: placed.fill.base_lots,
        position_base_lots: placed.post.base_lots,
        equity: placed.equity as i64,
        keeper: a.keeper.key(),
    });
    Ok(())
}
