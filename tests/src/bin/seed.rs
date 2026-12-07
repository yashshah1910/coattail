//! Seed a fresh Surfpool fork with demo vaults for the read-only snapshot: three fictional callers
//! with different rules, followers, trades through a few SOL price moves, and wallet-signed
//! profiles and comments.
//!
//!   RPC_URL=http://127.0.0.1:8999 cargo run -p coattail-tests --bin seed -- <social.json>
//!
//! Needs the program deployed and `demo prep` played on that fork. Fork-only. Profiles carry names
//! and bios only, no social handles, so nothing points at a real account.

use coattail_tests::*;
use serde_json::json;
use solana_instruction::Instruction;
use solana_keypair::Keypair;
use solana_pubkey::Pubkey;
use solana_rpc_client::rpc_client::RpcClient;
use solana_rpc_client_api::request::RpcRequest;
use solana_signer::Signer;
use solana_transaction::Transaction;

const USDC_MINT: &str = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

fn rpc() -> RpcClient {
    RpcClient::new(std::env::var("RPC_URL").unwrap_or_else(|_| "http://127.0.0.1:8899".to_string()))
}

fn cheat(c: &RpcClient, method: &'static str, params: serde_json::Value) {
    c.send::<serde_json::Value>(RpcRequest::Custom { method }, params).unwrap_or_else(|e| panic!("{method}: {e}"));
}

fn send(c: &RpcClient, label: &str, ixs: Vec<Instruction>, signer: &Keypair) {
    let mut all = vec![compute_budget(1_400_000)];
    all.extend(ixs);
    let bh = c.get_latest_blockhash().unwrap();
    let tx = Transaction::new_signed_with_payer(&all, Some(&signer.pubkey()), &[signer], bh);
    match c.send_and_confirm_transaction(&tx) {
        Ok(sig) => println!("ok   {label:<34} {sig}"),
        Err(e) => panic!("FAIL {label}: {e:?}"),
    }
}

fn demo(args: &[&str]) {
    let st = std::process::Command::new(std::env::current_exe().unwrap().with_file_name("demo")).args(args).status().unwrap();
    assert!(st.success(), "demo {args:?} failed");
}

fn funded(c: &RpcClient, usdc: u64) -> Keypair {
    let k = Keypair::new();
    cheat(c, "surfnet_setAccount", json!([k.pubkey().to_string(), { "lamports": 5_000_000_000u64 }]));
    cheat(c, "surfnet_setTokenAccount", json!([k.pubkey().to_string(), USDC_MINT, { "amount": usdc * USDC }, TOKEN]));
    k
}

fn u64_at(c: &RpcClient, account: &Pubkey, offset: usize) -> u64 {
    let d = c.get_account(account).map(|a| a.data).unwrap_or_default();
    if d.len() < offset + 8 { return 0 }
    u64::from_le_bytes(d[offset..offset + 8].try_into().unwrap())
}

/// Unix seconds to "2026-12-07T15:04:05.000Z", the format the app signs.
fn iso(secs: u64) -> String {
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
    // Civil-from-days (Howard Hinnant).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}.000Z", rem / 3_600, (rem % 3_600) / 60, rem % 60)
}

fn now() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs()
}

struct Vault {
    keys: VaultKeys,
    caller: Keypair,
}

fn open_vault(c: &RpcClient, stake: u64, m: Mandate) -> Vault {
    let caller = funded(c, stake + 1_000);
    let keys = VaultKeys::mainnet_sol(caller.pubkey(), 1);
    send(c, "create_vault", vec![keys.create_vault(1, m)], &caller);
    demo(&["onboard", &keys.vault.to_string()]);
    send(c, &format!("caller stake {stake}"), vec![keys.caller_deposit(stake * USDC)], &caller);
    Vault { keys, caller }
}

fn follow(c: &RpcClient, v: &Vault, usdc: u64) -> Keypair {
    let f = funded(c, usdc + 500);
    send(c, "share account", vec![create_ata_ix(f.pubkey(), f.pubkey(), v.keys.share_mint)], &f);
    send(c, &format!("follower deposit {usdc}"), vec![v.keys.deposit(f.pubkey(), usdc * USDC)], &f);
    f
}

/// SOL-PERP: 1 tick = $0.01, 1 lot = 0.01 SOL. Pin the mark right before each trade.
fn trade(c: &RpcClient, v: &Vault, mark: &str, side: u8, sol: u64, limit_usd: f64, reduce: bool) {
    demo(&["price", mark]);
    let ticks = (limit_usd * 100.0).round() as u64;
    let label = format!("{} {sol} SOL @ {limit_usd}", if side == 0 { "buy" } else { "sell" });
    send(c, &label, vec![v.keys.trade(v.caller.pubkey(), side, sol * 100, ticks, reduce)], &v.caller);
}

fn profile(v: &Vault, name: &str, bio: &str, at: u64) -> (String, serde_json::Value) {
    let vault = v.keys.vault.to_string();
    let signed_at = iso(at);
    let msg = ["Coattail caller profile".to_string(), format!("Vault: {vault}"), format!("Signed at: {signed_at}"), format!("Name: {name}"), format!("Bio: {bio}"), "X: ".into(), "Telegram: ".into(), "Website: ".into()].join("\n");
    let sig = v.caller.sign_message(msg.as_bytes()).to_string();
    (vault.clone(), json!({ "name": name, "bio": bio, "x": "", "telegram": "", "website": "", "vault": vault, "caller": v.caller.pubkey().to_string(), "signedAt": signed_at, "signature": sig, "verified": {} }))
}

fn comment(c: &RpcClient, v: &Vault, who: &Keypair, text: &str, at: u64, n: usize) -> serde_json::Value {
    let vault = v.keys.vault.to_string();
    let signed_at = iso(at);
    let msg = ["Coattail comment".to_string(), format!("Vault: {vault}"), format!("Signed at: {signed_at}"), String::new(), text.to_string()].join("\n");
    let sig = who.sign_message(msg.as_bytes()).to_string();
    let is_caller = who.pubkey() == v.caller.pubkey();
    // Share at posting time, the way the server computes it: token shares (+ stake for the caller) over all shares.
    let caller_shares = u64_at(c, &v.keys.vault, 80);
    let supply = u64_at(c, &v.keys.share_mint, 36);
    let held = u64_at(c, &ata_address(&who.pubkey(), &v.keys.share_mint), 64) + if is_caller { caller_shares } else { 0 };
    let share = if supply + caller_shares > 0 { held as f64 / (supply + caller_shares) as f64 } else { 0.0 };
    let role = if is_caller { "caller" } else if held > 0 { "holder" } else { "visitor" };
    json!({ "id": format!("seed{n:02}"), "vault": vault, "wallet": who.pubkey().to_string(), "text": text, "signedAt": signed_at, "signature": sig, "role": role, "share": share })
}

fn main() {
    let out = std::env::args().nth(1).expect("usage: seed <social.json>");
    let c = rpc();
    let base = Mandate { max_leverage_bps: 30_000, price_band_bps: 100, min_caller_stake_bps: 1_000, profit_share_bps: 2_000, caller_notice_secs: 86_400 };

    demo(&["price", "62"]);
    // Rahul: swing trades, the default rules.
    let a = open_vault(&c, 1_000, base);
    let a1 = follow(&c, &a, 2_500);
    let a2 = follow(&c, &a, 1_500);
    let a3 = follow(&c, &a, 800);
    let _a4 = follow(&c, &a, 400);
    // Mei: tighter rules.
    let b = open_vault(&c, 800, Mandate { max_leverage_bps: 20_000, price_band_bps: 50, min_caller_stake_bps: 1_500, profit_share_bps: 1_500, caller_notice_secs: 172_800 });
    let b1 = follow(&c, &b, 1_200);
    let _b2 = follow(&c, &b, 600);
    // Arjun: new vault, higher profit share.
    let cv = open_vault(&c, 500, Mandate { profit_share_bps: 2_500, ..base });
    let c1 = follow(&c, &cv, 300);

    trade(&c, &a, "62", 0, 50, 62.60, false);
    demo(&["price", "64.5"]);
    let a5 = follow(&c, &a, 600); // a new high: the caller's profit share is paid on this deposit
    trade(&c, &a, "64.5", 0, 20, 65.10, false);
    trade(&c, &b, "66", 1, 20, 65.70, false);
    trade(&c, &a, "66", 1, 40, 65.40, true);
    trade(&c, &b, "65", 0, 20, 65.30, true);
    demo(&["price", "65"]);
    let half = u64_at(&c, &ata_address(&a3.pubkey(), &a.keys.share_mint), 64) / 2;
    send(&c, "follower withdraws half", vec![a.keys.withdraw(a3.pubkey(), half)], &a3);
    trade(&c, &cv, "65", 0, 10, 65.60, false);
    demo(&["price", "64.6"]);

    let t = now();
    let profiles = serde_json::Map::from_iter([
        profile(&a, "Rahul", "SOL swing trades, 1 to 3 day holds. I size in steps and trim into strength.", t - 3_000),
        profile(&b, "Mei", "Short-term SOL trades at low leverage. Flat most nights.", t - 2_900),
        profile(&cv, "Arjun", "New vault. Trend following on SOL, small size while I build a record.", t - 2_800),
    ]);
    let comments = vec![
        comment(&c, &a, &a1, "In with 2,500. What's the plan if SOL loses 60?", t - 2_400, 1),
        comment(&c, &a, &a.caller, "Cut to half size under 61 and flat under 59.5. I'll post here before I add again.", t - 2_200, 2),
        comment(&c, &a, &a5, "Joined after the first leg. Nice to see the profit share only kicked in above the old high.", t - 1_500, 3),
        comment(&c, &a, &a2, "Trimming 40 into 66 was a good call.", t - 900, 4),
        comment(&c, &b, &b1, "Two trades, both flat by the end of the day. Exactly what I wanted from this one.", t - 1_200, 5),
        comment(&c, &cv, &c1, "Small start. Following to see how the first week goes.", t - 600, 6),
    ];
    let mut by_vault = serde_json::Map::new();
    for cm in comments {
        let v = cm["vault"].as_str().unwrap().to_string();
        by_vault.entry(v).or_insert_with(|| json!([])).as_array_mut().unwrap().push(cm);
    }
    std::fs::write(&out, serde_json::to_string_pretty(&json!({ "profiles": profiles, "comments": by_vault })).unwrap()).unwrap();

    println!("wrote {out}");
    println!("{}", json!({ "vaults": [a.keys.vault.to_string(), b.keys.vault.to_string(), cv.keys.vault.to_string()],
        "caller": a.caller.pubkey().to_string(), "follower": a1.pubkey().to_string() }));
}
