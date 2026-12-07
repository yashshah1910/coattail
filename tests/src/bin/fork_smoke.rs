//! End-to-end run on a local Surfpool mainnet fork with the program deployed:
//! create vault -> onboard -> caller + follower deposit -> long SOL on the real Phoenix book ->
//! price up -> close -> follower withdraws. Run `demo prep` first on a fresh fork.

use coattail_tests::*;
use serde_json::json;
use solana_instruction::Instruction;
use solana_keypair::Keypair;
use solana_rpc_client::rpc_client::RpcClient;
use solana_rpc_client_api::request::RpcRequest;
use solana_signer::Signer;
use solana_transaction::Transaction;

const USDC_MINT: &str = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

fn cheat(c: &RpcClient, method: &'static str, params: serde_json::Value) {
    c.send::<serde_json::Value>(RpcRequest::Custom { method }, params).unwrap_or_else(|e| panic!("{method}: {e}"));
}

fn send(c: &RpcClient, label: &str, ixs: Vec<Instruction>, signer: &Keypair) {
    let mut all = vec![compute_budget(1_400_000)];
    all.extend(ixs);
    let bh = c.get_latest_blockhash().unwrap();
    let tx = Transaction::new_signed_with_payer(&all, Some(&signer.pubkey()), &[signer], bh);
    match c.send_and_confirm_transaction(&tx) {
        Ok(sig) => println!("ok   {label:<22} {sig}"),
        Err(e) => panic!("FAIL {label}: {e:?}"),
    }
}

fn balance(c: &RpcClient, owner: &solana_pubkey::Pubkey, mint: &solana_pubkey::Pubkey) -> f64 {
    let a = c.get_account(&ata_address(owner, mint)).map(|a| a.data).unwrap_or_default();
    if a.len() < 72 { return 0.0 }
    u64::from_le_bytes(a[64..72].try_into().unwrap()) as f64 / 1e6
}

fn run_demo(args: &[&str]) {
    let st = std::process::Command::new(std::env::current_exe().unwrap().with_file_name("demo")).args(args).status().unwrap();
    assert!(st.success(), "demo {args:?} failed");
}

fn main() {
    let c = RpcClient::new("http://127.0.0.1:8899".to_string());
    let caller = Keypair::new();
    let follower = Keypair::new();
    for k in [&caller, &follower] {
        cheat(&c, "surfnet_setAccount", json!([k.pubkey().to_string(), { "lamports": 20_000_000_000u64 }]));
        cheat(&c, "surfnet_setTokenAccount", json!([k.pubkey().to_string(), USDC_MINT, { "amount": 5_000_000_000u64 }, TOKEN]));
    }
    let keys = VaultKeys::mainnet_sol(caller.pubkey(), 1);
    println!("vault {}", keys.vault);

    run_demo(&["price", "62"]);
    send(&c, "create_vault", vec![keys.create_vault(1, Mandate {
        max_leverage_bps: 30_000, price_band_bps: 100, min_caller_stake_bps: 1_000, profit_share_bps: 2_000, caller_notice_secs: 3_600,
    })], &caller);
    run_demo(&["onboard", &keys.vault.to_string()]);

    send(&c, "caller_deposit 200", vec![keys.caller_deposit(200 * USDC)], &caller);
    send(&c, "share ATA", vec![create_ata_ix(follower.pubkey(), follower.pubkey(), keys.share_mint)], &follower);
    send(&c, "follower deposit 1000", vec![keys.deposit(follower.pubkey(), 1_000 * USDC)], &follower);

    // SOL-PERP: 1 tick = $0.01, 1 lot = 0.01 SOL. The fork's mark drifts over time, so pin it
    // right before trading; the program rejects limits more than 1% from the pre-trade mark.
    run_demo(&["price", "62"]);
    send(&c, "long 5 SOL @<=62.30", vec![keys.trade(caller.pubkey(), 0, 500, 6_230, false)], &caller);
    run_demo(&["price", "66"]);
    send(&c, "close 5 SOL @>=65.80", vec![keys.trade(caller.pubkey(), 1, 500, 6_580, true)], &caller);

    let shares = {
        let a = c.get_account(&ata_address(&follower.pubkey(), &keys.share_mint)).unwrap().data;
        u64::from_le_bytes(a[64..72].try_into().unwrap())
    };
    let before = balance(&c, &follower.pubkey(), &keys.usdc_mint);
    send(&c, "follower withdraw all", vec![keys.withdraw(follower.pubkey(), shares)], &follower);
    let after = balance(&c, &follower.pubkey(), &keys.usdc_mint);
    println!("follower: deposited 1000.00 USDC, withdrew {:.2} USDC", after - before);
}
