use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, MintTo, TokenAccount, Transfer};

use crate::errors::CoattailError;
use crate::instructions::common::*;
use crate::math;
use crate::phoenix::{self, split_arenas};
use crate::state::*;
use crate::vault_seeds;

#[derive(Accounts)]
pub struct CallerDeposit<'info> {
    pub caller: Signer<'info>,
    #[account(mut, has_one = caller @ CoattailError::NotCaller, has_one = share_mint)]
    pub vault: Box<Account<'info, Vault>>,
    pub share_mint: Box<Account<'info, Mint>>,
    #[account(mut, token::mint = vault.usdc_mint, token::authority = caller)]
    pub caller_usdc: Box<Account<'info, TokenAccount>>,
    pub rails: Rails<'info>,
}

#[derive(Accounts)]
pub struct Deposit<'info> {
    pub depositor: Signer<'info>,
    #[account(mut, has_one = share_mint)]
    pub vault: Box<Account<'info, Vault>>,
    #[account(mut)]
    pub share_mint: Box<Account<'info, Mint>>,
    #[account(mut, token::mint = vault.usdc_mint, token::authority = depositor)]
    pub depositor_usdc: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = share_mint, token::authority = depositor)]
    pub depositor_shares: Box<Account<'info, TokenAccount>>,
    pub rails: Rails<'info>,
}

/// Value the vault, pay any profit share due, and return (nav, total_shares) before the deposit.
fn price_vault<'info>(
    vault: &mut Account<'info, Vault>,
    rails: &Rails<'info>,
    follower_supply: u64,
    gti: &[AccountInfo<'info>],
    atb: &[AccountInfo<'info>],
) -> Result<(u64, u64)> {
    let authority = vault.to_account_info();
    let margin = phoenix::view_margin(&rails.phoenix(&authority, gti, atb))?;
    let nav = vault_nav(&margin, rails.vault_usdc.amount, rails.vault_phusd.amount)?;
    let total = vault.total_shares(follower_supply).ok_or(error!(CoattailError::MathError))?;
    let key = vault.key();
    let total = crystallize_fee(vault, key, nav, total)?;
    Ok((nav, total))
}

/// Move `amount` USDC already in the vault's USDC account into its Phoenix trader account.
fn push_to_phoenix<'info>(
    vault: &Account<'info, Vault>,
    rails: &Rails<'info>,
    gti: &[AccountInfo<'info>],
    atb: &[AccountInfo<'info>],
    amount: u64,
) -> Result<()> {
    let authority = vault.to_account_info();
    let seeds: &[&[u8]] = vault_seeds!(vault);
    phoenix::ember_deposit(&rails.ember(), &authority, amount, &[seeds])?;
    phoenix::deposit_funds(
        &rails.phoenix(&authority, gti, atb),
        rails.vault_phusd.to_account_info_ref(),
        rails.global_vault.as_ref(),
        rails.token_program.as_ref(),
        amount,
        &[seeds],
    )
}

pub fn caller_deposit_handler<'info>(
    ctx: Context<'info, CallerDeposit<'info>>,
    amount: u64,
    gti_count: u8,
    atb_count: u8,
) -> Result<()> {
    phoenix::require_cash_flow_runs_alone(ctx.accounts.rails.instructions.as_ref())?;
    require!(amount >= MIN_DEPOSIT, CoattailError::BelowMinimumDeposit);
    let a = ctx.accounts;
    a.rails.check(&a.vault)?;
    // A closed vault takes no money in, not even the caller's.
    require!(a.vault.status != VaultStatus::Closed, CoattailError::VaultClosed);
    let (gti, atb, _) = split_arenas(ctx.remaining_accounts, gti_count, atb_count)?;
    phoenix::check_arena_headers(a.rails.global_config.as_ref(), gti, atb)?;
    sweep_idle(&a.vault, &mut a.rails, gti, atb)?;

    let supply = a.share_mint.supply;
    let (nav, total) = price_vault(&mut a.vault, &a.rails, supply, gti, atb)?;
    // The entry spread stays in the vault for existing holders (none before the first deposit).
    let priced = if total == 0 { amount } else { math::after_spread(amount) };
    let shares = math::shares_for_deposit(priced, nav, total).ok_or(error!(CoattailError::MathError))?;
    require!(shares > 0, CoattailError::ZeroAmount);
    a.vault.high_water_mark = a.vault.high_water_mark.saturating_add(math::hwm_lift(amount - priced, total + shares));

    token::transfer(
        CpiContext::new(
            a.rails.token_program.key(),
            Transfer {
                from: a.caller_usdc.to_account_info(),
                to: a.rails.vault_usdc.to_account_info(),
                authority: a.caller.to_account_info(),
            },
        ),
        amount,
    )?;
    push_to_phoenix(&a.vault, &a.rails, gti, atb, amount)?;

    a.vault.caller_shares = a.vault.caller_shares.checked_add(shares).ok_or(error!(CoattailError::MathError))?;
    emit!(Deposited {
        vault: a.vault.key(),
        owner: a.caller.key(),
        is_caller: true,
        amount,
        shares,
        nav_before: nav,
        total_shares_after: total + shares,
    });
    Ok(())
}

pub fn deposit_handler<'info>(
    ctx: Context<'info, Deposit<'info>>,
    amount: u64,
    gti_count: u8,
    atb_count: u8,
) -> Result<()> {
    phoenix::require_cash_flow_runs_alone(ctx.accounts.rails.instructions.as_ref())?;
    require!(amount >= MIN_DEPOSIT, CoattailError::BelowMinimumDeposit);
    let a = ctx.accounts;
    a.rails.check(&a.vault)?;
    require!(a.vault.status != VaultStatus::Closed, CoattailError::VaultClosed);
    require!(a.vault.status == VaultStatus::Active, CoattailError::WindingDown);
    let (gti, atb, _) = split_arenas(ctx.remaining_accounts, gti_count, atb_count)?;
    phoenix::check_arena_headers(a.rails.global_config.as_ref(), gti, atb)?;
    sweep_idle(&a.vault, &mut a.rails, gti, atb)?;

    let supply = a.share_mint.supply;
    let (nav, total) = price_vault(&mut a.vault, &a.rails, supply, gti, atb)?;
    // The entry spread stays in the vault for existing holders (none before the first deposit).
    let priced = if total == 0 { amount } else { math::after_spread(amount) };
    let shares = math::shares_for_deposit(priced, nav, total).ok_or(error!(CoattailError::MathError))?;
    require!(shares > 0, CoattailError::ZeroAmount);
    a.vault.high_water_mark = a.vault.high_water_mark.saturating_add(math::hwm_lift(amount - priced, total + shares));

    // Skin in the game: total shares may not exceed what the caller's minimum stake allows.
    let cap = math::max_supply(a.vault.caller_shares, a.vault.mandate.min_caller_stake_bps)
        .ok_or(error!(CoattailError::MathError))?;
    require!(total.checked_add(shares).ok_or(error!(CoattailError::MathError))? <= cap, CoattailError::VaultAtCapacity);

    token::transfer(
        CpiContext::new(
            a.rails.token_program.key(),
            Transfer {
                from: a.depositor_usdc.to_account_info(),
                to: a.rails.vault_usdc.to_account_info(),
                authority: a.depositor.to_account_info(),
            },
        ),
        amount,
    )?;
    push_to_phoenix(&a.vault, &a.rails, gti, atb, amount)?;

    let seeds: &[&[u8]] = vault_seeds!(a.vault);
    token::mint_to(
        CpiContext::new_with_signer(
            a.rails.token_program.key(),
            MintTo {
                mint: a.share_mint.to_account_info(),
                to: a.depositor_shares.to_account_info(),
                authority: a.vault.to_account_info(),
            },
            &[seeds],
        ),
        shares,
    )?;
    emit!(Deposited {
        vault: a.vault.key(),
        owner: a.depositor.key(),
        is_caller: false,
        amount,
        shares,
        nav_before: nav,
        total_shares_after: total + shares,
    });
    Ok(())
}
