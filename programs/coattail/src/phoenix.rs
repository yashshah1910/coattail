//! Minimal hand-encoded CPI layer for Phoenix perps ("Eternal"), Ember (USDC <-> PhUSD wrapper)
//! and Hawkeye (Phoenix's read-only margin views).
//!
//! Layouts follow Ellipsis Labs' public `rise` SDK (MIT). Only the handful of instructions the
//! vault needs are encoded here, which keeps the program free of SDK version churn.

use anchor_lang::prelude::*;
use anchor_lang::solana_program::instruction::{AccountMeta, Instruction};
use anchor_lang::solana_program::program::{get_return_data, invoke_signed};

use crate::errors::CoattailError;

pub const PHOENIX_PROGRAM_ID: Pubkey = pubkey!("EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih");
pub const PHOENIX_LOG_AUTHORITY: Pubkey = pubkey!("GdxfTLSsdSY37G6fZoYtdGDSfgFnbT2EmRpuePZxWShS");
pub const PHOENIX_GLOBAL_CONFIG: Pubkey = pubkey!("2zskx2iyCvb6Stg7RBZkt1f6MrF4dpYtMG3yMvKwqtUZ");
pub const HAWKEYE_PROGRAM_ID: Pubkey = pubkey!("RiSeVw3ZjNfsaXPRb4mgaqYaEEt41pNNJoDvVh7pgQj");
pub const EMBER_PROGRAM_ID: Pubkey = pubkey!("EMBERpYNE6ehWmXymZZS2skiFmCa9V5dp14e1iduM5qy");
/// Phoenix Flight, the builder-code layer: wraps a Phoenix order and charges the builder's fee on top.
pub const FLIGHT_PROGRAM_ID: Pubkey = pubkey!("F1ightu9cujFYo34k9CabifLrJT8qzfDVM2Q7BqhJn2W");
/// Flight's global state: PDA [PHOENIX_PROGRAM_ID, "global_state"] of the Flight program.
pub const FLIGHT_GLOBAL_STATE: Pubkey = pubkey!("8nccjm9jfLCCLvwEsuWy9N6Afanv32FkCBSvryuZeQc5");

/// Coattail's Flight builder. Fixed in the program so a caller can't route the builder fee to
/// themselves and earn by churning the vault. Builder state: PDA [PHOENIX_PROGRAM_ID, builder,
/// "builder_state"] of the Flight program.
#[cfg(not(feature = "test-builder"))]
pub const COATTAIL_BUILDER: Pubkey = pubkey!("J3uSrLcbpHi8CKqyi2vhnNcsCeU4JD6JdBy5RzTsWMqR");
#[cfg(not(feature = "test-builder"))]
pub const COATTAIL_BUILDER_STATE: Pubkey = pubkey!("AjFyPKRSDtFzgHSwKraq8sovjjXwbFjnyRrWzcW2omSv");
/// Integration tests register a builder whose key comes from a fixed, public seed ([7; 32]).
#[cfg(feature = "test-builder")]
pub const COATTAIL_BUILDER: Pubkey = pubkey!("GmaDrppBC7P5ARKV8g3djiwP89vz1jLK23V2GBjuAEGB");
#[cfg(feature = "test-builder")]
pub const COATTAIL_BUILDER_STATE: Pubkey = pubkey!("3PR21VkRmqNx8kGH482d7SmBsbdyS5V1AeyQnUUvWEKi");

// Instruction discriminators: sha256("global:<name>")[..8]
const DEPOSIT_FUNDS: [u8; 8] = [202, 39, 52, 211, 53, 20, 250, 88];
const WITHDRAW_FUNDS: [u8; 8] = [241, 36, 29, 111, 208, 31, 104, 217];
const PLACE_MARKET_ORDER: [u8; 8] = [90, 118, 192, 252, 192, 99, 39, 145];
const EMBER_DEPOSIT: [u8; 8] = [242, 35, 198, 137, 82, 225, 242, 182];
const EMBER_WITHDRAW: [u8; 8] = [183, 18, 70, 156, 148, 109, 161, 34];
const VIEW_MARGIN: [u8; 8] = [178, 10, 124, 173, 236, 210, 117, 6];
const VIEW_MARGIN_FOR_ASSET: [u8; 8] = [32, 18, 175, 254, 161, 237, 77, 155];
const FLIGHT_PROXY_INSTRUCTION: [u8; 8] = [24, 154, 56, 104, 106, 8, 35, 7];

pub const SIDE_BID: u8 = 0;
pub const SIDE_ASK: u8 = 1;
const ORDER_PACKET_IOC: u8 = 2;
const SELF_TRADE_CANCEL_PROVIDE: u8 = 1;
const ORDER_FLAG_REDUCE_ONLY: u8 = 128;

/// Phoenix trader account for an authority: PDA ["trader", authority, [pda_index, subaccount_index]].
pub fn trader_account_address(authority: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[b"trader", authority.as_ref(), &[0u8, 0u8]], &PHOENIX_PROGRAM_ID).0
}

/// Account discriminator of a Phoenix orderbook: sha256("account:orderbook")[..8].
const ORDERBOOK_DISCRIMINATOR: [u8; 8] = [65, 1, 40, 241, 166, 14, 86, 188];
/// Offset of `asset_id: u32` in the orderbook header.
const ORDERBOOK_ASSET_ID_OFFSET: usize = 32;

/// The vault's market must be a real Phoenix orderbook for `asset_id`, and `spline` must be its
/// spline collection. Otherwise the price band and leverage cap would read a different market
/// than the one orders go to.
pub fn validate_market(market: &AccountInfo, spline: &AccountInfo, asset_id: u32) -> Result<()> {
    require_keys_eq!(*market.owner, PHOENIX_PROGRAM_ID, CoattailError::MarketNotAllowed);
    let data = market.try_borrow_data()?;
    require!(data.len() >= ORDERBOOK_ASSET_ID_OFFSET + 4, CoattailError::MarketNotAllowed);
    require!(data[..8] == ORDERBOOK_DISCRIMINATOR, CoattailError::MarketNotAllowed);
    require!(read_u32(&data, ORDERBOOK_ASSET_ID_OFFSET) == asset_id, CoattailError::MarketNotAllowed);
    let (expected_spline, _) = Pubkey::find_program_address(&[b"spline", market.key.as_ref()], &PHOENIX_PROGRAM_ID);
    require_keys_eq!(*spline.key, expected_spline, CoattailError::MarketNotAllowed);
    Ok(())
}

/// Offset of `tick_size: u64` (quote lots per base lot per tick) in the orderbook header.
const ORDERBOOK_TICK_SIZE_OFFSET: usize = 56;
/// Running total of taker fees the market has collected (after the tick size, two 16-byte
/// sequence numbers and the default fee rates).
const ORDERBOOK_TOTAL_TAKER_FEES_OFFSET: usize = 112;

/// Tick size of the vault's market, read from the orderbook header after re-checking that the
/// header is still the layout this program was written for (discriminator and asset id), so a
/// Phoenix layout change makes trades fail instead of mis-measuring costs.
/// Taker fees the market has collected so far; the change across one order is that order's fee.
pub fn orderbook_taker_fees(market: &AccountInfo) -> Result<u64> {
    let data = market.try_borrow_data()?;
    require!(data.len() >= ORDERBOOK_TOTAL_TAKER_FEES_OFFSET + 8, CoattailError::PhoenixDataError);
    require!(data[..8] == ORDERBOOK_DISCRIMINATOR, CoattailError::PhoenixDataError);
    Ok(read_u64(&data, ORDERBOOK_TOTAL_TAKER_FEES_OFFSET))
}

pub fn orderbook_tick_size(market: &AccountInfo, asset_id: u32) -> Result<u64> {
    let data = market.try_borrow_data()?;
    require!(data.len() >= ORDERBOOK_TICK_SIZE_OFFSET + 8, CoattailError::PhoenixDataError);
    require!(data[..8] == ORDERBOOK_DISCRIMINATOR, CoattailError::PhoenixDataError);
    require!(read_u32(&data, ORDERBOOK_ASSET_ID_OFFSET) == asset_id, CoattailError::PhoenixDataError);
    let tick = read_u64(&data, ORDERBOOK_TICK_SIZE_OFFSET);
    require!(tick > 0, CoattailError::PhoenixDataError);
    Ok(tick)
}

/// Offsets in Phoenix's GlobalConfiguration account (after the 8-byte discriminant, account key and
/// 256-byte authority set).
const GC_CANONICAL_MINT: usize = 296;
const GC_GLOBAL_VAULT: usize = 328;
const GC_PERP_ASSET_MAP: usize = 360;
const GC_WITHDRAW_QUEUE: usize = 472;

/// The vault's PhUSD mint, global vault, perp asset map and withdrawal queue must be the ones
/// Phoenix's global configuration names, and its Ember accounts must be Ember's own PDAs.
pub fn validate_config(global_config: &AccountInfo, c: &crate::state::PhoenixConfig) -> Result<()> {
    let data = global_config.try_borrow_data()?;
    require!(data.len() >= GC_WITHDRAW_QUEUE + 32, CoattailError::PhoenixDataError);
    let key = |o: usize| Pubkey::new_from_array(data[o..o + 32].try_into().unwrap());
    require_keys_eq!(c.phusd_mint, key(GC_CANONICAL_MINT), CoattailError::PhoenixDataError);
    require_keys_eq!(c.global_vault, key(GC_GLOBAL_VAULT), CoattailError::PhoenixDataError);
    require_keys_eq!(c.perp_asset_map, key(GC_PERP_ASSET_MAP), CoattailError::PhoenixDataError);
    require_keys_eq!(c.withdraw_queue, key(GC_WITHDRAW_QUEUE), CoattailError::PhoenixDataError);
    let (ember_state, _) = Pubkey::find_program_address(&[PHOENIX_PROGRAM_ID.as_ref(), b"state"], &EMBER_PROGRAM_ID);
    let (ember_vault, _) = Pubkey::find_program_address(&[PHOENIX_PROGRAM_ID.as_ref(), b"vault"], &EMBER_PROGRAM_ID);
    require_keys_eq!(c.ember_state, ember_state, CoattailError::PhoenixDataError);
    require_keys_eq!(c.ember_vault, ember_vault, CoattailError::PhoenixDataError);
    Ok(())
}

const GC_GTI_HEADER: usize = 392;
const GC_ATB_HEADER: usize = 424;

/// The first GlobalTraderIndex and ActiveTraderBuffer accounts must be the headers Phoenix's global
/// configuration names, so the margin and price views read the exchange's real trader state.
pub fn check_arena_headers(global_config: &AccountInfo, gti: &[AccountInfo], atb: &[AccountInfo]) -> Result<()> {
    require_keys_eq!(*global_config.key, PHOENIX_GLOBAL_CONFIG, CoattailError::PhoenixDataError);
    let data = global_config.try_borrow_data()?;
    require!(data.len() >= GC_ATB_HEADER + 32, CoattailError::PhoenixDataError);
    let gti_header = Pubkey::new_from_array(data[GC_GTI_HEADER..GC_GTI_HEADER + 32].try_into().unwrap());
    let atb_header = Pubkey::new_from_array(data[GC_ATB_HEADER..GC_ATB_HEADER + 32].try_into().unwrap());
    require_keys_eq!(*gti[0].key, gti_header, CoattailError::PhoenixDataError);
    require_keys_eq!(*atb[0].key, atb_header, CoattailError::PhoenixDataError);
    Ok(())
}

const TRANSACTION_LEVEL_STACK_HEIGHT: usize = 1;
pub const INSTRUCTIONS_SYSVAR: Pubkey = pubkey!("Sysvar1nstructions1111111111111111111111111");
const COMPUTE_BUDGET_PROGRAM: Pubkey = pubkey!("ComputeBudget111111111111111111111111111111");

const ASSOCIATED_TOKEN_PROGRAM: Pubkey = pubkey!("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");

/// The cost cap measures fills against the mark read just before the order. Nothing earlier in the
/// transaction may be able to move that mark, so only compute-budget instructions may come before a
/// trade: any other program, Coattail included (another vault's trade), could reach Phoenix. Earlier
/// transactions in the same block or bundle are outside what one transaction can check.
pub fn require_trade_runs_alone(ix_sysvar: &AccountInfo) -> Result<()> {
    require_runs_alone(ix_sysvar, &[COMPUTE_BUDGET_PROGRAM], CoattailError::TradeNotAlone)
}

/// Deposits and withdrawals are priced at Phoenix's mark. Something earlier in the same transaction
/// could move that mark (deposit cheap, move it back, withdraw dear), so only compute-budget and
/// token-account setup, which can't reach Phoenix, may come first. Two Coattail instructions in one
/// transaction are refused too.
pub fn require_cash_flow_runs_alone(ix_sysvar: &AccountInfo) -> Result<()> {
    require_runs_alone(ix_sysvar, &[COMPUTE_BUDGET_PROGRAM, ASSOCIATED_TOKEN_PROGRAM], CoattailError::NotAlone)
}

fn require_runs_alone(ix_sysvar: &AccountInfo, allowed_before: &[Pubkey], err: CoattailError) -> Result<()> {
    let check = |ok: bool| -> Result<()> { if ok { Ok(()) } else { Err(err.into()) } };
    check(*ix_sysvar.key == INSTRUCTIONS_SYSVAR)?;
    let d = ix_sysvar.try_borrow_data()?;
    check(d.len() >= 4)?;
    let u16_at = |o: usize| -> Result<usize> {
        check(o + 2 <= d.len())?;
        Ok(u16::from_le_bytes([d[o], d[o + 1]]) as usize)
    };
    // It must be the transaction's own instruction, not called from another program: a wrapper could
    // move the mark and then call Coattail inside one instruction, which the loop below can't see.
    check(anchor_lang::solana_program::instruction::get_stack_height() == TRANSACTION_LEVEL_STACK_HEIGHT)?;
    // Layout: u16 count, u16 offsets[count], instructions..., and the current index in the last 2 bytes.
    let current = u16_at(d.len() - 2)?;
    let program_of = |i: usize| -> Result<Pubkey> {
        let start = u16_at(2 + 2 * i)?;
        let accounts = u16_at(start)?;
        let at = start + 2 + 33 * accounts;
        check(at + 32 <= d.len())?;
        Ok(Pubkey::new_from_array(d[at..at + 32].try_into().unwrap()))
    };
    check(program_of(current)? == crate::ID)?;
    for i in 0..current {
        check(allowed_before.contains(&program_of(i)?))?;
    }
    Ok(())
}

/// Accounts shared by every Phoenix call the vault makes.
pub struct PhoenixAccounts<'a, 'info> {
    pub phoenix_program: &'a AccountInfo<'info>,
    pub log_authority: &'a AccountInfo<'info>,
    pub global_config: &'a AccountInfo<'info>,
    pub hawkeye_program: &'a AccountInfo<'info>,
    /// The vault PDA, which is the Phoenix trader authority.
    pub authority: &'a AccountInfo<'info>,
    pub trader_account: &'a AccountInfo<'info>,
    pub perp_asset_map: &'a AccountInfo<'info>,
    pub gti: &'a [AccountInfo<'info>],
    pub atb: &'a [AccountInfo<'info>],
}

/// Optional Flight route for an order: Coattail's builder collects its fee on the vault's fills.
/// Remaining accounts after the arenas: [flight program, global state, builder, builder trader
/// account, builder state]. Without them the order goes straight to Phoenix, so trading (and above
/// all closing) never depends on Flight.
pub struct FlightAccounts<'a, 'info> {
    pub program: &'a AccountInfo<'info>,
    pub global_state: &'a AccountInfo<'info>,
    pub builder: &'a AccountInfo<'info>,
    pub builder_trader_account: &'a AccountInfo<'info>,
    pub builder_state: &'a AccountInfo<'info>,
}

pub const FLIGHT_ACCOUNT_COUNT: usize = 5;
/// The fee Coattail's builder is registered with on Flight, in bps.
pub const COATTAIL_BUILDER_FEE_BPS: u64 = 2;

/// Reads the Flight route from the accounts left after the arenas, if there is one.
pub fn flight_accounts<'a, 'info>(rest: &'a [AccountInfo<'info>]) -> Result<Option<FlightAccounts<'a, 'info>>> {
    if rest.is_empty() {
        return Ok(None);
    }
    let [program, global_state, builder, builder_trader_account, builder_state] = rest else {
        return err!(CoattailError::InvalidFlightRoute);
    };
    // The vault PDA signs this CPI, so it must go to Flight and only with Coattail's builder; Flight
    // checks that the builder trader account belongs to that builder.
    require_keys_eq!(*program.key, FLIGHT_PROGRAM_ID, CoattailError::InvalidFlightRoute);
    require_keys_eq!(*global_state.key, FLIGHT_GLOBAL_STATE, CoattailError::InvalidFlightRoute);
    require_keys_eq!(*builder.key, COATTAIL_BUILDER, CoattailError::InvalidFlightRoute);
    require_keys_eq!(*builder_state.key, COATTAIL_BUILDER_STATE, CoattailError::InvalidFlightRoute);
    require_keys_eq!(*builder_trader_account.owner, PHOENIX_PROGRAM_ID, CoattailError::InvalidFlightRoute);
    Ok(Some(FlightAccounts { program, global_state, builder, builder_trader_account, builder_state }))
}

/// Split remaining accounts into the GlobalTraderIndex and ActiveTraderBuffer lists.
pub fn split_arenas<'a, 'info>(
    rem: &'a [AccountInfo<'info>],
    gti_count: u8,
    atb_count: u8,
) -> Result<(&'a [AccountInfo<'info>], &'a [AccountInfo<'info>], &'a [AccountInfo<'info>])> {
    let (g, a) = (gti_count as usize, atb_count as usize);
    require!(g > 0 && a > 0 && rem.len() >= g + a, CoattailError::PhoenixDataError);
    // Arena accounts feed Phoenix's margin and price views, so only Phoenix's own accounts are taken.
    for acc in &rem[..g + a] {
        require_keys_eq!(*acc.owner, PHOENIX_PROGRAM_ID, CoattailError::PhoenixDataError);
    }
    Ok((&rem[..g], &rem[g..g + a], &rem[g + a..]))
}

struct Cpi<'info> {
    metas: Vec<AccountMeta>,
    infos: Vec<AccountInfo<'info>>,
}

impl<'info> Cpi<'info> {
    fn new() -> Self {
        Self { metas: Vec::with_capacity(16), infos: Vec::with_capacity(16) }
    }
    fn ro(&mut self, a: &AccountInfo<'info>) -> &mut Self {
        self.metas.push(AccountMeta::new_readonly(*a.key, false));
        self.infos.push(a.clone());
        self
    }
    fn w(&mut self, a: &AccountInfo<'info>) -> &mut Self {
        self.metas.push(AccountMeta::new(*a.key, false));
        self.infos.push(a.clone());
        self
    }
    fn ro_signer(&mut self, a: &AccountInfo<'info>) -> &mut Self {
        self.metas.push(AccountMeta::new_readonly(*a.key, true));
        self.infos.push(a.clone());
        self
    }
    #[allow(dead_code)]
    fn w_signer(&mut self, a: &AccountInfo<'info>) -> &mut Self {
        self.metas.push(AccountMeta::new(*a.key, true));
        self.infos.push(a.clone());
        self
    }
    fn invoke(
        mut self,
        program: &AccountInfo<'info>,
        data: Vec<u8>,
        seeds: &[&[&[u8]]],
    ) -> Result<()> {
        self.infos.push(program.clone());
        let ix = Instruction { program_id: *program.key, accounts: self.metas, data };
        invoke_signed(&ix, &self.infos, seeds).map_err(Into::into)
    }
}

fn put_opt_u64(d: &mut Vec<u8>, v: Option<u64>) {
    match v {
        Some(x) => {
            d.push(1);
            d.extend_from_slice(&x.to_le_bytes());
        }
        None => d.push(0),
    }
}

pub struct EmberAccounts<'a, 'info> {
    pub ember_program: &'a AccountInfo<'info>,
    pub ember_state: &'a AccountInfo<'info>,
    pub usdc_mint: &'a AccountInfo<'info>,
    pub phusd_mint: &'a AccountInfo<'info>,
    pub vault_usdc: &'a AccountInfo<'info>,
    pub vault_phusd: &'a AccountInfo<'info>,
    pub ember_vault: &'a AccountInfo<'info>,
    pub token_program: &'a AccountInfo<'info>,
}

fn ember_cpi<'info>(e: &EmberAccounts<'_, 'info>, authority: &AccountInfo<'info>) -> Cpi<'info> {
    let mut c = Cpi::new();
    c.ro_signer(authority)
        .ro(e.ember_state)
        .ro(e.usdc_mint)
        .w(e.phusd_mint)
        .w(e.vault_usdc)
        .w(e.vault_phusd)
        .w(e.ember_vault)
        .ro(e.token_program);
    c
}

/// Wrap USDC held by the vault into PhUSD (1:1).
pub fn ember_deposit<'info>(
    e: &EmberAccounts<'_, 'info>,
    authority: &AccountInfo<'info>,
    amount: u64,
    seeds: &[&[&[u8]]],
) -> Result<()> {
    let mut d = EMBER_DEPOSIT.to_vec();
    d.extend_from_slice(&amount.to_le_bytes());
    ember_cpi(e, authority).invoke(e.ember_program, d, seeds)
}

/// Unwrap PhUSD held by the vault back into USDC (1:1).
pub fn ember_withdraw<'info>(
    e: &EmberAccounts<'_, 'info>,
    authority: &AccountInfo<'info>,
    amount: u64,
    seeds: &[&[&[u8]]],
) -> Result<()> {
    let mut d = EMBER_WITHDRAW.to_vec();
    put_opt_u64(&mut d, Some(amount));
    ember_cpi(e, authority).invoke(e.ember_program, d, seeds)
}

/// Move PhUSD from the vault's token account into its Phoenix trader account.
pub fn deposit_funds<'info>(
    p: &PhoenixAccounts<'_, 'info>,
    vault_phusd: &AccountInfo<'info>,
    global_vault: &AccountInfo<'info>,
    token_program: &AccountInfo<'info>,
    amount: u64,
    seeds: &[&[&[u8]]],
) -> Result<()> {
    let mut d = DEPOSIT_FUNDS.to_vec();
    d.extend_from_slice(&amount.to_le_bytes());
    let mut c = Cpi::new();
    c.ro(p.phoenix_program)
        .ro(p.log_authority)
        .w(p.global_config)
        .ro_signer(p.authority)
        .w(vault_phusd)
        .w(p.trader_account)
        .w(global_vault)
        .ro(token_program);
    for a in p.gti.iter().chain(p.atb.iter()) {
        c.w(a);
    }
    c.invoke(p.phoenix_program, d, seeds)
}

/// Move PhUSD collateral out of the Phoenix trader account into the vault's PhUSD token account.
pub fn withdraw_funds<'info>(
    p: &PhoenixAccounts<'_, 'info>,
    global_vault: &AccountInfo<'info>,
    vault_phusd: &AccountInfo<'info>,
    token_program: &AccountInfo<'info>,
    withdraw_queue: &AccountInfo<'info>,
    amount: u64,
    seeds: &[&[&[u8]]],
) -> Result<()> {
    let mut d = WITHDRAW_FUNDS.to_vec();
    d.extend_from_slice(&amount.to_le_bytes());
    let mut c = Cpi::new();
    c.ro(p.phoenix_program)
        .ro(p.log_authority)
        .w(p.global_config)
        .ro_signer(p.authority)
        .w(p.trader_account)
        .w(p.perp_asset_map)
        .w(global_vault)
        .w(vault_phusd)
        .ro(token_program);
    for a in p.gti.iter().chain(p.atb.iter()) {
        c.w(a);
    }
    c.w(withdraw_queue);
    c.invoke(p.phoenix_program, d, seeds)
}

/// Result of an immediate-or-cancel order.
#[derive(Debug, Clone, Copy)]
pub struct Fill {
    pub base_lots: u64,
    pub quote_lots: u64,
}

/// Immediate-or-cancel order with a worst acceptable price. Never rests on the book.
#[allow(clippy::too_many_arguments)]
pub fn place_ioc<'info>(
    p: &PhoenixAccounts<'_, 'info>,
    orderbook: &AccountInfo<'info>,
    spline: &AccountInfo<'info>,
    side: u8,
    limit_ticks: u64,
    num_base_lots: u64,
    reduce_only: bool,
    client_order_id: u128,
    flight: Option<&FlightAccounts<'_, 'info>>,
    seeds: &[&[&[u8]]],
) -> Result<Option<Fill>> {
    let mut d = match flight {
        Some(_) => [FLIGHT_PROXY_INSTRUCTION.as_slice(), PLACE_MARKET_ORDER.as_slice()].concat(),
        None => PLACE_MARKET_ORDER.to_vec(),
    };
    d.push(ORDER_PACKET_IOC);
    d.push(side);
    put_opt_u64(&mut d, Some(limit_ticks));
    d.extend_from_slice(&num_base_lots.to_le_bytes());
    put_opt_u64(&mut d, None); // num_quote_lots
    d.extend_from_slice(&0u64.to_le_bytes()); // min_base_lots_to_fill
    d.extend_from_slice(&0u64.to_le_bytes()); // min_quote_lots_to_fill
    d.push(SELF_TRADE_CANCEL_PROVIDE);
    put_opt_u64(&mut d, None); // match_limit
    d.extend_from_slice(&client_order_id.to_le_bytes());
    put_opt_u64(&mut d, None); // last_valid_slot
    d.push(if reduce_only { ORDER_FLAG_REDUCE_ONLY } else { 0 });
    d.push(0); // cancel_existing

    let mut c = Cpi::new();
    // Through Flight: its six accounts, then the Phoenix order's accounts unchanged.
    if let Some(f) = flight {
        c.ro(f.global_state)
            .ro(p.phoenix_program)
            .ro(f.builder)
            .w(f.builder_trader_account)
            .ro(f.builder_state)
            .ro(p.authority);
    }
    c.ro(p.phoenix_program)
        .ro(p.log_authority)
        .w(p.global_config)
        .ro_signer(p.authority)
        .w(p.trader_account)
        .w(p.perp_asset_map);
    for a in p.gti.iter().chain(p.atb.iter()) {
        c.w(a);
    }
    c.w(orderbook).w(spline);
    match flight {
        Some(f) => {
            c.infos.push(p.phoenix_program.clone());
            c.invoke(f.program, d, seeds)?;
            // Flight moves its fee after the order, which replaces Phoenix's fill report; the caller
            // works the fill out from the position instead.
            return Ok(None);
        }
        None => c.invoke(p.phoenix_program, d, seeds)?,
    }

    // MatchingEngineCPIResponse: order_id (16) then six u64 counters.
    let (pid, rd) = get_return_data().ok_or(error!(CoattailError::PhoenixDataError))?;
    require_keys_eq!(pid, PHOENIX_PROGRAM_ID, CoattailError::PhoenixDataError);
    require!(rd.len() >= 64, CoattailError::PhoenixDataError);
    let q_in = read_u64(&rd, 16);
    let b_in = read_u64(&rd, 24);
    let q_out = read_u64(&rd, 32);
    let b_out = read_u64(&rd, 40);
    Ok(Some(Fill { base_lots: b_in.max(b_out), quote_lots: q_in.max(q_out) }))
}

/// Account-level margin view from Hawkeye.
#[derive(Debug, Clone, Copy)]
pub struct Margin {
    pub collateral: i64,
    pub withdrawable: u64,
    pub unrealized_pnl: i64,
    pub unsettled_funding: i64,
}

impl Margin {
    /// Account equity in micro-USD: settled collateral + unrealized PnL at mark + unsettled funding.
    pub fn equity(&self) -> i128 {
        self.collateral as i128 + self.unrealized_pnl as i128 + self.unsettled_funding as i128
    }
}

/// Per-market view from Hawkeye.
#[derive(Debug, Clone, Copy)]
pub struct AssetView {
    pub base_lots: i64,
    pub mark_price_ticks: u64,
    pub position_value: i64,
}

fn hawkeye_view<'info>(p: &PhoenixAccounts<'_, 'info>, data: Vec<u8>, expect_len: usize) -> Result<Vec<u8>> {
    let mut c = Cpi::new();
    c.ro(p.phoenix_program).ro(p.global_config);
    for a in p.gti.iter().chain(p.atb.iter()) {
        c.ro(a);
    }
    c.ro(p.perp_asset_map).ro(p.trader_account);
    c.invoke(p.hawkeye_program, data, &[])?;
    let (pid, rd) = get_return_data().ok_or(error!(CoattailError::PhoenixDataError))?;
    require_keys_eq!(pid, HAWKEYE_PROGRAM_ID, CoattailError::PhoenixDataError);
    require!(rd.len() == expect_len, CoattailError::PhoenixDataError);
    Ok(rd)
}

pub fn view_margin<'info>(p: &PhoenixAccounts<'_, 'info>) -> Result<Margin> {
    let rd = hawkeye_view(p, VIEW_MARGIN.to_vec(), 112)?;
    Ok(Margin {
        collateral: read_i64(&rd, 16),
        withdrawable: read_u64(&rd, 40),
        unrealized_pnl: read_i64(&rd, 88),
        unsettled_funding: read_i64(&rd, 104),
    })
}

pub fn view_asset<'info>(p: &PhoenixAccounts<'_, 'info>, asset_id: u32) -> Result<AssetView> {
    let mut d = VIEW_MARGIN_FOR_ASSET.to_vec();
    d.extend_from_slice(&asset_id.to_le_bytes());
    d.extend_from_slice(&[0u8; 4]);
    let rd = hawkeye_view(p, d, 128)?;
    require!(read_u32(&rd, 8) == asset_id, CoattailError::PhoenixDataError);
    Ok(AssetView {
        base_lots: read_i64(&rd, 24),
        mark_price_ticks: read_u64(&rd, 40),
        position_value: read_i64(&rd, 56),
    })
}

fn read_u64(b: &[u8], o: usize) -> u64 {
    u64::from_le_bytes(b[o..o + 8].try_into().unwrap())
}
fn read_i64(b: &[u8], o: usize) -> i64 {
    i64::from_le_bytes(b[o..o + 8].try_into().unwrap())
}
fn read_u32(b: &[u8], o: usize) -> u32 {
    u32::from_le_bytes(b[o..o + 4].try_into().unwrap())
}
