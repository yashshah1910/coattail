//! Seed a fresh Surfpool fork with demo vaults for the read-only snapshot: three fictional callers
//! with different rules, followers, and four weeks of trades on the fork's clock (moved forward with
//! Surfpool's time travel), plus wallet-signed profiles and comments.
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

/// The fork's clock (unix seconds).
fn chain_now(c: &RpcClient) -> u64 {
    let a = c.get_account(&"SysvarC1ock11111111111111111111111111111111".parse().unwrap()).unwrap();
    i64::from_le_bytes(a.data[32..40].try_into().unwrap()) as u64
}

/// Move the fork's clock ahead, as if `hours` had passed.
fn advance(c: &RpcClient, hours: u64) {
    let to = (chain_now(c) + hours * 3_600) * 1_000;
    cheat(c, "surfnet_timeTravel", json!([{ "absoluteTimestamp": to }]));
}

/// A trade at `mark`, with the limit 0.4% through it (inside every demo vault's band).
fn at(c: &RpcClient, v: &Vault, mark: f64, side: u8, sol: u64, reduce: bool) {
    let limit = if side == 0 { mark * 1.004 } else { mark * 0.996 };
    trade(c, v, &format!("{mark}"), side, sol, (limit * 100.0).round() / 100.0, reduce);
}

fn main() {
    let out = std::env::args().nth(1).expect("usage: seed <social.json>");
    let c = rpc();
    let base = Mandate { max_leverage_bps: 30_000, price_band_bps: 100, min_caller_stake_bps: 1_000, profit_share_bps: 2_000, caller_notice_secs: 86_400 };
    let mut notes: Vec<(&Vault, &Keypair, &str, u64)> = Vec::new();

    // Four weeks of history on the fork's clock: one steady caller, one careful one, one losing one.
    // Rahul runs about 1-1.6x, with a drawdown he cuts and a recovery, and ends long, so a price move
    // in the demo visibly moves a follower's money.
    demo(&["price", "58"]);
    let a = open_vault(&c, 1_000, base); // Rahul: swing trades, the default rules
    let a1 = follow(&c, &a, 2_500);
    let a2 = follow(&c, &a, 1_500);
    let b = open_vault(&c, 800, Mandate { max_leverage_bps: 20_000, price_band_bps: 50, min_caller_stake_bps: 1_500, profit_share_bps: 1_500, caller_notice_secs: 172_800 }); // Mei
    let b1 = follow(&c, &b, 1_200);
    // The demo follower: USDC in hand and a small position with Mei, nothing in Rahul's vault yet.
    let df = follow(&c, &b, 400);
    cheat(&c, "surfnet_setTokenAccount", json!([df.pubkey().to_string(), USDC_MINT, { "amount": 5_000 * USDC }, TOKEN]));
    let cv = open_vault(&c, 600, Mandate { profit_share_bps: 2_500, ..base }); // Arjun
    let c1 = follow(&c, &cv, 500);
    let c2 = follow(&c, &cv, 300);
    let t_open = chain_now(&c);

    advance(&c, 20);
    at(&c, &a, 58.0, 0, 30, false);
    at(&c, &a, 58.0, 0, 30, false);
    at(&c, &cv, 58.0, 0, 20, false);
    advance(&c, 24);
    at(&c, &a, 59.5, 0, 40, false);
    advance(&c, 24);
    demo(&["price", "60"]);
    let a3 = follow(&c, &a, 800);
    at(&c, &a, 60.0, 0, 30, false);
    at(&c, &b, 60.0, 0, 15, false);
    advance(&c, 30);
    at(&c, &b, 61.5, 1, 15, true);
    at(&c, &a, 62.5, 1, 50, true); // trim into strength
    advance(&c, 44);
    demo(&["price", "61"]);
    let a4 = follow(&c, &a, 400);
    at(&c, &cv, 61.0, 0, 15, false);
    advance(&c, 24);
    at(&c, &a, 59.0, 1, 40, true); // cut on the drop
    let t_cut = chain_now(&c);
    advance(&c, 22);
    at(&c, &cv, 59.0, 1, 35, true); // Arjun's stop
    let t_stop = chain_now(&c);
    advance(&c, 20);
    let all = u64_at(&c, &ata_address(&c2.pubkey(), &cv.keys.share_mint), 64);
    send(&c, "follower leaves Arjun's vault", vec![cv.keys.withdraw(c2.pubkey(), all)], &c2);
    let t_leave = chain_now(&c);
    advance(&c, 26);
    at(&c, &a, 57.5, 0, 60, false); // back in at the low
    at(&c, &b, 60.0, 1, 20, false);
    advance(&c, 30);
    at(&c, &a, 58.5, 0, 60, false);
    advance(&c, 16);
    at(&c, &b, 58.5, 0, 20, true);
    let t_mei = chain_now(&c);
    advance(&c, 30);
    at(&c, &a, 61.0, 1, 40, true);
    advance(&c, 26);
    at(&c, &a, 62.5, 0, 30, false);
    advance(&c, 48);
    demo(&["price", "64.5"]);
    let a5 = follow(&c, &a, 600); // a new high: the caller's profit share is paid on this deposit
    let t_a5 = chain_now(&c);
    at(&c, &a, 64.5, 1, 50, true);
    advance(&c, 44);
    at(&c, &a, 66.0, 1, 40, true);
    let t_trim = chain_now(&c);
    advance(&c, 22);
    demo(&["price", "65"]);
    let half = u64_at(&c, &ata_address(&a3.pubkey(), &a.keys.share_mint), 64) / 2;
    send(&c, "follower withdraws half", vec![a.keys.withdraw(a3.pubkey(), half)], &a3);
    advance(&c, 44);
    at(&c, &a, 63.5, 0, 60, false);
    at(&c, &cv, 63.0, 0, 20, false);
    advance(&c, 46);
    at(&c, &cv, 61.5, 1, 20, true); // Arjun stopped out again
    let t_stop2 = chain_now(&c);
    at(&c, &a, 63.0, 0, 40, false);
    advance(&c, 44);
    at(&c, &a, 64.0, 0, 30, false);
    advance(&c, 20);
    demo(&["price", "64.6"]);
    let _ = a4;

    notes.push((&a, &a1, "In with 2,500. What's the plan if SOL loses 56?", t_open + 3_600));
    notes.push((&a, &a.caller, "Half size under 56 and flat under 54.5. I'll post here before I add again.", t_open + 7_200));
    notes.push((&a, &a5, "Joined after the first leg. Nice to see the profit share only kicked in above the old high.", t_a5 + 1_800));
    notes.push((&a, &a.caller, "Cut 40 at 59. I'll add back if 57.5 holds; the rest stays on.", t_cut + 900));
    notes.push((&a, &a2, "Trimming 40 into 66 was a good call.", t_trim + 3_600));
    notes.push((&b, &b1, "Two trades, both closed within two days, never above 1x. Exactly what I wanted from this one.", t_mei + 3_600));
    notes.push((&cv, &c1, "Stopped out at 59. Down on this one, but the size was small and the rules capped the damage.", t_stop + 1_800));
    notes.push((&cv, &c2, "Taking my money out after the stop. One transaction, my slice was closed for me.", t_leave + 600));
    notes.push((&cv, &cv.caller, "Second stop at 61.5. Sizing down until the trend is clearer. Everyone can still leave any time.", t_stop2 + 1_200));

    let profiles = serde_json::Map::from_iter([
        profile(&a, "Rahul", "SOL swing trades, a few days to a week. I size in steps and trim into strength.", t_open + 600),
        profile(&b, "Mei", "Short-term SOL trades at low leverage, long or short. In and out within a few days.", t_open + 700),
        profile(&cv, "Arjun", "Trend following on SOL with tight stops. Small size while I build a record.", t_open + 800),
    ]);
    let comments: Vec<_> = notes.iter().enumerate().map(|(i, (v, who, text, t))| comment(&c, v, who, text, *t, i + 1)).collect();
    let mut by_vault = serde_json::Map::new();
    for cm in comments {
        let v = cm["vault"].as_str().unwrap().to_string();
        by_vault.entry(v).or_insert_with(|| json!([])).as_array_mut().unwrap().push(cm);
    }
    std::fs::write(&out, serde_json::to_string_pretty(&json!({ "profiles": profiles, "comments": by_vault })).unwrap()).unwrap();

    println!("wrote {out}");
    println!("{}", json!({ "vaults": [a.keys.vault.to_string(), b.keys.vault.to_string(), cv.keys.vault.to_string()],
        "caller": a.caller.pubkey().to_string(), "follower": df.pubkey().to_string() }));
}
