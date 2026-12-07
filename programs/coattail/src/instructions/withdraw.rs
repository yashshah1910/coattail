use anchor_lang::prelude::*;
use anchor_spl::token::{self, Burn, Mint, TokenAccount, Transfer};

use crate::errors::CoattailError;
use crate::instructions::common::*;
use crate::math;
use crate::phoenix::{self, split_arenas};
use crate::state::*;
use crate::vault_seeds;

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
}

/// Value the vault after paying any profit share. Returns (nav, total_shares, withdrawable).
fn price_vault<'info>(
    vault: &mut Account<'info, Vault>,
    rails: &Rails<'info>,
    follower_supply: u64,
    gti: &[AccountInfo<'info>],
    atb: &[AccountInfo<'info>],
) -> Result<(u64, u64, u64)> {
    let authority = vault.to_account_info();
    let margin = phoenix::view_margin(&rails.phoenix(&authority, gti, atb))?;
    let nav = vault_nav(&margin, rails.vault_usdc.amount, rails.vault_phusd.amount)?;
    let total = vault.total_shares(follower_supply).ok_or(error!(CoattailError::MathError))?;
    let key = vault.key();
    let total = crystallize_fee(vault, key, nav, total)?;
    Ok((nav, total, margin.withdrawable))
}

/// Pull `amount` out of Phoenix, unwrap it to USDC and send it to `to`. Returns the USDC actually paid.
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

    let before = rails.vault_phusd.amount;
    phoenix::withdraw_funds(
        &rails.phoenix(&authority, gti, atb),
        rails.global_vault.as_ref(),
        rails.vault_phusd.to_account_info_ref(),
        rails.token_program.as_ref(),
        rails.withdraw_queue.as_ref(),
        amount,
        &[seeds],
    )?;
    rails.vault_phusd.reload()?;
    // Phoenix may charge a small withdrawal fee or queue the request: pay out only what arrived.
    let received = rails.vault_phusd.amount.saturating_sub(before);
    require!(received > 0, CoattailError::InsufficientFreeCollateral);

    phoenix::ember_withdraw(&rails.ember(), &authority, received, &[seeds])?;
    token::transfer(
        CpiContext::new_with_signer(
            rails.token_program.key(),
            Transfer {
                from: rails.vault_usdc.to_account_info(),
                to,
                authority: authority.clone(),
            },
            &[seeds],
        ),
        received,
    )?;
    Ok(received)
}

pub fn withdraw_handler<'info>(
    ctx: Context<'info, Withdraw<'info>>,
    shares: u64,
    gti_count: u8,
    atb_count: u8,
) -> Result<()> {
    require!(shares > 0, CoattailError::ZeroAmount);
    let a = ctx.accounts;
    a.rails.check(&a.vault)?;
    let (gti, atb) = split_arenas(ctx.remaining_accounts, gti_count, atb_count)?;

    let supply = a.share_mint.supply;
    let (nav, total, withdrawable) = price_vault(&mut a.vault, &a.rails, supply, gti, atb)?;
    let amount = math::usdc_for_shares(shares, nav, total).ok_or(error!(CoattailError::MathError))?;
    require!(amount > 0, CoattailError::ZeroAmount);
    require!(amount <= withdrawable, CoattailError::InsufficientFreeCollateral);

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
    let paid = pay_out(&a.vault, &mut a.rails, gti, atb, amount, a.owner_usdc.to_account_info())?;

    emit!(Withdrawn {
        vault: a.vault.key(),
        owner: a.owner.key(),
        is_caller: false,
        shares,
        amount: paid,
        nav_before: nav,
        total_shares_after: total - shares,
    });
    Ok(())
}

pub fn caller_withdraw_handler<'info>(
    ctx: Context<'info, CallerWithdraw<'info>>,
    shares: u64,
    gti_count: u8,
    atb_count: u8,
) -> Result<()> {
    require!(shares > 0, CoattailError::ZeroAmount);
    let a = ctx.accounts;
    a.rails.check(&a.vault)?;

    // Exit notice: the caller must announce an exit and wait it out before taking money out.
    require!(a.vault.status == VaultStatus::WindingDown, CoattailError::NoPendingWithdrawal);
    let now = Clock::get()?.unix_timestamp;
    require!(now >= a.vault.caller_unlock_ts, CoattailError::NoticePeriodActive);

    let (gti, atb) = split_arenas(ctx.remaining_accounts, gti_count, atb_count)?;
    let followers = a.share_mint.supply;
    let (nav, total, withdrawable) = price_vault(&mut a.vault, &a.rails, followers, gti, atb)?;
    require!(shares <= a.vault.caller_shares, CoattailError::MathError);

    // While followers remain, the caller keeps their minimum stake.
    let caller_after = a.vault.caller_shares - shares;
    if followers > 0 {
        require!(
            math::caller_stake_ok(caller_after, followers + caller_after, a.vault.mandate.min_caller_stake_bps),
            CoattailError::CallerStakeTooLow
        );
    }

    let amount = math::usdc_for_shares(shares, nav, total).ok_or(error!(CoattailError::MathError))?;
    require!(amount > 0, CoattailError::ZeroAmount);
    require!(amount <= withdrawable, CoattailError::InsufficientFreeCollateral);

    a.vault.caller_shares = caller_after;
    let paid = pay_out(&a.vault, &mut a.rails, gti, atb, amount, a.caller_usdc.to_account_info())?;

    emit!(Withdrawn {
        vault: a.vault.key(),
        owner: a.caller.key(),
        is_caller: true,
        shares,
        amount: paid,
        nav_before: nav,
        total_shares_after: total - shares,
    });
    Ok(())
}
