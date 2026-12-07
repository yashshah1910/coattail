use anchor_lang::prelude::*;
use anchor_spl::token::{Mint, Token, TokenAccount};

use crate::errors::CoattailError;
use crate::math::PRICE_SCALE;
use crate::phoenix::{self, PHOENIX_GLOBAL_CONFIG, PHOENIX_LOG_AUTHORITY, PHOENIX_PROGRAM_ID};
use crate::state::*;

/// Phoenix allows up to 128 positions on a cross-margin account; the vault trades one market.
const MAX_POSITIONS: u32 = 32;

#[derive(Accounts)]
#[instruction(vault_id: u64, mandate: Mandate, config: PhoenixConfig)]
pub struct CreateVault<'info> {
    #[account(mut)]
    pub caller: Signer<'info>,

    #[account(
        init,
        payer = caller,
        space = 8 + Vault::INIT_SPACE,
        seeds = [VAULT_SEED, caller.key().as_ref(), &vault_id.to_le_bytes()],
        bump,
    )]
    pub vault: Box<Account<'info, Vault>>,

    #[account(
        init,
        payer = caller,
        seeds = [SHARE_MINT_SEED, vault.key().as_ref()],
        bump,
        mint::decimals = 6,
        mint::authority = vault,
    )]
    pub share_mint: Box<Account<'info, Mint>>,

    pub usdc_mint: Box<Account<'info, Mint>>,

    #[account(address = config.phusd_mint)]
    pub phusd_mint: Box<Account<'info, Mint>>,

    #[account(
        init,
        payer = caller,
        seeds = [VAULT_USDC_SEED, vault.key().as_ref()],
        bump,
        token::mint = usdc_mint,
        token::authority = vault,
    )]
    pub vault_usdc: Box<Account<'info, TokenAccount>>,

    #[account(
        init,
        payer = caller,
        seeds = [VAULT_PHUSD_SEED, vault.key().as_ref()],
        bump,
        token::mint = phusd_mint,
        token::authority = vault,
    )]
    pub vault_phusd: Box<Account<'info, TokenAccount>>,

    /// CHECK: fixed program id.
    #[account(address = PHOENIX_PROGRAM_ID)]
    pub phoenix_program: UncheckedAccount<'info>,
    /// CHECK: fixed address.
    #[account(address = PHOENIX_LOG_AUTHORITY)]
    pub log_authority: UncheckedAccount<'info>,
    /// CHECK: fixed address.
    #[account(address = PHOENIX_GLOBAL_CONFIG)]
    pub global_config: UncheckedAccount<'info>,
    /// CHECK: must be the Phoenix trader PDA for the vault; created by Phoenix in this instruction.
    #[account(mut)]
    pub trader_account: UncheckedAccount<'info>,

    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
}

pub fn create_vault_handler(
    ctx: Context<CreateVault>,
    vault_id: u64,
    mandate: Mandate,
    config: PhoenixConfig,
) -> Result<()> {
    require!(mandate.is_valid(), CoattailError::InvalidMandate);

    let vault_key = ctx.accounts.vault.key();
    let expected_trader = phoenix::trader_account_address(&vault_key);
    require_keys_eq!(ctx.accounts.trader_account.key(), expected_trader, CoattailError::PhoenixDataError);

    phoenix::register_trader(
        ctx.accounts.phoenix_program.as_ref(),
        ctx.accounts.log_authority.as_ref(),
        ctx.accounts.global_config.as_ref(),
        ctx.accounts.caller.as_ref(),
        ctx.accounts.vault.to_account_info().as_ref(),
        ctx.accounts.trader_account.as_ref(),
        ctx.accounts.system_program.as_ref(),
        MAX_POSITIONS,
    )?;

    let v = &mut ctx.accounts.vault;
    v.caller = ctx.accounts.caller.key();
    v.vault_id = vault_id;
    v.share_mint = ctx.accounts.share_mint.key();
    v.caller_shares = 0;
    v.usdc_mint = ctx.accounts.usdc_mint.key();
    v.vault_usdc = ctx.accounts.vault_usdc.key();
    v.vault_phusd = ctx.accounts.vault_phusd.key();
    v.trader_account = expected_trader;
    v.phoenix = config;
    v.mandate = mandate;
    v.status = VaultStatus::Active;
    v.high_water_mark = PRICE_SCALE;
    v.caller_unlock_ts = 0;
    v.bump = ctx.bumps.vault;
    v.share_mint_bump = ctx.bumps.share_mint;
    v.vault_usdc_bump = ctx.bumps.vault_usdc;
    v.vault_phusd_bump = ctx.bumps.vault_phusd;
    Ok(())
}
