use anchor_lang::prelude::*;
use anchor_spl::token::{self, Burn, Mint, TokenAccount, Transfer};

use crate::errors::CoattailError;
use crate::instructions::common::*;
use crate::math;
use crate::phoenix::{self, split_arenas, SIDE_ASK, SIDE_BID};
use crate::state::*;
use crate::vault_seeds;

/// Phoenix's withdrawal fee is 0.50 USDC today. Anything above this means the request was queued or
/// shortened, and the withdrawal is reverted rather than burning shares for money that didn't arrive.
const MAX_PHOENIX_WITHDRAW_FEE: u64 = 2_000_000;

#[derive(Accounts)]
pub struct Withdraw<'info> {
    pub owner: Signer<'info>,
    #[account(mut, has_one = share_mint)]
    pub vault: Box<Account<'info, Vault>>,
    #[account(mut)]
    pub share_mint: Box<Account<'info, Mint>>,
    #[account(mut, token::mint = vault.usdc_mint, token::authority = owner)]
    pub owner_usdc: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = share_mint, token::authority = owner)]
    pub owner_shares: Box<Account<'info, TokenAccount>>,
    pub rails: Rails<'info>,
    pub market: MarketAccounts<'info>,
}

#[derive(Accounts)]
pub struct CallerWithdraw<'info> {
    pub caller: Signer<'info>,
    #[account(mut, has_one = caller @ CoattailError::NotCaller, has_one = share_mint)]
    pub vault: Box<Account<'info, Vault>>,
    pub share_mint: Box<Account<'info, Mint>>,
    #[account(mut, token::mint = vault.usdc_mint, token::authority = caller)]
    pub caller_usdc: Box<Account<'info, TokenAccount>>,
    pub rails: Rails<'info>,
    pub market: MarketAccounts<'info>,
}

/// The vault's market, needed to close a withdrawer's slice of the position.
#[derive(Accounts)]
pub struct MarketAccounts<'info> {
    /// CHECK: key checked against the vault.
    #[account(mut)]
    pub orderbook: UncheckedAccount<'info>,
    /// CHECK: key checked against the vault.
    #[account(mut)]
    pub spline: UncheckedAccount<'info>,
}

impl<'info> MarketAccounts<'info> {
    fn check(&self, v: &Vault) -> Result<()> {
        require_keys_eq!(self.orderbook.key(), v.phoenix.market, CoattailError::MarketNotAllowed);
        require_keys_eq!(self.spline.key(), v.phoenix.spline, CoattailError::MarketNotAllowed);
        Ok(())
    }
}

/// What a withdrawal pays, computed in one place so follower and caller exits match.
struct Exit {
    nav_before: u64,
    total: u64,
    amount: u64,
}

/// Value the vault, close the withdrawer's pro-rata slice of the position, and work out what they are
/// owed. The withdrawer bears the cost of their own unwind, so remaining holders keep the same
/// leverage and the same value per share.
fn prepare_exit<'info>(
    vault: &mut Account<'info, Vault>,
    rails: &mut Rails<'info>,
    market: &MarketAccounts<'info>,
    follower_supply: u64,
    shares: u64,
    max_unwind_bps: u16,
    gti: &[AccountInfo<'info>],
    atb: &[AccountInfo<'info>],
) -> Result<Exit> {
    // 1. All value in one place, so it can all be paid out (donations, kept-back fees).
    sweep_idle(vault, rails, gti, atb)?;

    let authority = vault.to_account_info();
    let p = rails.phoenix(&authority, gti, atb);
    let nav_before = vault_nav(&phoenix::view_margin(&p)?, 0, 0)?;
    let total = vault.total_shares(follower_supply).ok_or(error!(CoattailError::MathError))?;
    let key = vault.key();
    let total = crystallize_fee(vault, key, nav_before, total)?;
    require!(shares <= total, CoattailError::MathError);

    // 2. Close this withdrawer's slice of the position, reduce-only, inside the price band.
    let asset = phoenix::view_asset(&p, vault.phoenix.asset_id)?;
    let slice = math::pro_rata_lots(asset.base_lots.unsigned_abs(), shares, total).ok_or(error!(CoattailError::MathError))?;
    let mut nav_after = nav_before;
    if slice > 0 {
        let selling = asset.base_lots > 0;
        let limit = math::band_edge(asset.mark_price_ticks, vault.mandate.price_band_bps, !selling)
            .ok_or(error!(CoattailError::MathError))?;
        let seeds: &[&[u8]] = vault_seeds!(vault);
        phoenix::place_ioc(
            &p,
            market.orderbook.as_ref(),
            market.spline.as_ref(),
            if selling { SIDE_ASK } else { SIDE_BID },
            limit,
            slice,
            true,
            Clock::get()?.slot as u128,
            // Withdrawals never pay the builder fee.
            None,
            &[seeds],
        )?;
        // The whole slice must close, or the holders who stay would carry the rest at higher leverage.
        let after = phoenix::view_asset(&p, vault.phoenix.asset_id)?;
        let closed = asset.base_lots.unsigned_abs().saturating_sub(after.base_lots.unsigned_abs());
        require!(closed >= slice, CoattailError::UnwindIncomplete);
        // Value what's left at the mark read before the order: if closing the slice moved Phoenix's
        // mark, the rest of the position's revaluation is the market's doing, not this withdrawal's
        // cost, so the withdrawer pays only their slice's fill and fees.
        let at_new_mark = vault_nav(&phoenix::view_margin(&p)?, 0, 0)? as i128;
        let back = math::revalue(after.position_value, after.mark_price_ticks, asset.mark_price_ticks).ok_or(error!(CoattailError::MathError))?;
        nav_after = u64::try_from((at_new_mark + back).max(0)).map_err(|_| error!(CoattailError::MathError))?;
        // Closing the slice may cost at most `max_unwind_bps` of its value at the mark (0.5% unless the
        // withdrawer accepts more, never more than the band), so resting orders at the band edge can't
        // quietly take the whole band from a withdrawal.
        let limit_bps = math::unwind_limit_bps(max_unwind_bps, vault.mandate.price_band_bps);
        let tick_size = phoenix::orderbook_tick_size(market.orderbook.as_ref(), vault.phoenix.asset_id)?;
        let notional = (slice as u128) * (asset.mark_price_ticks as u128) * (tick_size as u128);
        let max_cost = notional * (limit_bps as u128) / math::BPS;
        require!((nav_before.saturating_sub(nav_after) as u128) <= max_cost, CoattailError::UnwindTooCostly);
    }

    // 3. Pro-rata value before the unwind, minus what the unwind cost the vault.
    let pro_rata = math::usdc_for_shares(shares, nav_before, total).ok_or(error!(CoattailError::MathError))?;
    // The exit spread stays in the vault for the holders who remain (none when the last one leaves).
    let kept_pro_rata = if shares < total { math::after_spread(pro_rata) } else { pro_rata };
    vault.high_water_mark = vault.high_water_mark.saturating_add(math::hwm_lift(pro_rata - kept_pro_rata, total - shares));
    let pro_rata = kept_pro_rata;
    let amount = pro_rata.saturating_sub(nav_before.saturating_sub(nav_after));
    require!(amount > 0, CoattailError::ZeroAmount);
    Ok(Exit { nav_before, total, amount })
}

/// Pull `amount` out of Phoenix, unwrap it and pay `to`. Any Phoenix fee is charged to this payout,
/// not to the vault; a queued or shortened withdrawal reverts. Returns the USDC actually paid.
fn pay_out<'info>(
    vault: &Account<'info, Vault>,
    rails: &mut Rails<'info>,
    gti: &[AccountInfo<'info>],
    atb: &[AccountInfo<'info>],
    amount: u64,
    to: AccountInfo<'info>,
) -> Result<u64> {
    let authority = vault.to_account_info();
    let seeds: &[&[u8]] = vault_seeds!(vault);

    let before = phoenix::view_margin(&rails.phoenix(&authority, gti, atb))?;
    require!(amount <= before.withdrawable, CoattailError::InsufficientFreeCollateral);
    let phusd_before = rails.vault_phusd.amount;
    phoenix::withdraw_funds(
        &rails.phoenix(&authority, gti, atb),
        rails.global_vault.as_ref(),
        rails.vault_phusd.to_account_info_ref(),
        rails.token_program.as_ref(),
        rails.withdraw_queue.as_ref(),
        amount,
        &[seeds],
    )?;
    let after = phoenix::view_margin(&rails.phoenix(&authority, gti, atb))?;
    rails.vault_phusd.reload()?;
    let received = rails.vault_phusd.amount.saturating_sub(phusd_before);

    // Phoenix's fee may come out of the transfer (less arrives) or on top of it (more equity leaves).
    // Either way the withdrawer bears it exactly once, and the vault ends up `amount` poorer:
    // - `short`: asked for minus arrived (fee taken from the transfer, or a queued remainder);
    // - `excess`: equity that left beyond `amount` (fee taken on top); that much of what arrived
    //   stays in the vault to make up for it.
    let left = u64::try_from((before.equity() - after.equity()).max(0)).map_err(|_| error!(CoattailError::MathError))?;
    let short = amount.saturating_sub(received);
    let excess = left.saturating_sub(amount);
    require!(
        received > 0 && short <= MAX_PHOENIX_WITHDRAW_FEE && excess <= MAX_PHOENIX_WITHDRAW_FEE,
        CoattailError::WithdrawalQueued
    );
    let payout = received.saturating_sub(excess);
    require!(payout > 0, CoattailError::ZeroAmount);

    phoenix::ember_withdraw(&rails.ember(), &authority, received, &[seeds])?;
    token::transfer(
        CpiContext::new_with_signer(
            rails.token_program.key(),
            Transfer { from: rails.vault_usdc.to_account_info(), to, authority: authority.clone() },
            &[seeds],
        ),
        payout,
    )?;
    // `excess` stays in the vault's USDC account and is swept back into Phoenix on the next action.
    Ok(payout)
}

pub fn withdraw_handler<'info>(
    ctx: Context<'info, Withdraw<'info>>,
    shares: u64,
    min_usdc_out: u64,
    max_unwind_bps: u16,
    gti_count: u8,
    atb_count: u8,
) -> Result<()> {
    phoenix::require_cash_flow_runs_alone(ctx.accounts.rails.instructions.as_ref())?;
    require!(shares > 0, CoattailError::ZeroAmount);
    let a = ctx.accounts;
    a.rails.check(&a.vault)?;
    a.market.check(&a.vault)?;
    let (gti, atb, _) = split_arenas(ctx.remaining_accounts, gti_count, atb_count)?;
    phoenix::check_arena_headers(a.rails.global_config.as_ref(), gti, atb)?;

    let supply = a.share_mint.supply;
    let exit = prepare_exit(&mut a.vault, &mut a.rails, &a.market, supply, shares, max_unwind_bps, gti, atb)?;

    token::burn(
        CpiContext::new(
            a.rails.token_program.key(),
            Burn {
                mint: a.share_mint.to_account_info(),
                from: a.owner_shares.to_account_info(),
                authority: a.owner.to_account_info(),
            },
        ),
        shares,
    )?;
    let paid = pay_out(&a.vault, &mut a.rails, gti, atb, exit.amount, a.owner_usdc.to_account_info())?;
    require!(paid >= min_usdc_out, CoattailError::SlippageExceeded);

    emit!(Withdrawn {
        vault: a.vault.key(),
        owner: a.owner.key(),
        is_caller: false,
        shares,
        amount: paid,
        nav_before: exit.nav_before,
        total_shares_after: exit.total - shares,
    });
    Ok(())
}

pub fn caller_withdraw_handler<'info>(
    ctx: Context<'info, CallerWithdraw<'info>>,
    shares: u64,
    min_usdc_out: u64,
    max_unwind_bps: u16,
    gti_count: u8,
    atb_count: u8,
) -> Result<()> {
    phoenix::require_cash_flow_runs_alone(ctx.accounts.rails.instructions.as_ref())?;
    require!(shares > 0, CoattailError::ZeroAmount);
    let a = ctx.accounts;
    a.rails.check(&a.vault)?;
    a.market.check(&a.vault)?;

    // Exit notice: the caller must announce an exit and wait it out before taking money out.
    let closed = a.vault.status == VaultStatus::Closed;
    require!(closed || a.vault.status == VaultStatus::WindingDown, CoattailError::NoPendingWithdrawal);
    let now = Clock::get()?.unix_timestamp;
    require!(now >= a.vault.caller_unlock_ts, CoattailError::NoticePeriodActive);

    let (gti, atb, _) = split_arenas(ctx.remaining_accounts, gti_count, atb_count)?;
    phoenix::check_arena_headers(a.rails.global_config.as_ref(), gti, atb)?;
    let followers = a.share_mint.supply;
    require!(shares <= a.vault.caller_shares, CoattailError::MathError);
    // While followers remain, the caller keeps their minimum stake, unless the vault is closed (flat,
    // no trading), when the stake has nothing left to back.
    let caller_after = a.vault.caller_shares - shares;
    if followers > 0 && !closed {
        require!(
            math::caller_stake_ok(caller_after, followers + caller_after, a.vault.mandate.min_caller_stake_bps),
            CoattailError::CallerStakeTooLow
        );
    }

    let exit = prepare_exit(&mut a.vault, &mut a.rails, &a.market, followers, shares, max_unwind_bps, gti, atb)?;
    // Profit share paid inside prepare_exit only adds caller shares, so the stake check above still holds.
    a.vault.caller_shares = a.vault.caller_shares.checked_sub(shares).ok_or(error!(CoattailError::MathError))?;
    let paid = pay_out(&a.vault, &mut a.rails, gti, atb, exit.amount, a.caller_usdc.to_account_info())?;
    require!(paid >= min_usdc_out, CoattailError::SlippageExceeded);

    emit!(Withdrawn {
        vault: a.vault.key(),
        owner: a.caller.key(),
        is_caller: true,
        shares,
        amount: paid,
        nav_before: exit.nav_before,
        total_shares_after: exit.total - shares,
    });
    Ok(())
}
