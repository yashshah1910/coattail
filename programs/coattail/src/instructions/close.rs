use anchor_lang::prelude::*;

use crate::errors::CoattailError;
use crate::phoenix::{
    self, split_arenas, PhoenixAccounts, HAWKEYE_PROGRAM_ID, PHOENIX_GLOBAL_CONFIG, PHOENIX_LOG_AUTHORITY,
    PHOENIX_PROGRAM_ID,
};
use crate::state::*;

/// Wind a vault down for good. After an announced exit and its notice period, and once the caller
/// has closed the position, the vault becomes `Closed`: no trades and no deposits ever again.
/// Followers keep withdrawing whenever they like (nothing to unwind, so nothing can stop them), and
/// the caller may take out their whole stake, which no longer backs any trading.
#[derive(Accounts)]
pub struct CloseVault<'info> {
    pub caller: Signer<'info>,
    #[account(mut, has_one = caller @ CoattailError::NotCaller)]
    pub vault: Box<Account<'info, Vault>>,
    /// CHECK: fixed program id.
    #[account(address = PHOENIX_PROGRAM_ID)]
    pub phoenix_program: UncheckedAccount<'info>,
    /// CHECK: fixed address.
    #[account(address = PHOENIX_LOG_AUTHORITY)]
    pub log_authority: UncheckedAccount<'info>,
    /// CHECK: fixed address.
    #[account(address = PHOENIX_GLOBAL_CONFIG)]
    pub global_config: UncheckedAccount<'info>,
    /// CHECK: fixed program id.
    #[account(address = HAWKEYE_PROGRAM_ID)]
    pub hawkeye_program: UncheckedAccount<'info>,
    /// CHECK: must be the vault's trader account.
    #[account(address = vault.trader_account)]
    pub trader_account: UncheckedAccount<'info>,
    /// CHECK: must be the vault's perp asset map.
    #[account(address = vault.phoenix.perp_asset_map)]
    pub perp_asset_map: UncheckedAccount<'info>,
}

#[event]
pub struct VaultClosed {
    pub vault: Pubkey,
}

pub fn close_handler<'info>(ctx: Context<'info, CloseVault<'info>>, gti_count: u8, atb_count: u8) -> Result<()> {
    let a = ctx.accounts;
    require!(a.vault.status == VaultStatus::WindingDown, CoattailError::NoPendingWithdrawal);
    let now = Clock::get()?.unix_timestamp;
    require!(now >= a.vault.caller_unlock_ts, CoattailError::NoticePeriodActive);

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
    let asset = phoenix::view_asset(&p, a.vault.phoenix.asset_id)?;
    require!(asset.base_lots == 0, CoattailError::PositionOpen);

    a.vault.status = VaultStatus::Closed;
    emit!(VaultClosed { vault: a.vault.key() });
    Ok(())
}
