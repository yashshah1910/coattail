use anchor_lang::prelude::*;
use anchor_spl::token::{Token, TokenAccount};

use crate::errors::CoattailError;
use crate::math;
use crate::phoenix::{
    self, EmberAccounts, PhoenixAccounts, EMBER_PROGRAM_ID, HAWKEYE_PROGRAM_ID,
    PHOENIX_GLOBAL_CONFIG, PHOENIX_LOG_AUTHORITY, PHOENIX_PROGRAM_ID,
};
use crate::state::Vault;

/// Accounts needed to move money between the vault and Phoenix and to price the vault.
/// Keys are checked against the vault in `Rails::check`.
#[derive(Accounts)]
pub struct Rails<'info> {
    #[account(mut)]
    pub vault_usdc: Box<Account<'info, TokenAccount>>,
    #[account(mut)]
    pub vault_phusd: Box<Account<'info, TokenAccount>>,
    /// CHECK: key checked against the vault.
    pub usdc_mint: UncheckedAccount<'info>,
    /// CHECK: key checked against the vault; Ember mints and burns it.
    #[account(mut)]
    pub phusd_mint: UncheckedAccount<'info>,
    /// CHECK: fixed program id.
    #[account(address = EMBER_PROGRAM_ID)]
    pub ember_program: UncheckedAccount<'info>,
    /// CHECK: key checked against the vault.
    pub ember_state: UncheckedAccount<'info>,
    /// CHECK: key checked against the vault.
    #[account(mut)]
    pub ember_vault: UncheckedAccount<'info>,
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
    /// CHECK: key checked against the vault.
    #[account(mut)]
    pub trader_account: UncheckedAccount<'info>,
    /// CHECK: key checked against the vault.
    #[account(mut)]
    pub perp_asset_map: UncheckedAccount<'info>,
    /// CHECK: key checked against the vault.
    #[account(mut)]
    pub global_vault: UncheckedAccount<'info>,
    /// CHECK: key checked against the vault.
    #[account(mut)]
    pub withdraw_queue: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    /// CHECK: the instructions sysvar, read to make sure nothing earlier in the transaction moved the mark.
    #[account(address = crate::phoenix::INSTRUCTIONS_SYSVAR @ CoattailError::NotAlone)]
    pub instructions: UncheckedAccount<'info>,
}

impl<'info> Rails<'info> {
    pub fn check(&self, v: &Vault) -> Result<()> {
        let ok = self.vault_usdc.key() == v.vault_usdc
            && self.vault_phusd.key() == v.vault_phusd
            && self.usdc_mint.key() == v.usdc_mint
            && self.phusd_mint.key() == v.phoenix.phusd_mint
            && self.ember_state.key() == v.phoenix.ember_state
            && self.ember_vault.key() == v.phoenix.ember_vault
            && self.trader_account.key() == v.trader_account
            && self.perp_asset_map.key() == v.phoenix.perp_asset_map
            && self.global_vault.key() == v.phoenix.global_vault
            && self.withdraw_queue.key() == v.phoenix.withdraw_queue;
        require!(ok, CoattailError::PhoenixDataError);
        Ok(())
    }

    pub fn phoenix<'a>(
        &'a self,
        authority: &'a AccountInfo<'info>,
        gti: &'a [AccountInfo<'info>],
        atb: &'a [AccountInfo<'info>],
    ) -> PhoenixAccounts<'a, 'info> {
        PhoenixAccounts {
            phoenix_program: self.phoenix_program.as_ref(),
            log_authority: self.log_authority.as_ref(),
            global_config: self.global_config.as_ref(),
            hawkeye_program: self.hawkeye_program.as_ref(),
            authority,
            trader_account: self.trader_account.as_ref(),
            perp_asset_map: self.perp_asset_map.as_ref(),
            gti,
            atb,
        }
    }

    pub fn ember(&self) -> EmberAccounts<'_, 'info> {
        EmberAccounts {
            ember_program: self.ember_program.as_ref(),
            ember_state: self.ember_state.as_ref(),
            usdc_mint: self.usdc_mint.as_ref(),
            phusd_mint: self.phusd_mint.as_ref(),
            vault_usdc: self.vault_usdc.to_account_info_ref(),
            vault_phusd: self.vault_phusd.to_account_info_ref(),
            ember_vault: self.ember_vault.as_ref(),
            token_program: self.token_program.as_ref(),
        }
    }
}

/// Small helper so boxed token accounts can lend out `&AccountInfo` with the right lifetime.
pub trait InfoRef<'info> {
    fn to_account_info_ref(&self) -> &AccountInfo<'info>;
}

impl<'info> InfoRef<'info> for Box<Account<'info, TokenAccount>> {
    fn to_account_info_ref(&self) -> &AccountInfo<'info> {
        self.as_ref().as_ref()
    }
}

/// Smallest deposit the program accepts (1 USDC). Stops dust deposits from inflating the share
/// price or re-arming Phoenix's deposit cooldown for everyone in the vault.
pub const MIN_DEPOSIT: u64 = 1_000_000;

/// Move any USDC or PhUSD sitting in the vault's token accounts (for example a donation, or a
/// withdrawal fee kept back) into its Phoenix trader account, so every unit of value can be paid out.
pub fn sweep_idle<'info>(
    vault: &Account<'info, Vault>,
    rails: &mut Rails<'info>,
    gti: &[AccountInfo<'info>],
    atb: &[AccountInfo<'info>],
) -> Result<()> {
    let authority = vault.to_account_info();
    let seeds: &[&[u8]] = crate::vault_seeds!(vault);
    let usdc = rails.vault_usdc.amount;
    if usdc > 0 {
        phoenix::ember_deposit(&rails.ember(), &authority, usdc, &[seeds])?;
        rails.vault_usdc.reload()?;
        rails.vault_phusd.reload()?;
    }
    let phusd = rails.vault_phusd.amount;
    if phusd > 0 {
        phoenix::deposit_funds(
            &rails.phoenix(&authority, gti, atb),
            rails.vault_phusd.to_account_info_ref(),
            rails.global_vault.as_ref(),
            rails.token_program.as_ref(),
            phusd,
            &[seeds],
        )?;
        rails.vault_phusd.reload()?;
    }
    Ok(())
}

/// Vault value in micro-USDC: Phoenix equity plus any idle USDC/PhUSD held by the vault.
pub fn vault_nav(margin: &phoenix::Margin, idle_usdc: u64, idle_phusd: u64) -> Result<u64> {
    let total = margin.equity() + idle_usdc as i128 + idle_phusd as i128;
    if total <= 0 {
        return Ok(0);
    }
    u64::try_from(total).map_err(|_| error!(CoattailError::MathError))
}

/// Pay the caller's profit share (as new caller shares) if NAV per share is above the high-water mark.
/// Returns the updated total share count.
pub fn crystallize_fee(vault: &mut Vault, vault_key: Pubkey, nav: u64, total_shares: u64) -> Result<u64> {
    let (fee_shares, new_mark) = math::performance_fee(
        nav,
        total_shares,
        vault.high_water_mark,
        vault.mandate.profit_share_bps,
    )
    .ok_or(error!(CoattailError::MathError))?;
    vault.high_water_mark = new_mark;
    if fee_shares > 0 {
        vault.caller_shares = vault
            .caller_shares
            .checked_add(fee_shares)
            .ok_or(error!(CoattailError::MathError))?;
        emit!(ProfitSharePaid { vault: vault_key, fee_shares, high_water_mark: new_mark });
    }
    total_shares.checked_add(fee_shares).ok_or(error!(CoattailError::MathError))
}

/// Signer seeds for the vault PDA.
#[macro_export]
macro_rules! vault_seeds {
    ($vault:expr) => {
        &[
            $crate::state::VAULT_SEED,
            $vault.caller.as_ref(),
            &$vault.vault_id.to_le_bytes(),
            &[$vault.bump],
        ]
    };
}

#[event]
pub struct ProfitSharePaid {
    pub vault: Pubkey,
    pub fee_shares: u64,
    pub high_water_mark: u128,
}

#[event]
pub struct Deposited {
    pub vault: Pubkey,
    pub owner: Pubkey,
    pub is_caller: bool,
    pub amount: u64,
    pub shares: u64,
    pub nav_before: u64,
    pub total_shares_after: u64,
}

#[event]
pub struct Withdrawn {
    pub vault: Pubkey,
    pub owner: Pubkey,
    pub is_caller: bool,
    pub shares: u64,
    pub amount: u64,
    pub nav_before: u64,
    pub total_shares_after: u64,
}

#[event]
pub struct StopSet {
    pub vault: Pubkey,
    /// 0 = stop removed.
    pub trigger_price_ticks: u64,
    pub below: bool,
}

#[event]
pub struct StopTriggered {
    pub vault: Pubkey,
    pub trigger_price_ticks: u64,
    pub mark_price_ticks: u64,
    pub filled_base_lots: u64,
    pub position_base_lots: i64,
    pub equity: i64,
    /// Whoever sent the transaction.
    pub keeper: Pubkey,
}

#[event]
pub struct Traded {
    pub vault: Pubkey,
    pub side: u8,
    pub requested_base_lots: u64,
    pub filled_base_lots: u64,
    pub filled_quote_lots: u64,
    pub limit_price_ticks: u64,
    pub mark_price_ticks: u64,
    pub position_base_lots: i64,
    pub equity: i64,
}
