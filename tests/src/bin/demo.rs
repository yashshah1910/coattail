//! Demo helper for a local Surfpool mainnet fork (`surfpool start --network mainnet`).
//!
//!   cargo run -p coattail-tests --bin demo -- prep                 keep Phoenix markets usable on the fork
//!   cargo run -p coattail-tests --bin demo -- fund <wallet> <usdc> airdrop SOL and set a USDC balance
//!   cargo run -p coattail-tests --bin demo -- onboard <vault>      register + enable the vault's Phoenix trader
//!   cargo run -p coattail-tests --bin demo -- price <usd>          move SOL-PERP (oracle, makers, book) to a price
//!   cargo run -p coattail-tests --bin demo -- builder [key.json]   register Coattail's Flight builder on the fork
//!
//! Onboarding uses Surfpool's Phoenix templates in place of Phoenix's onboarding co-signature, which
//! only Phoenix can give on mainnet. Fork-only: none of this works against a real cluster.

use coattail_tests::pk;
use serde_json::json;
use solana_instruction::{AccountMeta, Instruction};
use solana_keypair::Keypair;
use solana_pubkey::Pubkey;
use solana_rpc_client::rpc_client::RpcClient;
use solana_rpc_client_api::request::RpcRequest;
use solana_signer::Signer;
use solana_transaction::Transaction;

const RPC: &str = "http://127.0.0.1:8899";
const USDC_MINT: &str = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const PHOENIX: &str = "EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih";
const LOG_AUTHORITY: &str = "GdxfTLSsdSY37G6fZoYtdGDSfgFnbT2EmRpuePZxWShS";
const GLOBAL_CONFIG: &str = "2zskx2iyCvb6Stg7RBZkt1f6MrF4dpYtMG3yMvKwqtUZ";
const PERP_ASSET_MAP: &str = "2nHGAaEw3D5dd4hVueaUNoygkQFmoeKqRQWnSPqSMFUC";
const TOKEN: &str = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const REGISTER_TRADER: [u8; 8] = [75, 243, 224, 167, 1, 5, 51, 32];
// SOL-PERP on mainnet: tick size 100 quote lots per base lot, 2 base-lot decimals => 1 tick = $0.01.
const SOL_TICKS_PER_USD: f64 = 100.0;

fn rpc() -> RpcClient {
    RpcClient::new(std::env::var("RPC_URL").unwrap_or_else(|_| RPC.to_string()))
}

fn deployer() -> Keypair {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../target/demo/deployer.json");
    let bytes: Vec<u8> = serde_json::from_str(&std::fs::read_to_string(path).expect("target/demo/deployer.json")).unwrap();
    Keypair::try_from(bytes.as_slice()).unwrap()
}

fn cheat(c: &RpcClient, method: &'static str, params: serde_json::Value) -> serde_json::Value {
    c.send::<serde_json::Value>(RpcRequest::Custom { method }, params)
        .unwrap_or_else(|e| panic!("{method} failed: {e}"))
}

fn scenario(c: &RpcClient, name: &str, overrides: Vec<serde_json::Value>) {
    let id = format!("{name}-{}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis());
    cheat(c, "surfnet_registerScenario", json!([{ "id": id, "name": name, "description": name, "overrides": overrides, "tags": ["coattail-demo"] }]));
    // Give the fork a few slots to play the scenario.
    std::thread::sleep(std::time::Duration::from_millis(2500));
    println!("played scenario {name}");
}

fn ov(id: &str, template: &str, account: &str, values: serde_json::Value, fetch: bool) -> serde_json::Value {
    json!({ "id": id, "templateId": template, "values": values, "scenarioRelativeSlot": 1, "label": id,
            "enabled": true, "fetchBeforeUse": fetch, "account": { "pubkey": account } })
}

/// Registers and enables the Phoenix trader account of `authority` (a vault PDA or a wallet).
fn onboard(c: &RpcClient, authority: Pubkey) {
    let trader = Pubkey::find_program_address(&[b"trader", authority.as_ref(), &[0, 0]], &pk(PHOENIX)).0;
    let payer = deployer();
    if c.get_account(&trader).is_err() {
        let mut data = REGISTER_TRADER.to_vec();
        data.extend_from_slice(&128u32.to_le_bytes());
        data.extend_from_slice(&0u32.to_le_bytes());
        data.extend_from_slice(&[0, 0]);
        let ix = Instruction {
            program_id: pk(PHOENIX),
            accounts: vec![
                AccountMeta::new_readonly(pk(PHOENIX), false),
                AccountMeta::new_readonly(pk(LOG_AUTHORITY), false),
                AccountMeta::new_readonly(pk(GLOBAL_CONFIG), false),
                AccountMeta::new(payer.pubkey(), true),
                AccountMeta::new_readonly(authority, false),
                AccountMeta::new(trader, false),
                AccountMeta::new_readonly(pk("11111111111111111111111111111111"), false),
            ],
            data,
        };
        let bh = c.get_latest_blockhash().unwrap();
        let tx = Transaction::new_signed_with_payer(&[ix], Some(&payer.pubkey()), &[&payer], bh);
        let sig = c.send_and_confirm_transaction(&tx).expect("RegisterTrader");
        println!("registered trader {trader}: {sig}");
    }
    let all = json!({ "PlaceLimitOrder": "true", "PlaceMarketOrder": "true", "RiskIncreasingTrade": "true",
                      "RiskReducingTrade": "true", "DepositCollateral": "true", "WithdrawCollateral": "true" });
    scenario(c, "coattail-onboard", vec![ov("caps", "phoenix-trader-capabilities", &trader.to_string(), all, false)]);
    println!("trader {trader} enabled");
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let c = rpc();
    match args.first().map(String::as_str) {
        Some("prep") => {
            scenario(&c, "coattail-prep", vec![ov("uncross-sol", "phoenix-market-uncross", PERP_ASSET_MAP, json!({ "symbol": "SOL" }), false)]);
        }
        Some("fund") => {
            let wallet = pk(&args[1]);
            let usdc: f64 = args.get(2).map(|s| s.parse().unwrap()).unwrap_or(10_000.0);
            cheat(&c, "surfnet_setAccount", json!([wallet.to_string(), { "lamports": 20_000_000_000u64 }]));
            cheat(&c, "surfnet_setTokenAccount", json!([wallet.to_string(), USDC_MINT, { "amount": (usdc * 1e6) as u64 }, TOKEN]));
            println!("funded {wallet}: 20 SOL, {usdc} USDC");
        }
        Some("onboard") => onboard(&c, pk(&args[1])),
        Some("builder") => {
            // Coattail's Flight builder on the fork: its own Phoenix trader account, then Flight's
            // register_builder at 2 bps, signed by the builder key.
            let path = args.get(1).cloned().unwrap_or_else(|| concat!(env!("CARGO_MANIFEST_DIR"), "/../target/mainnet/builder.json").to_string());
            let bytes: Vec<u8> = serde_json::from_str(&std::fs::read_to_string(&path).expect("builder key")).unwrap();
            let builder = Keypair::try_from(bytes.as_slice()).unwrap();
            cheat(&c, "surfnet_setAccount", json!([builder.pubkey().to_string(), { "lamports": 2_000_000_000u64 }]));
            onboard(&c, builder.pubkey());
            let trader = Pubkey::find_program_address(&[b"trader", builder.pubkey().as_ref(), &[0, 0]], &pk(PHOENIX)).0;
            if c.get_account(&coattail_tests::flight_builder_state(&builder.pubkey())).is_err() {
                let ix = coattail_tests::register_builder_ix(builder.pubkey(), trader, 2);
                let bh = c.get_latest_blockhash().unwrap();
                let tx = Transaction::new_signed_with_payer(&[ix], Some(&builder.pubkey()), &[&builder], bh);
                let sig = c.send_and_confirm_transaction(&tx).expect("register_builder");
                println!("registered Flight builder {}: {sig}", builder.pubkey());
            }
            println!("builder {} trader {trader} state {}", builder.pubkey(), coattail_tests::flight_builder_state(&builder.pubkey()));
        }
        Some("price") => {
            let usd: f64 = args[1].parse().unwrap();
            let ticks = ((usd * SOL_TICKS_PER_USD).round() as u64).to_string();
            scenario(&c, "coattail-price", vec![
                ov("move-sol", "phoenix-market-move", PERP_ASSET_MAP, json!({ "symbol": "SOL", "target_ticks": ticks }), false),
                ov("uncross-sol", "phoenix-market-uncross", PERP_ASSET_MAP, json!({ "symbol": "SOL" }), false),
            ]);
            println!("SOL-PERP moved to ${usd}");
        }
        _ => eprintln!("usage: demo prep | fund <wallet> [usdc] | onboard <vault> | price <usd>"),
    }
}
