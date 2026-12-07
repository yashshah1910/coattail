use anchor_lang::prelude::*;
use anchor_spl::token::{Mint, Token, TokenAccount};

use crate::errors::CoattailError;
use crate::math::PRICE_SCALE;
use crate::phoenix;
use crate::state::*;

/// Creates the vault, its share mint and token accounts.
///
/// The vault's Phoenix trader account (authority = vault PDA) is registered and onboarded through
/// Phoenix's own onboarding flow, which needs Phoenix's co-signature while the exchange is gated.
/// The PDA never signs there, so onboarding cannot grant anyone control over vault funds.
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

    /// CHECK: must be a Phoenix orderbook; validated in the handler.
    #[account(address = config.market @ CoattailError::MarketNotAllowed)]
    pub market: UncheckedAccount<'info>,
    /// CHECK: must be that market's spline collection PDA; validated in the handler.
    #[account(address = config.spline @ CoattailError::MarketNotAllowed)]
    pub spline: UncheckedAccount<'info>,

    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,

    /// CHECK: Phoenix's global configuration; the vault's Phoenix accounts are checked against it.
    #[account(address = phoenix::PHOENIX_GLOBAL_CONFIG, owner = phoenix::PHOENIX_PROGRAM_ID @ CoattailError::PhoenixDataError)]
    pub global_config: UncheckedAccount<'info>,
    /// Ember's USDC vault; its mint is the USDC the vault takes.
    #[account(address = config.ember_vault @ CoattailError::PhoenixDataError)]
    pub ember_vault: Box<Account<'info, TokenAccount>>,
}

pub fn create_vault_handler(
    ctx: Context<CreateVault>,
    vault_id: u64,
    mandate: Mandate,
    config: PhoenixConfig,
) -> Result<()> {
    require!(mandate.is_valid(), CoattailError::InvalidMandate);
    phoenix::validate_market(&ctx.accounts.market, &ctx.accounts.spline, config.asset_id)?;
    // Every other Phoenix and Ember account the vault will use must be the exchange's own, so a
    // caller can't point deposits or withdrawals at look-alike accounts.
    phoenix::validate_config(&ctx.accounts.global_config, &config)?;
    require_keys_eq!(ctx.accounts.ember_vault.mint, ctx.accounts.usdc_mint.key(), CoattailError::PhoenixDataError);

    let vault_key = ctx.accounts.vault.key();
    let v = &mut ctx.accounts.vault;
    v.caller = ctx.accounts.caller.key();
    v.vault_id = vault_id;
    v.share_mint = ctx.accounts.share_mint.key();
    v.caller_shares = 0;
    v.usdc_mint = ctx.accounts.usdc_mint.key();
    v.vault_usdc = ctx.accounts.vault_usdc.key();
    v.vault_phusd = ctx.accounts.vault_phusd.key();
    v.trader_account = phoenix::trader_account_address(&vault_key);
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
