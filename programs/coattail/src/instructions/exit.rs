use anchor_lang::prelude::*;

use crate::errors::CoattailError;
use crate::state::*;

#[derive(Accounts)]
pub struct CallerOnly<'info> {
    pub caller: Signer<'info>,
    #[account(mut, has_one = caller @ CoattailError::NotCaller)]
    pub vault: Box<Account<'info, Vault>>,
}

#[event]
pub struct ExitRequested {
    pub vault: Pubkey,
    pub unlock_ts: i64,
}

#[event]
pub struct ExitCancelled {
    pub vault: Pubkey,
}

pub fn request(ctx: Context<CallerOnly>) -> Result<()> {
    let v = &mut ctx.accounts.vault;
    require!(v.status != VaultStatus::Closed, CoattailError::VaultClosed);
    let now = Clock::get()?.unix_timestamp;
    v.status = VaultStatus::WindingDown;
    v.caller_unlock_ts = now
        .checked_add(v.mandate.caller_notice_secs)
        .ok_or(error!(CoattailError::MathError))?;
    emit!(ExitRequested { vault: v.key(), unlock_ts: v.caller_unlock_ts });
    Ok(())
}

pub fn cancel(ctx: Context<CallerOnly>) -> Result<()> {
    let v = &mut ctx.accounts.vault;
    require!(v.status == VaultStatus::WindingDown, CoattailError::NoPendingWithdrawal);
    v.status = VaultStatus::Active;
    v.caller_unlock_ts = 0;
    emit!(ExitCancelled { vault: v.key() });
    Ok(())
}
