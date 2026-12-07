//! Test-only program, never deployed: forwards one instruction to `target` with the remaining
//! accounts. The integration tests use it to show that Coattail refuses a `trade` called from
//! another program (which could move Phoenix's mark first, inside the same instruction).
use anchor_lang::prelude::*;
use anchor_lang::solana_program::instruction::{AccountMeta, Instruction};
use anchor_lang::solana_program::program::invoke;

declare_id!("BzRdy9Ls9Dpp2H7Qtm2Ek3AYP1kg1ijb4mFqMT49XhaW");

#[program]
pub mod cpi_probe {
    use super::*;

    pub fn forward<'info>(ctx: Context<'info, Forward<'info>>, data: Vec<u8>) -> Result<()> {
        let metas = ctx
            .remaining_accounts
            .iter()
            .map(|a| AccountMeta { pubkey: *a.key, is_signer: a.is_signer, is_writable: a.is_writable })
            .collect();
        let mut infos = ctx.remaining_accounts.to_vec();
        infos.push(ctx.accounts.target.to_account_info());
        invoke(&Instruction { program_id: ctx.accounts.target.key(), accounts: metas, data }, &infos)?;
        Ok(())
    }
}

#[derive(Accounts)]
pub struct Forward<'info> {
    /// CHECK: the program to call; this probe exists only for tests.
    pub target: UncheckedAccount<'info>,
}
