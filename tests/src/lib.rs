//! Helpers for Coattail integration tests. Instructions are encoded by hand (Anchor discriminator +
//! borsh args) so the tests exercise the exact bytes a client would send.

use std::str::FromStr;

use phoenix_rise_litesvm_test::{SdkLocalnetContext, parse_pubkey, parse_pubkeys};
use sha2::{Digest, Sha256};
use solana_instruction::{AccountMeta, Instruction};
use solana_pubkey::Pubkey;

pub const USDC: u64 = 1_000_000;

pub const PHOENIX: &str = "EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih";
pub const HAWKEYE: &str = "RiSeVw3ZjNfsaXPRb4mgaqYaEEt41pNNJoDvVh7pgQj";
pub const EMBER: &str = "EMBERpYNE6ehWmXymZZS2skiFmCa9V5dp14e1iduM5qy";
pub const TOKEN: &str = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
pub const ATA: &str = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
pub const SYSTEM: &str = "11111111111111111111111111111111";
pub const COMPUTE_BUDGET: &str = "ComputeBudget111111111111111111111111111111";
pub const FLIGHT: &str = "F1ightu9cujFYo34k9CabifLrJT8qzfDVM2Q7BqhJn2W";

/// The builder key the program is built with for tests (`--features test-builder`): a fixed,
/// public seed, so tests can register it as a Flight builder. Never used outside tests.
pub fn test_builder() -> solana_keypair::Keypair {
    solana_keypair::Keypair::new_from_array([7u8; 32])
}

pub fn flight_global_state() -> Pubkey {
    Pubkey::find_program_address(&[pk(PHOENIX).as_ref(), b"global_state"], &pk(FLIGHT)).0
}

pub fn flight_builder_state(builder: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[pk(PHOENIX).as_ref(), builder.as_ref(), b"builder_state"], &pk(FLIGHT)).0
}

/// Flight `register_builder`: the builder signs; fees accrue on its Phoenix trader account.
pub fn register_builder_ix(builder: Pubkey, builder_trader: Pubkey, fee_bps: u64) -> Instruction {
    let mut data = disc("register_builder").to_vec();
    data.push(0); // trader pda index
    data.push(0); // subaccount index (cross margin)
    data.extend_from_slice(&fee_bps.to_le_bytes());
    Instruction {
        program_id: pk(FLIGHT),
        accounts: vec![
            AccountMeta::new_readonly(flight_global_state(), false),
            AccountMeta::new_readonly(pk(PHOENIX), false),
            AccountMeta::new(builder, true),
            AccountMeta::new(builder_trader, false),
            AccountMeta::new(flight_builder_state(&builder), false),
            AccountMeta::new_readonly(pk(SYSTEM), false),
        ],
        data,
    }
}

/// The five accounts that route a vault order through Flight with `builder`.
pub fn flight_metas(builder: Pubkey, builder_trader: Pubkey) -> Vec<AccountMeta> {
    vec![
        AccountMeta::new_readonly(pk(FLIGHT), false),
        AccountMeta::new_readonly(flight_global_state(), false),
        AccountMeta::new_readonly(builder, false),
        AccountMeta::new(builder_trader, false),
        AccountMeta::new_readonly(flight_builder_state(&builder), false),
    ]
}

pub fn pk(s: &str) -> Pubkey {
    Pubkey::from_str(s).unwrap()
}

pub fn program_id() -> Pubkey {
    let raw = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../programs/coattail/src/lib.rs")).unwrap();
    let start = raw.find("declare_id!(\"").unwrap() + 13;
    pk(&raw[start..start + raw[start..].find('"').unwrap()])
}

fn disc(name: &str) -> [u8; 8] {
    let h = Sha256::digest(format!("global:{name}").as_bytes());
    h[..8].try_into().unwrap()
}

pub fn compute_budget(units: u32) -> Instruction {
    let mut data = vec![2u8];
    data.extend_from_slice(&units.to_le_bytes());
    Instruction { program_id: pk(COMPUTE_BUDGET), accounts: vec![], data }
}

pub fn ata_address(owner: &Pubkey, mint: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[owner.as_ref(), pk(TOKEN).as_ref(), mint.as_ref()], &pk(ATA)).0
}

pub fn create_ata_ix(payer: Pubkey, owner: Pubkey, mint: Pubkey) -> Instruction {
    Instruction {
        program_id: pk(ATA),
        accounts: vec![
            AccountMeta::new(payer, true),
            AccountMeta::new(ata_address(&owner, &mint), false),
            AccountMeta::new_readonly(owner, false),
            AccountMeta::new_readonly(mint, false),
            AccountMeta::new_readonly(pk(SYSTEM), false),
            AccountMeta::new_readonly(pk(TOKEN), false),
        ],
        data: vec![1], // CreateIdempotent
    }
}

/// SPL token account balance (amount is at byte 64).
pub fn token_balance(ctx: &SdkLocalnetContext, account: &Pubkey) -> u64 {
    let a = ctx.svm.get_account(account).expect("token account");
    u64::from_le_bytes(a.data[64..72].try_into().unwrap())
}

/// SPL mint supply (supply is at byte 36).
pub fn mint_supply(ctx: &SdkLocalnetContext, mint: &Pubkey) -> u64 {
    let a = ctx.svm.get_account(mint).expect("mint");
    u64::from_le_bytes(a.data[36..44].try_into().unwrap())
}

#[derive(Clone, Copy)]
pub struct Mandate {
    pub max_leverage_bps: u32,
    pub price_band_bps: u16,
    pub min_caller_stake_bps: u16,
    pub profit_share_bps: u16,
    pub caller_notice_secs: i64,
}

/// Everything a test needs to address one vault.
#[derive(Clone)]
pub struct VaultKeys {
    pub program: Pubkey,
    pub caller: Pubkey,
    pub vault: Pubkey,
    pub share_mint: Pubkey,
    pub vault_usdc: Pubkey,
    pub vault_phusd: Pubkey,
    pub trader: Pubkey,
    pub usdc_mint: Pubkey,
    pub phusd_mint: Pubkey,
    pub market: Pubkey,
    pub spline: Pubkey,
    pub asset_id: u32,
    pub perp_asset_map: Pubkey,
    pub global_vault: Pubkey,
    pub withdraw_queue: Pubkey,
    pub ember_state: Pubkey,
    pub ember_vault: Pubkey,
    pub global_config: Pubkey,
    pub log_authority: Pubkey,
    pub gti: Vec<Pubkey>,
    pub atb: Vec<Pubkey>,
}

impl VaultKeys {
    pub fn new(ctx: &SdkLocalnetContext, caller: Pubkey, vault_id: u64, symbol: &str) -> Self {
        let program = program_id();
        let (vault, _) = Pubkey::find_program_address(
            &[b"vault", caller.as_ref(), &vault_id.to_le_bytes()],
            &program,
        );
        let pda = |seed: &[u8]| Pubkey::find_program_address(&[seed, vault.as_ref()], &program).0;
        let a = &ctx.fixture.addresses;
        let m = ctx.market(symbol);
        let asset_id = ctx
            .metadata_unchecked()
            .unwrap()
            .get_market(symbol)
            .unwrap()
            .asset_id as u32;
        let trader = Pubkey::find_program_address(&[b"trader", vault.as_ref(), &[0, 0]], &pk(PHOENIX)).0;
        VaultKeys {
            program,
            caller,
            vault,
            share_mint: pda(b"shares"),
            vault_usdc: pda(b"vault_usdc"),
            vault_phusd: pda(b"vault_phusd"),
            trader,
            usdc_mint: ctx.fake_usdc_mint(),
            phusd_mint: ctx.phoenix_collateral_mint(),
            market: parse_pubkey(&m.orderbook).unwrap(),
            spline: parse_pubkey(&m.spline).unwrap(),
            asset_id,
            perp_asset_map: parse_pubkey(&a.perp_asset_map).unwrap(),
            global_vault: parse_pubkey(&a.global_vault).unwrap(),
            withdraw_queue: parse_pubkey(&a.withdraw_queue).unwrap(),
            ember_state: parse_pubkey(&a.ember_state).unwrap(),
            ember_vault: parse_pubkey(&a.ember_vault).unwrap(),
            global_config: parse_pubkey(&a.global_config).unwrap(),
            log_authority: parse_pubkey(&a.log_authority).unwrap(),
            gti: parse_pubkeys(&a.global_trader_index),
            atb: parse_pubkeys(&a.active_trader_buffer),
        }
    }

    /// Keys for a vault on mainnet (or a mainnet fork) trading SOL-PERP.
    pub fn mainnet_sol(caller: Pubkey, vault_id: u64) -> Self {
        let program = program_id();
        let (vault, _) = Pubkey::find_program_address(
            &[b"vault", caller.as_ref(), &vault_id.to_le_bytes()],
            &program,
        );
        let pda = |seed: &[u8]| Pubkey::find_program_address(&[seed, vault.as_ref()], &program).0;
        let trader = Pubkey::find_program_address(&[b"trader", vault.as_ref(), &[0, 0]], &pk(PHOENIX)).0;
        VaultKeys {
            program,
            caller,
            vault,
            share_mint: pda(b"shares"),
            vault_usdc: pda(b"vault_usdc"),
            vault_phusd: pda(b"vault_phusd"),
            trader,
            usdc_mint: pk("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"),
            phusd_mint: pk("PhUsd11YkbjSaWjFncfAAmatntsjx3MgDR9B6g1ks3A"),
            market: pk("71Si24E4uc3oCaPbPZTozC1ptSNNqygjjebxSmErSsC2"),
            spline: pk("EVhkquLbfm5rDRXtZu9FoyDSXX5mYq2EYU6yD8zfKEqM"),
            asset_id: 0,
            perp_asset_map: pk("2nHGAaEw3D5dd4hVueaUNoygkQFmoeKqRQWnSPqSMFUC"),
            global_vault: pk("csZXgw2G58hbiWc9ndxaxrQVYVvqdXgQzYLuznEzHJu"),
            withdraw_queue: pk("3c3NTwpg7yW91FxijkHBXwVH1xUifun3Z8TC5eW5Si3K"),
            ember_state: pk("6ur7v6AXNpnHeEb6xuk7PyezvZ1i5GrgYyWZkNCpzbRz"),
            ember_vault: pk("FKcEb4TdPDTRuMnQDpSEPQBcrm15S73xiUD6Qf8ZLUkq"),
            global_config: pk("2zskx2iyCvb6Stg7RBZkt1f6MrF4dpYtMG3yMvKwqtUZ"),
            log_authority: pk("GdxfTLSsdSY37G6fZoYtdGDSfgFnbT2EmRpuePZxWShS"),
            gti: vec![pk("HCrPXLByGqRh2szQi3gj7oRdRVBNi1gccAyn4CQCT3HK")],
            atb: vec![pk("2U32rSzzrQS3eVmGHsnbw5kcqKF3wQXpHGd3hMq5YJok")],
        }
    }

    fn arenas(&self) -> Vec<AccountMeta> {
        self.gti
            .iter()
            .chain(self.atb.iter())
            .map(|k| AccountMeta::new(*k, false))
            .collect()
    }

    fn counts(&self) -> [u8; 2] {
        [self.gti.len() as u8, self.atb.len() as u8]
    }

    fn rails(&self) -> Vec<AccountMeta> {
        vec![
            AccountMeta::new(self.vault_usdc, false),
            AccountMeta::new(self.vault_phusd, false),
            AccountMeta::new_readonly(self.usdc_mint, false),
            AccountMeta::new(self.phusd_mint, false),
            AccountMeta::new_readonly(pk(EMBER), false),
            AccountMeta::new_readonly(self.ember_state, false),
            AccountMeta::new(self.ember_vault, false),
            AccountMeta::new_readonly(pk(PHOENIX), false),
            AccountMeta::new_readonly(self.log_authority, false),
            AccountMeta::new(self.global_config, false),
            AccountMeta::new_readonly(pk(HAWKEYE), false),
            AccountMeta::new(self.trader, false),
            AccountMeta::new(self.perp_asset_map, false),
            AccountMeta::new(self.global_vault, false),
            AccountMeta::new(self.withdraw_queue, false),
            AccountMeta::new_readonly(pk(TOKEN), false),
            // Read by the program: nothing earlier in the transaction may move the mark.
            AccountMeta::new_readonly(pk("Sysvar1nstructions1111111111111111111111111"), false),
        ]
    }

    pub fn create_vault(&self, vault_id: u64, m: Mandate) -> Instruction {
        let mut data = disc("create_vault").to_vec();
        data.extend_from_slice(&vault_id.to_le_bytes());
        data.extend_from_slice(&m.max_leverage_bps.to_le_bytes());
        data.extend_from_slice(&m.price_band_bps.to_le_bytes());
        data.extend_from_slice(&m.min_caller_stake_bps.to_le_bytes());
        data.extend_from_slice(&m.profit_share_bps.to_le_bytes());
        data.extend_from_slice(&m.caller_notice_secs.to_le_bytes());
        // PhoenixConfig
        data.extend_from_slice(self.market.as_ref());
        data.extend_from_slice(self.spline.as_ref());
        data.extend_from_slice(&self.asset_id.to_le_bytes());
        data.extend_from_slice(self.perp_asset_map.as_ref());
        data.extend_from_slice(self.global_vault.as_ref());
        data.extend_from_slice(self.withdraw_queue.as_ref());
        data.extend_from_slice(self.ember_state.as_ref());
        data.extend_from_slice(self.ember_vault.as_ref());
        data.extend_from_slice(self.phusd_mint.as_ref());
        Instruction {
            program_id: self.program,
            accounts: vec![
                AccountMeta::new(self.caller, true),
                AccountMeta::new(self.vault, false),
                AccountMeta::new(self.share_mint, false),
                AccountMeta::new_readonly(self.usdc_mint, false),
                AccountMeta::new_readonly(self.phusd_mint, false),
                AccountMeta::new(self.vault_usdc, false),
                AccountMeta::new(self.vault_phusd, false),
                AccountMeta::new_readonly(self.market, false),
                AccountMeta::new_readonly(self.spline, false),
                AccountMeta::new_readonly(pk(SYSTEM), false),
                AccountMeta::new_readonly(pk(TOKEN), false),
                AccountMeta::new_readonly(self.global_config, false),
                AccountMeta::new_readonly(self.ember_vault, false),
            ],
            data,
        }
    }

    pub fn caller_deposit(&self, amount: u64) -> Instruction {
        let mut data = disc("caller_deposit").to_vec();
        data.extend_from_slice(&amount.to_le_bytes());
        data.extend_from_slice(&self.counts());
        let mut accounts = vec![
            AccountMeta::new_readonly(self.caller, true),
            AccountMeta::new(self.vault, false),
            AccountMeta::new_readonly(self.share_mint, false),
            AccountMeta::new(ata_address(&self.caller, &self.usdc_mint), false),
        ];
        accounts.extend(self.rails());
        accounts.extend(self.arenas());
        Instruction { program_id: self.program, accounts, data }
    }

    pub fn deposit(&self, owner: Pubkey, amount: u64) -> Instruction {
        let mut data = disc("deposit").to_vec();
        data.extend_from_slice(&amount.to_le_bytes());
        data.extend_from_slice(&self.counts());
        let mut accounts = vec![
            AccountMeta::new_readonly(owner, true),
            AccountMeta::new(self.vault, false),
            AccountMeta::new(self.share_mint, false),
            AccountMeta::new(ata_address(&owner, &self.usdc_mint), false),
            AccountMeta::new(ata_address(&owner, &self.share_mint), false),
        ];
        accounts.extend(self.rails());
        accounts.extend(self.arenas());
        Instruction { program_id: self.program, accounts, data }
    }

    pub fn withdraw(&self, owner: Pubkey, shares: u64) -> Instruction {
        self.withdraw_min(owner, shares, 0)
    }

    pub fn withdraw_min(&self, owner: Pubkey, shares: u64, min_usdc_out: u64) -> Instruction {
        self.withdraw_with(owner, shares, min_usdc_out, 0)
    }

    /// `max_unwind_bps`: what closing the withdrawer's slice may cost (0 = the 0.5% default).
    pub fn withdraw_with(&self, owner: Pubkey, shares: u64, min_usdc_out: u64, max_unwind_bps: u16) -> Instruction {
        let mut data = disc("withdraw").to_vec();
        data.extend_from_slice(&shares.to_le_bytes());
        data.extend_from_slice(&min_usdc_out.to_le_bytes());
        data.extend_from_slice(&max_unwind_bps.to_le_bytes());
        data.extend_from_slice(&self.counts());
        let mut accounts = vec![
            AccountMeta::new_readonly(owner, true),
            AccountMeta::new(self.vault, false),
            AccountMeta::new(self.share_mint, false),
            AccountMeta::new(ata_address(&owner, &self.usdc_mint), false),
            AccountMeta::new(ata_address(&owner, &self.share_mint), false),
        ];
        accounts.extend(self.rails());
        accounts.extend(self.market_metas());
        accounts.extend(self.arenas());
        Instruction { program_id: self.program, accounts, data }
    }

    fn market_metas(&self) -> Vec<AccountMeta> {
        vec![AccountMeta::new(self.market, false), AccountMeta::new(self.spline, false)]
    }

    pub fn caller_withdraw(&self, shares: u64) -> Instruction {
        let mut data = disc("caller_withdraw").to_vec();
        data.extend_from_slice(&shares.to_le_bytes());
        data.extend_from_slice(&0u64.to_le_bytes()); // min_usdc_out
        data.extend_from_slice(&0u16.to_le_bytes()); // max_unwind_bps: default
        data.extend_from_slice(&self.counts());
        let mut accounts = vec![
            AccountMeta::new_readonly(self.caller, true),
            AccountMeta::new(self.vault, false),
            AccountMeta::new_readonly(self.share_mint, false),
            AccountMeta::new(ata_address(&self.caller, &self.usdc_mint), false),
        ];
        accounts.extend(self.rails());
        accounts.extend(self.market_metas());
        accounts.extend(self.arenas());
        Instruction { program_id: self.program, accounts, data }
    }

    /// `signer` is normally the caller; tests pass someone else to prove they are rejected.
    pub fn trade(&self, signer: Pubkey, side: u8, base_lots: u64, limit_ticks: u64, reduce_only: bool) -> Instruction {
        let mut data = disc("trade").to_vec();
        data.push(side);
        data.extend_from_slice(&base_lots.to_le_bytes());
        data.extend_from_slice(&limit_ticks.to_le_bytes());
        data.push(reduce_only as u8);
        data.extend_from_slice(&self.counts());
        let mut accounts = vec![
            AccountMeta::new(signer, true),
            AccountMeta::new_readonly(self.vault, false),
            AccountMeta::new_readonly(pk(PHOENIX), false),
            AccountMeta::new_readonly(self.log_authority, false),
            AccountMeta::new(self.global_config, false),
            AccountMeta::new_readonly(pk(HAWKEYE), false),
            AccountMeta::new(self.trader, false),
            AccountMeta::new(self.perp_asset_map, false),
            AccountMeta::new(self.market, false),
            AccountMeta::new(self.spline, false),
            AccountMeta::new(self.trade_budget(), false),
            AccountMeta::new_readonly(pk(SYSTEM), false),
            AccountMeta::new_readonly(pk("Sysvar1nstructions1111111111111111111111111"), false),
            AccountMeta::new(self.monthly_budget(), false),
            AccountMeta::new(self.stop(), false),
        ];
        accounts.extend(self.arenas());
        Instruction { program_id: self.program, accounts, data }
    }

    /// The vault's stop-loss account.
    pub fn stop(&self) -> Pubkey {
        Pubkey::find_program_address(&[b"stop", self.vault.as_ref()], &self.program).0
    }

    pub fn set_stop(&self, signer: Pubkey, trigger_ticks: u64, below: bool) -> Instruction {
        let mut data = disc("set_stop").to_vec();
        data.extend_from_slice(&trigger_ticks.to_le_bytes());
        data.push(below as u8);
        data.extend_from_slice(&self.counts());
        let mut accounts = vec![
            AccountMeta::new(signer, true),
            AccountMeta::new_readonly(self.vault, false),
            AccountMeta::new(self.stop(), false),
            AccountMeta::new_readonly(pk(SYSTEM), false),
            AccountMeta::new_readonly(pk(PHOENIX), false),
            AccountMeta::new_readonly(self.log_authority, false),
            AccountMeta::new(self.global_config, false),
            AccountMeta::new_readonly(pk(HAWKEYE), false),
            AccountMeta::new(self.trader, false),
            AccountMeta::new(self.perp_asset_map, false),
            AccountMeta::new_readonly(pk("Sysvar1nstructions1111111111111111111111111"), false),
        ];
        accounts.extend(self.arenas());
        Instruction { program_id: self.program, accounts, data }
    }

    /// Anyone may send this; it closes the position if the stop has been reached.
    pub fn trigger_stop(&self, keeper: Pubkey) -> Instruction {
        self.trigger_stop_part(keeper, 0)
    }

    /// Fires the stop for at most `max_base_lots` (0 = the whole position).
    pub fn trigger_stop_part(&self, keeper: Pubkey, max_base_lots: u64) -> Instruction {
        let mut data = disc("trigger_stop").to_vec();
        data.extend_from_slice(&max_base_lots.to_le_bytes());
        data.extend_from_slice(&self.counts());
        let mut accounts = vec![
            AccountMeta::new(keeper, true),
            AccountMeta::new_readonly(self.vault, false),
            AccountMeta::new(self.stop(), false),
            AccountMeta::new_readonly(pk(PHOENIX), false),
            AccountMeta::new_readonly(self.log_authority, false),
            AccountMeta::new(self.global_config, false),
            AccountMeta::new_readonly(pk(HAWKEYE), false),
            AccountMeta::new(self.trader, false),
            AccountMeta::new(self.perp_asset_map, false),
            AccountMeta::new(self.market, false),
            AccountMeta::new(self.spline, false),
            AccountMeta::new(self.trade_budget(), false),
            AccountMeta::new_readonly(pk(SYSTEM), false),
            AccountMeta::new_readonly(pk("Sysvar1nstructions1111111111111111111111111"), false),
            AccountMeta::new(self.monthly_budget(), false),
        ];
        accounts.extend(self.arenas());
        Instruction { program_id: self.program, accounts, data }
    }

    /// Stop price in ticks (0 = none), read from the stop account (8 disc + vault 32).
    pub fn stop_price(&self, ctx: &SdkLocalnetContext) -> u64 {
        ctx.svm.get_account(&self.stop()).map(|a| u64::from_le_bytes(a.data[40..48].try_into().unwrap())).unwrap_or(0)
    }

    /// The vault's 30-day account (cap on what fills away from the mark hand to counterparties).
    pub fn monthly_budget(&self) -> Pubkey {
        Pubkey::find_program_address(&[b"monthly_budget", self.vault.as_ref()], &self.program).0
    }

    /// The vault's trade-budget account (daily cap on fills away from the mark).
    pub fn trade_budget(&self) -> Pubkey {
        Pubkey::find_program_address(&[b"trade_budget", self.vault.as_ref()], &self.program).0
    }

    pub fn request_exit(&self) -> Instruction {
        Instruction {
            program_id: self.program,
            accounts: vec![AccountMeta::new_readonly(self.caller, true), AccountMeta::new(self.vault, false)],
            data: disc("request_exit").to_vec(),
        }
    }

    pub fn cancel_exit(&self) -> Instruction {
        Instruction {
            program_id: self.program,
            accounts: vec![AccountMeta::new_readonly(self.caller, true), AccountMeta::new(self.vault, false)],
            data: disc("cancel_exit").to_vec(),
        }
    }

    /// Wind the vault down for good (after an exit's notice, with the position flat).
    pub fn close_vault(&self) -> Instruction {
        let mut data = disc("close_vault").to_vec();
        data.extend_from_slice(&self.counts());
        let mut accounts = vec![
            AccountMeta::new_readonly(self.caller, true),
            AccountMeta::new(self.vault, false),
            AccountMeta::new_readonly(pk(PHOENIX), false),
            AccountMeta::new_readonly(self.log_authority, false),
            AccountMeta::new_readonly(self.global_config, false),
            AccountMeta::new_readonly(pk(HAWKEYE), false),
            AccountMeta::new_readonly(self.trader, false),
            AccountMeta::new_readonly(self.perp_asset_map, false),
        ];
        accounts.extend(self.arenas());
        Instruction { program_id: self.program, accounts, data }
    }

    /// Caller shares, read from vault state (8 disc + caller 32 + vault_id 8 + share_mint 32).
    pub fn caller_shares(&self, ctx: &SdkLocalnetContext) -> u64 {
        let a = ctx.svm.get_account(&self.vault).expect("vault");
        u64::from_le_bytes(a.data[80..88].try_into().unwrap())
    }
}

/// Price in USD to Phoenix ticks for a market.
pub fn usd_to_ticks(ctx: &SdkLocalnetContext, symbol: &str, usd: f64) -> u64 {
    let m = ctx.market(symbol);
    let lot_scale = 10f64.powi(m.base_lot_decimals as i32);
    (usd * 1e6 / (m.tick_size_in_quote_lots_per_base_lot as f64 * lot_scale)).round() as u64
}

/// Base units (e.g. SOL) to base lots for a market.
pub fn units_to_lots(ctx: &SdkLocalnetContext, symbol: &str, units: f64) -> u64 {
    let m = ctx.market(symbol);
    (units * 10f64.powi(m.base_lot_decimals as i32)).round() as u64
}
