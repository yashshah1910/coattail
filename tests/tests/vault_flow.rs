//! End-to-end tests against the real Phoenix, Ember and Hawkeye programs running in LiteSVM.
//!
//! Run with: `anchor build && PHOENIX_MAINNET_BPF_PROGRAMS=1 cargo test -p coattail-tests -- --nocapture`

use coattail_tests::*;
use phoenix_rise_litesvm_test::{MakerLiquidity, SdkLocalnetContext, SdkLocalnetProgram, find_sdk_localnet_program_paths};
use solana_instruction::{AccountMeta, Instruction};
use solana_pubkey::Pubkey;

const SYMBOL: &str = "SOL";
const VAULT_ID: u64 = 1;

const MANDATE: Mandate = Mandate {
    max_leverage_bps: 30_000,     // 3x
    price_band_bps: 100,          // 1% from mark
    min_caller_stake_bps: 1_000,  // caller keeps >= 10%
    profit_share_bps: 2_000,      // 20% of gains above high-water mark
    caller_notice_secs: 86_400,   // 24 hour exit notice (the minimum)
};

struct World {
    ctx: SdkLocalnetContext,
    keys: VaultKeys,
    caller: Pubkey,
    follower: Pubkey,
}

fn send(ctx: &mut SdkLocalnetContext, ixs: Vec<Instruction>, fee_payer_seed: &str) -> Result<Vec<String>, Vec<String>> {
    let mut all = vec![compute_budget(1_400_000)];
    all.extend(ixs);
    match ctx.try_send_instructions_with_metadata(all, fee_payer_seed) {
        Ok(meta) => Ok(meta.logs),
        Err(e) => Err(e.meta.logs),
    }
}

fn expect_err(r: Result<Vec<String>, Vec<String>>, name: &str) {
    match r {
        Ok(_) => panic!("expected {name}, but the transaction succeeded"),
        Err(logs) => assert!(
            logs.iter().any(|l| l.contains(name)),
            "expected error {name}, logs:\n{}",
            logs.join("\n")
        ),
    }
}

fn ok(r: Result<Vec<String>, Vec<String>>, what: &str) -> Vec<String> {
    r.unwrap_or_else(|logs| panic!("{what} failed:\n{}", logs.join("\n")))
}

fn setup() -> Option<World> {
    let Some(paths) = find_sdk_localnet_program_paths() else {
        // scripts/test.sh sets this, so a missing Phoenix binary is a failure there, not a silent pass.
        if std::env::var("RISE_SDK_LOCALNET_REQUIRE_PROGRAMS").is_ok() {
            panic!("Phoenix programs unavailable; set PHOENIX_MAINNET_BPF_PROGRAMS=1");
        }
        eprintln!("skipping: Phoenix programs unavailable (set PHOENIX_MAINNET_BPF_PROGRAMS=1)");
        return None;
    };
    let so = concat!(env!("CARGO_MANIFEST_DIR"), "/../target/test-deploy/coattail.so");
    assert!(std::path::Path::new(so).exists(), "run scripts/test.sh, which builds the test program");

    let mut ctx = SdkLocalnetContext::builder(paths)
        .extra_program(SdkLocalnetProgram::new(program_id(), so))
        .extra_program(SdkLocalnetProgram::new(cpi_probe_id(), concat!(env!("CARGO_MANIFEST_DIR"), "/../target/deploy/cpi_probe.so")))
        .build()
        .expect("local exchange");

    let caller = ctx.add_signer("caller", 10_000_000_000);
    let follower = ctx.add_signer("follower", 10_000_000_000);
    let usdc = ctx.fake_usdc_mint();
    for who in [caller, follower] {
        ctx.send_instructions(vec![create_ata_ix(ctx.signer_pubkey("payer"), who, usdc)], "payer", "ata");
        ctx.mint_fake_usdc_to_token_account(ata_address(&who, &usdc), 100_000 * USDC);
    }

    let keys = VaultKeys::new(&ctx, caller, VAULT_ID, SYMBOL);
    ok(send(&mut ctx, vec![keys.create_vault(VAULT_ID, MANDATE)], "caller"), "create_vault");

    // Phoenix onboarding registers the vault PDA's trader account and enables it. On mainnet this is
    // Phoenix's onboarding API; locally the harness plays the exchange's onboarder.
    ctx.add_pda_trader(keys.vault, 0).expect("onboard vault trader");

    ctx.set_mark_price(SYMBOL, 150.0).expect("mark");
    ctx.maker().place_levels(SYMBOL).expect("liquidity");
    Some(World { ctx, keys, caller, follower })
}

fn follower_share_account(w: &mut World) -> Pubkey {
    let payer = w.ctx.signer_pubkey("payer");
    w.ctx.send_instructions(vec![create_ata_ix(payer, w.follower, w.keys.share_mint)], "payer", "share ata");
    ata_address(&w.follower, &w.keys.share_mint)
}

#[test]
fn deposits_respect_caller_stake() {
    let Some(mut w) = setup() else { return };
    let shares_ata = follower_share_account(&mut w);

    // Before the caller has any stake, followers cannot deposit at all.
    expect_err(send(&mut w.ctx, vec![w.keys.deposit(w.follower, 100 * USDC)], "follower"), "VaultAtCapacity");

    ok(send(&mut w.ctx, vec![w.keys.caller_deposit(1_000 * USDC)], "caller"), "caller deposit");
    assert_eq!(w.keys.caller_shares(&w.ctx), 1_000 * USDC);

    // With a 10% minimum stake, $1,000 from the caller allows a $10,000 vault: $9,000 from followers.
    // (9,020 USDC buys 9,010.98 shares after the 0.1% entry spread: over the cap.)
    expect_err(send(&mut w.ctx, vec![w.keys.deposit(w.follower, 9_020 * USDC)], "follower"), "VaultAtCapacity");
    ok(send(&mut w.ctx, vec![w.keys.deposit(w.follower, 4_000 * USDC)], "follower"), "follower deposit");
    assert_eq!(token_balance(&w.ctx, &shares_ata), 3_996 * USDC, "4,000 USDC less the 0.1% entry spread");

    let margin = w.ctx.margin(&phoenix_actor(&w)).expect("margin");
    assert_eq!(margin.collateral_quote_lots, 5_000 * USDC as i64, "all deposits reach Phoenix");
}

#[test]
fn trades_are_mandate_checked() {
    let Some(mut w) = setup() else { return };
    follower_share_account(&mut w);
    ok(send(&mut w.ctx, vec![w.keys.caller_deposit(1_000 * USDC)], "caller"), "caller deposit");
    ok(send(&mut w.ctx, vec![w.keys.deposit(w.follower, 4_000 * USDC)], "follower"), "follower deposit");

    let ten_sol = units_to_lots(&w.ctx, SYMBOL, 10.0);
    let limit_ok = usd_to_ticks(&w.ctx, SYMBOL, 151.0); // +0.67% from the $150 mark
    let limit_far = usd_to_ticks(&w.ctx, SYMBOL, 153.0); // +2%, outside the 1% band

    // Only the caller can trade the vault.
    expect_err(
        send(&mut w.ctx, vec![w.keys.trade(w.follower, 0, ten_sol, limit_ok, false)], "follower"),
        "NotCaller",
    );
    // Orders priced far from the mark are refused (stops pump-and-dump fills).
    expect_err(
        send(&mut w.ctx, vec![w.keys.trade(w.caller, 0, ten_sol, limit_far, false)], "caller"),
        "OutsidePriceBand",
    );
    // 120 SOL at $150 is $18,000 on $5,000 of equity: 3.6x, above the 3x cap.
    let too_big = units_to_lots(&w.ctx, SYMBOL, 120.0);
    expect_err(
        send(&mut w.ctx, vec![w.keys.trade(w.caller, 0, too_big, limit_ok, false)], "caller"),
        "LeverageTooHigh",
    );

    // A normal trade goes through as one order for the whole vault.
    let logs = ok(send(&mut w.ctx, vec![w.keys.trade(w.caller, 0, ten_sol, limit_ok, false)], "caller"), "trade");
    eprintln!("trade logs:\n{}", logs.join("\n"));
    let pos = w.ctx.position(&phoenix_actor(&w), SYMBOL).expect("position");
    assert_eq!(pos.base_lots, ten_sol as i64, "vault holds the full position");
}

#[test]
fn followers_exit_pro_rata_and_caller_is_paid_only_on_profit() {
    let Some(mut w) = setup() else { return };
    let shares_ata = follower_share_account(&mut w);
    ok(send(&mut w.ctx, vec![w.keys.caller_deposit(1_000 * USDC)], "caller"), "caller deposit");
    ok(send(&mut w.ctx, vec![w.keys.deposit(w.follower, 4_000 * USDC)], "follower"), "follower deposit");

    let ten_sol = units_to_lots(&w.ctx, SYMBOL, 10.0);
    let open_limit = usd_to_ticks(&w.ctx, SYMBOL, 151.0);
    ok(send(&mut w.ctx, vec![w.keys.trade(w.caller, 0, ten_sol, open_limit, false)], "caller"), "open long");

    // SOL rallies 10%: the vault makes money, then the caller closes the position.
    w.ctx.set_mark_price(SYMBOL, 165.0).expect("mark up");
    w.ctx.maker().place_levels(SYMBOL).expect("liquidity");
    let close_limit = usd_to_ticks(&w.ctx, SYMBOL, 164.0);
    ok(send(&mut w.ctx, vec![w.keys.trade(w.caller, 1, ten_sol, close_limit, true)], "caller"), "close long");

    let usdc_before = token_balance(&w.ctx, &ata_address(&w.follower, &w.keys.usdc_mint));
    let follower_shares = token_balance(&w.ctx, &shares_ata);
    let caller_shares_before = w.keys.caller_shares(&w.ctx);
    ok(send(&mut w.ctx, vec![w.keys.withdraw(w.follower, follower_shares)], "follower"), "follower withdraw");
    let received = token_balance(&w.ctx, &ata_address(&w.follower, &w.keys.usdc_mint)) - usdc_before;

    // Profit share was paid to the caller as new shares, so the caller's share count grew.
    assert!(w.keys.caller_shares(&w.ctx) > caller_shares_before, "caller earned profit share");
    // The follower got more than they put in (minus fees and the 20% profit share).
    assert!(received > 4_000 * USDC, "follower received {received}");
    assert_eq!(mint_supply(&w.ctx, &w.keys.share_mint), 0);
    eprintln!("follower deposited 4000.00 USDC, withdrew {:.2} USDC", received as f64 / 1e6);
}

#[test]
fn caller_cannot_leave_without_notice() {
    let Some(mut w) = setup() else { return };
    follower_share_account(&mut w);
    ok(send(&mut w.ctx, vec![w.keys.caller_deposit(1_000 * USDC)], "caller"), "caller deposit");
    ok(send(&mut w.ctx, vec![w.keys.deposit(w.follower, 4_000 * USDC)], "follower"), "follower deposit");

    // No exit announced: caller funds are locked.
    expect_err(send(&mut w.ctx, vec![w.keys.caller_withdraw(100 * USDC)], "caller"), "NoPendingWithdrawal");
    // Announced, but the 24-hour notice has not passed.
    ok(send(&mut w.ctx, vec![w.keys.request_exit()], "caller"), "request exit");
    expect_err(send(&mut w.ctx, vec![w.keys.caller_withdraw(100 * USDC)], "caller"), "NoticePeriodActive");
    // A winding-down vault takes no new followers.
    expect_err(send(&mut w.ctx, vec![w.keys.deposit(w.follower, 100 * USDC)], "follower"), "WindingDown");
}

/// The vault's Phoenix account as a harness actor, for Hawkeye margin/position reads.
fn phoenix_actor(w: &World) -> phoenix_rise_litesvm_test::FixtureActor {
    let name = format!("pda:{}", w.keys.vault);
    w.ctx.actor(&name)
}

#[test]
fn caller_exits_after_notice_but_keeps_minimum_stake() {
    let Some(mut w) = setup() else { return };
    follower_share_account(&mut w);
    ok(send(&mut w.ctx, vec![w.keys.caller_deposit(1_000 * USDC)], "caller"), "caller deposit");
    ok(send(&mut w.ctx, vec![w.keys.deposit(w.follower, 4_000 * USDC)], "follower"), "follower deposit");
    ok(send(&mut w.ctx, vec![w.keys.request_exit()], "caller"), "request exit");

    // Move the chain clock past the 24-hour notice.
    let mut clock: solana_clock::Clock = w.ctx.svm.get_sysvar();
    clock.unix_timestamp += MANDATE.caller_notice_secs + 1;
    w.ctx.svm.set_sysvar(&clock);
    w.ctx.refresh_all_prices().expect("refresh prices");

    // Followers hold 4,000 shares; the caller must keep 10% of the vault: at least 445 shares.
    expect_err(send(&mut w.ctx, vec![w.keys.caller_withdraw(600 * USDC)], "caller"), "CallerStakeTooLow");
    let usdc = ata_address(&w.caller, &w.keys.usdc_mint);
    let before = token_balance(&w.ctx, &usdc);
    ok(send(&mut w.ctx, vec![w.keys.caller_withdraw(500 * USDC)], "caller"), "caller partial exit");
    assert!(token_balance(&w.ctx, &usdc) > before);
    assert_eq!(w.keys.caller_shares(&w.ctx), 500 * USDC);
}

#[test]
fn vault_must_name_the_market_it_trades() {
    let Some(mut w) = setup() else { return };
    // A second vault that claims a different asset id than its orderbook holds is refused, so the
    // price band and leverage cap always read the market that orders actually go to.
    let mut keys = VaultKeys::new(&w.ctx, w.caller, 2, SYMBOL);
    keys.asset_id = keys.asset_id.wrapping_add(1);
    expect_err(send(&mut w.ctx, vec![keys.create_vault(2, MANDATE)], "caller"), "MarketNotAllowed");
    // A spline that is not the market's own spline is refused too.
    let mut keys = VaultKeys::new(&w.ctx, w.caller, 3, SYMBOL);
    keys.spline = keys.perp_asset_map;
    expect_err(send(&mut w.ctx, vec![keys.create_vault(3, MANDATE)], "caller"), "MarketNotAllowed");
}

#[test]
fn vault_accounts_must_be_the_exchanges_own() {
    let Some(mut w) = setup() else { return };
    // Look-alike Phoenix accounts (here: the withdrawal queue and the global vault swapped for other
    // Phoenix accounts) are refused at creation, checked against Phoenix's global configuration.
    let mut keys = VaultKeys::new(&w.ctx, w.caller, 4, SYMBOL);
    keys.withdraw_queue = keys.perp_asset_map;
    expect_err(send(&mut w.ctx, vec![keys.create_vault(4, MANDATE)], "caller"), "PhoenixDataError");
    let mut keys = VaultKeys::new(&w.ctx, w.caller, 5, SYMBOL);
    keys.global_vault = keys.withdraw_queue;
    expect_err(send(&mut w.ctx, vec![keys.create_vault(5, MANDATE)], "caller"), "PhoenixDataError");
}

#[test]
fn withdrawing_mid_trade_closes_only_your_slice() {
    let Some(mut w) = setup() else { return };
    let shares_ata = follower_share_account(&mut w);
    ok(send(&mut w.ctx, vec![w.keys.caller_deposit(1_000 * USDC)], "caller"), "caller deposit");
    ok(send(&mut w.ctx, vec![w.keys.deposit(w.follower, 4_000 * USDC)], "follower"), "follower deposit");
    let forty_sol = units_to_lots(&w.ctx, SYMBOL, 40.0);
    let limit = usd_to_ticks(&w.ctx, SYMBOL, 151.0);
    ok(send(&mut w.ctx, vec![w.keys.trade(w.caller, 0, forty_sol, limit, false)], "caller"), "open long 40 SOL");

    // The follower owns 80% and withdraws half their shares (40% of the vault) while the vault is long.
    let half = token_balance(&w.ctx, &shares_ata) / 2;
    // Asking for more than the slice is worth is refused, and nothing changes.
    expect_err(send(&mut w.ctx, vec![w.keys.withdraw_min(w.follower, half, 10_000 * USDC)], "follower"), "SlippageExceeded");
    ok(send(&mut w.ctx, vec![w.keys.withdraw(w.follower, half)], "follower"), "follower withdraws half");

    // The program closed exactly the follower's slice (40% of 40 SOL = 16 SOL); 24 SOL stays open,
    // so the remaining holders keep the same exposure per share instead of absorbing extra leverage.
    // (The entry spread makes the follower's half 39.99% of the shares, so allow one lot of rounding.)
    let pos = w.ctx.position(&phoenix_actor(&w), SYMBOL).expect("position");
    assert!((pos.base_lots - units_to_lots(&w.ctx, SYMBOL, 24.0) as i64).abs() <= 1, "position {}", pos.base_lots);
}

#[test]
fn a_small_withdrawal_pays_only_for_its_own_slice() {
    let Some(mut w) = setup() else { return };
    let shares_ata = follower_share_account(&mut w);
    ok(send(&mut w.ctx, vec![w.keys.caller_deposit(1_000 * USDC)], "caller"), "caller deposit");
    ok(send(&mut w.ctx, vec![w.keys.deposit(w.follower, 4_000 * USDC)], "follower"), "follower deposit");
    // A large long: about 2.7x on 5,000 USDC.
    let buy = usd_to_ticks(&w.ctx, SYMBOL, 151.5);
    let six = units_to_lots(&w.ctx, SYMBOL, 6.0);
    for _ in 0..15 {
        ok(send(&mut w.ctx, vec![w.keys.trade(w.caller, 0, six, buy, false)], "caller"), "open");
        w.ctx.maker().place_levels(SYMBOL).expect("liquidity");
    }
    let actor = phoenix_actor(&w);
    let before = w.ctx.position(&actor, SYMBOL).expect("position");

    // A thin book, so closing even a small slice walks several levels.
    w.ctx.remove_spline_liquidity(SYMBOL).expect("pull spline");
    w.ctx.maker().cancel_levels(SYMBOL).expect("pull maker levels");
    w.ctx
        .maker()
        .place_levels_with(SYMBOL, MakerLiquidity::default().spread_bps(5).levels(4).base_size(1.0))
        .expect("thin bids");

    // The follower takes out 2% of their shares: a slice of about 1.4 SOL out of 90.
    let usdc = ata_address(&w.follower, &w.keys.usdc_mint);
    let got_before = token_balance(&w.ctx, &usdc);
    let shares = token_balance(&w.ctx, &shares_ata) / 50;
    ok(send(&mut w.ctx, vec![w.keys.withdraw(w.follower, shares)], "follower"), "small withdrawal at the default unwind limit");
    let received = token_balance(&w.ctx, &usdc) - got_before;
    let after = w.ctx.position(&actor, SYMBOL).expect("position");
    eprintln!(
        "position {} -> {} lots, mark {} -> {} ticks, received {:.6} USDC",
        before.base_lots,
        after.base_lots,
        before.mark_price_ticks,
        after.mark_price_ticks,
        received as f64 / 1e6
    );
    // 2% of the follower's ~80 USDC-per-share stake is ~80 USDC; the withdrawer pays their slice's
    // fill, the spread and Phoenix's fee, never the revaluation of the other 88 SOL.
    assert!(received >= 75 * USDC, "received {received}");
    assert!(after.base_lots < before.base_lots && after.base_lots > 0);
}

#[test]
fn a_donation_cannot_trap_the_last_holder() {
    let Some(mut w) = setup() else { return };
    ok(send(&mut w.ctx, vec![w.keys.caller_deposit(1_000 * USDC)], "caller"), "caller deposit");
    // Someone sends 1 micro-USDC straight to the vault's USDC account.
    w.ctx.mint_fake_usdc_to_token_account(w.keys.vault_usdc, 1);
    // The caller (only holder) can still take everything out after the notice period.
    ok(send(&mut w.ctx, vec![w.keys.request_exit()], "caller"), "request exit");
    let mut clock: solana_clock::Clock = w.ctx.svm.get_sysvar();
    clock.unix_timestamp += MANDATE.caller_notice_secs + 1;
    w.ctx.svm.set_sysvar(&clock);
    w.ctx.refresh_all_prices().expect("refresh prices");
    let all = w.keys.caller_shares(&w.ctx);
    ok(send(&mut w.ctx, vec![w.keys.caller_withdraw(all)], "caller"), "caller withdraws everything");
    assert_eq!(w.keys.caller_shares(&w.ctx), 0);
}

#[test]
fn dust_deposits_are_refused() {
    let Some(mut w) = setup() else { return };
    expect_err(send(&mut w.ctx, vec![w.keys.caller_deposit(USDC / 2)], "caller"), "BelowMinimumDeposit");
}

#[test]
fn an_exit_that_cannot_fully_close_is_refused() {
    let Some(mut w) = setup() else { return };
    let shares_ata = follower_share_account(&mut w);
    ok(send(&mut w.ctx, vec![w.keys.caller_deposit(1_000 * USDC)], "caller"), "caller deposit");
    ok(send(&mut w.ctx, vec![w.keys.deposit(w.follower, 4_000 * USDC)], "follower"), "follower deposit");
    let forty_sol = units_to_lots(&w.ctx, SYMBOL, 40.0);
    let limit = usd_to_ticks(&w.ctx, SYMBOL, 151.0);
    ok(send(&mut w.ctx, vec![w.keys.trade(w.caller, 0, forty_sol, limit, false)], "caller"), "open long 40 SOL");

    // Liquidity disappears: the follower's slice can't be sold inside the band. Paying out anyway
    // would leave the unsold part on the holders who stay, so the withdrawal reverts.
    w.ctx.remove_spline_liquidity(SYMBOL).expect("pull spline");
    w.ctx.maker().cancel_levels(SYMBOL).expect("pull maker levels");
    let half = token_balance(&w.ctx, &shares_ata) / 2;
    expect_err(send(&mut w.ctx, vec![w.keys.withdraw(w.follower, half)], "follower"), "UnwindIncomplete");

    // Nothing changed: the position is still 40 SOL and the follower still holds every share.
    // (With liquidity, the same withdrawal closes exactly the slice: see the test above.)
    let pos = w.ctx.position(&phoenix_actor(&w), SYMBOL).expect("position");
    assert_eq!(pos.base_lots, forty_sol as i64);
    assert_eq!(token_balance(&w.ctx, &shares_ata), half * 2);
}

#[test]
fn weak_mandates_are_refused() {
    let Some(mut w) = setup() else { return };
    // A 1% stake would let a vault grow to 100x the caller's own money.
    let keys = VaultKeys::new(&w.ctx, w.caller, 4, SYMBOL);
    expect_err(send(&mut w.ctx, vec![keys.create_vault(4, Mandate { min_caller_stake_bps: 100, ..MANDATE })], "caller"), "InvalidMandate");
    // Less than a day of exit notice gives followers too little time to react.
    let keys = VaultKeys::new(&w.ctx, w.caller, 5, SYMBOL);
    expect_err(send(&mut w.ctx, vec![keys.create_vault(5, Mandate { caller_notice_secs: 3_600, ..MANDATE })], "caller"), "InvalidMandate");
}

#[test]
fn withdrawal_charges_phoenix_fee_once() {
    let Some(mut w) = setup() else { return };
    let shares_ata = follower_share_account(&mut w);
    ok(send(&mut w.ctx, vec![w.keys.caller_deposit(1_000 * USDC)], "caller"), "caller deposit");
    ok(send(&mut w.ctx, vec![w.keys.deposit(w.follower, 4_000 * USDC)], "follower"), "follower deposit");
    let usdc = ata_address(&w.follower, &w.keys.usdc_mint);
    let before = token_balance(&w.ctx, &usdc);
    let shares = token_balance(&w.ctx, &shares_ata);
    ok(send(&mut w.ctx, vec![w.keys.withdraw(w.follower, shares)], "follower"), "follower withdraws all");
    let received = token_balance(&w.ctx, &usdc) - before;
    let charged = 4_000 * USDC - received;
    eprintln!("deposited 4000.000000, received {:.6}, charged {:.6} USDC", received as f64 / 1e6, charged as f64 / 1e6);
    // With no trades the costs are the 0.1% exit spread (about 4 USDC, kept by the vault for the
    // caller, who stays), what's left of the entry spread (the follower owned 80% of the vault, so got
    // most of their own back), and Phoenix's withdrawal fee (0.50 USDC today), charged once.
    assert!(charged <= 5 * USDC + 600_000, "charged {charged} micro-USDC: the fee was taken more than once");
    assert!(charged >= 4 * USDC, "charged {charged} micro-USDC: the spread wasn't applied");
}

#[test]
fn self_dealing_is_capped_per_day() {
    let Some(mut w) = setup() else { return };
    ok(send(&mut w.ctx, vec![w.keys.caller_deposit(1_000 * USDC)], "caller"), "caller deposit");
    // Round trips at the band edge: each one pays the spread away from the mark. A caller trading
    // against their own orders would do this on purpose; the daily cap (0.5% of equity) stops it.
    let size = units_to_lots(&w.ctx, SYMBOL, 6.0);
    let buy = usd_to_ticks(&w.ctx, SYMBOL, 151.5);
    let sell = usd_to_ticks(&w.ctx, SYMBOL, 148.5);
    let mut stopped_after = None;
    for i in 0..200 {
        let r = send(&mut w.ctx, vec![w.keys.trade(w.caller, 0, size, buy, false)], "caller");
        let r = match r { Ok(_) => send(&mut w.ctx, vec![w.keys.trade(w.caller, 1, size, sell, true)], "caller"), e => e };
        if let Err(logs) = r {
            assert!(logs.iter().any(|l| l.contains("TradeBudgetExceeded")), "unexpected failure:\n{}", logs.join("\n"));
            stopped_after = Some(i);
            break;
        }
        w.ctx.refresh_all_prices().expect("refresh");
    }
    let n = stopped_after.expect("the daily cap never triggered");
    eprintln!("daily cap stopped round trips after {n}");
    assert!(n >= 1, "an ordinary first round trip should fit in the cap");

    // Once those fills are more than 24 hours old (the window counts whole hours, so 25 is safe),
    // trading is allowed again.
    let mut clock: solana_clock::Clock = w.ctx.svm.get_sysvar();
    clock.unix_timestamp += 25 * 3_600;
    w.ctx.svm.set_sysvar(&clock);
    w.ctx.refresh_all_prices().expect("refresh prices");
    w.ctx.maker().place_levels(SYMBOL).expect("liquidity");
    let pos = w.ctx.position(&phoenix_actor(&w), SYMBOL).expect("position").base_lots;
    let (side, limit) = if pos > 0 { (1, sell) } else { (0, buy) };
    ok(send(&mut w.ctx, vec![w.keys.trade(w.caller, side, size, limit, pos != 0)], "caller"), "trade after the window resets");
}

#[test]
fn closing_skips_the_daily_cap_but_not_the_30_day_cap() {
    let Some(mut w) = setup() else { return };
    ok(send(&mut w.ctx, vec![w.keys.caller_deposit(1_000 * USDC)], "caller"), "caller deposit");
    let buy = usd_to_ticks(&w.ctx, SYMBOL, 151.5);
    let sell = usd_to_ticks(&w.ctx, SYMBOL, 148.5);
    let six = units_to_lots(&w.ctx, SYMBOL, 6.0);
    let one = units_to_lots(&w.ctx, SYMBOL, 1.0);
    let mut stopped_on = None;
    'days: for day in 0..10 {
        // Open a long at the normal book.
        w.ctx.maker().cancel_levels(SYMBOL).expect("reset maker");
        w.ctx.maker().place_levels(SYMBOL).expect("liquidity");
        if let Err(logs) = send(&mut w.ctx, vec![w.keys.trade(w.caller, 0, six, buy, false)], "caller") {
            assert!(logs.iter().any(|l| l.contains("MonthlyBudgetExceeded")), "unexpected failure:\n{}", logs.join("\n"));
            stopped_on = Some(day);
            break 'days;
        }

        // The only bids left are "the caller's own", resting 0.95% under the mark, inside the 1% band.
        w.ctx.remove_spline_liquidity(SYMBOL).expect("pull spline");
        w.ctx.maker().cancel_levels(SYMBOL).expect("pull maker levels");
        w.ctx
            .maker()
            .place_levels_with(SYMBOL, MakerLiquidity::default().spread_bps(95).levels(1).base_size(50.0))
            .expect("edge bids");

        // Reduce-only sells into those bids each hand ~0.95% of their size to the bidder. A day's
        // worth (6 SOL, ~1.3% of the vault's equity on the open and close) is past the daily opening
        // limit, but closing trades never face it, so the caller can always cut risk.
        fn held(w: &mut World) -> i64 {
            let actor = phoenix_actor(w);
            w.ctx.position(&actor, SYMBOL).map(|p| p.base_lots).unwrap_or(0)
        }
        assert!(held(&mut w) > 0, "the open didn't fill");
        while held(&mut w) > 0 {
            let lots = one.min(held(&mut w) as u64);
            if let Err(logs) = send(&mut w.ctx, vec![w.keys.trade(w.caller, 1, lots, sell, true)], "caller") {
                assert!(logs.iter().any(|l| l.contains("MonthlyBudgetExceeded")), "unexpected failure:\n{}", logs.join("\n"));
                stopped_on = Some(day);
                break 'days;
            }
        }
        assert_eq!(held(&mut w), 0, "closing was refused");

        if day == 0 {
            // New risk is still stopped at the daily opening limit.
            w.ctx.maker().cancel_levels(SYMBOL).expect("reset maker");
            w.ctx.maker().place_levels(SYMBOL).expect("liquidity");
            expect_err(send(&mut w.ctx, vec![w.keys.trade(w.caller, 0, one, buy, false)], "caller"), "TradeBudgetExceeded");
        }

        let mut clock: solana_clock::Clock = w.ctx.svm.get_sysvar();
        clock.unix_timestamp += 25 * 3_600;
        w.ctx.svm.set_sysvar(&clock);
        w.ctx.refresh_all_prices().expect("refresh prices");
    }
    // Doing it again the next day and the day after is what the 30-day cap (1% of the vault) stops.
    let day = stopped_on.expect("the 30-day cap never triggered");
    eprintln!("the 30-day cap stopped band-edge round trips on day {day}");
    assert!(day >= 1, "one day of closing at the band edge should fit");
}

#[test]
fn withdrawals_without_a_minimum_get_a_default_one() {
    let Some(mut w) = setup() else { return };
    let shares_ata = follower_share_account(&mut w);
    ok(send(&mut w.ctx, vec![w.keys.caller_deposit(1_000 * USDC)], "caller"), "caller deposit");
    ok(send(&mut w.ctx, vec![w.keys.deposit(w.follower, 4_000 * USDC)], "follower"), "follower deposit");
    let size = units_to_lots(&w.ctx, SYMBOL, 6.0);
    let buy = usd_to_ticks(&w.ctx, SYMBOL, 151.5);
    for _ in 0..3 {
        ok(send(&mut w.ctx, vec![w.keys.trade(w.caller, 0, size, buy, false)], "caller"), "open");
        w.ctx.maker().place_levels(SYMBOL).expect("liquidity");
    }

    // The only bids left rest 0.95% under the mark, inside the band: "the caller's own orders".
    w.ctx.remove_spline_liquidity(SYMBOL).expect("pull spline");
    w.ctx.maker().cancel_levels(SYMBOL).expect("pull maker levels");
    w.ctx
        .maker()
        .place_levels_with(SYMBOL, MakerLiquidity::default().spread_bps(95).levels(1).base_size(50.0))
        .expect("edge bids");

    // By default closing the slice may cost at most 0.5%, so it can't be filled that far from the
    // mark, whatever minimum payout the client passed...
    let shares = token_balance(&w.ctx, &shares_ata) / 2;
    expect_err(send(&mut w.ctx, vec![w.keys.withdraw(w.follower, shares)], "follower"), "UnwindTooCostly");
    expect_err(send(&mut w.ctx, vec![w.keys.withdraw_min(w.follower, shares, 1)], "follower"), "UnwindTooCostly");
    // ...but a follower who explicitly accepts up to the band can still leave.
    ok(send(&mut w.ctx, vec![w.keys.withdraw_with(w.follower, shares, 1, 100)], "follower"), "withdraw accepting the band");
}

#[test]
fn arena_accounts_must_be_phoenixs_own_headers() {
    let Some(mut w) = setup() else { return };
    ok(send(&mut w.ctx, vec![w.keys.caller_deposit(1_000 * USDC)], "caller"), "caller deposit");
    // Phoenix-owned, but not the trader index Phoenix's global configuration names.
    let mut swapped = w.keys.clone();
    swapped.gti = w.keys.atb.clone();
    let size = units_to_lots(&w.ctx, SYMBOL, 1.0);
    let limit = usd_to_ticks(&w.ctx, SYMBOL, 151.0);
    expect_err(send(&mut w.ctx, vec![swapped.trade(w.caller, 0, size, limit, false)], "caller"), "PhoenixDataError");
}

#[test]
fn a_trade_must_not_follow_other_programs() {
    let Some(mut w) = setup() else { return };
    ok(send(&mut w.ctx, vec![w.keys.caller_deposit(1_000 * USDC)], "caller"), "caller deposit");
    let size = units_to_lots(&w.ctx, SYMBOL, 1.0);
    let limit = usd_to_ticks(&w.ctx, SYMBOL, 151.0);
    // Anything but compute-budget instructions before the trade could reach Phoenix and move the
    // mark the cost cap measures against, so the trade is refused.
    let payer = w.ctx.signer_pubkey("payer");
    let usdc = w.ctx.fake_usdc_mint();
    let before = create_ata_ix(payer, w.caller, usdc);
    expect_err(send(&mut w.ctx, vec![before, w.keys.trade(w.caller, 0, size, limit, false)], "caller"), "TradeNotAlone");
    // Not even another Coattail instruction: a trade on another vault would reach Phoenix too.
    expect_err(send(&mut w.ctx, vec![w.keys.caller_deposit(10 * USDC), w.keys.trade(w.caller, 0, size, limit, false)], "caller"), "TradeNotAlone");
    // (send() puts a compute-budget instruction first, which is allowed.)
    ok(send(&mut w.ctx, vec![w.keys.trade(w.caller, 0, size, limit, false)], "caller"), "trade after compute budget");
}

#[test]
fn deposits_and_withdrawals_leave_a_spread_for_other_holders() {
    let Some(mut w) = setup() else { return };
    let shares_ata = follower_share_account(&mut w);
    ok(send(&mut w.ctx, vec![w.keys.caller_deposit(1_000 * USDC)], "caller"), "caller deposit");
    // The caller's first deposit is priced 1:1; the follower's pays the 0.1% entry spread.
    ok(send(&mut w.ctx, vec![w.keys.deposit(w.follower, 1_000 * USDC)], "follower"), "follower deposit");
    let shares = token_balance(&w.ctx, &shares_ata);
    assert_eq!(shares, 999 * USDC, "1,000 USDC buys 999 shares at 1.0 after the spread");
}

/// Test-only program that forwards an instruction (programs/cpi-probe).
fn cpi_probe_id() -> Pubkey {
    "BzRdy9Ls9Dpp2H7Qtm2Ek3AYP1kg1ijb4mFqMT49XhaW".parse().unwrap()
}

#[test]
fn a_trade_called_from_another_program_is_refused() {
    let Some(mut w) = setup() else { return };
    ok(send(&mut w.ctx, vec![w.keys.caller_deposit(1_000 * USDC)], "caller"), "caller deposit");
    let size = units_to_lots(&w.ctx, SYMBOL, 1.0);
    let limit = usd_to_ticks(&w.ctx, SYMBOL, 151.0);
    // A wrapper program could move Phoenix's mark and then call `trade` inside one instruction, where
    // the earlier-instruction check can't see it. The caller's signature passes through, so only the
    // stack-height check stops it.
    let trade = w.keys.trade(w.caller, 0, size, limit, false);
    let mut data = anchor_disc("global:forward").to_vec();
    data.extend_from_slice(&(trade.data.len() as u32).to_le_bytes());
    data.extend_from_slice(&trade.data);
    let mut accounts = vec![AccountMeta::new_readonly(trade.program_id, false)];
    accounts.extend(trade.accounts.iter().cloned());
    let wrapped = Instruction { program_id: cpi_probe_id(), accounts, data };
    expect_err(send(&mut w.ctx, vec![wrapped], "caller"), "TradeNotAlone");
    // The same trade sent directly goes through.
    ok(send(&mut w.ctx, vec![trade], "caller"), "direct trade");
}

#[test]
fn deposits_and_withdrawals_must_run_alone() {
    let Some(mut w) = setup() else { return };
    ok(send(&mut w.ctx, vec![w.keys.caller_deposit(1_000 * USDC)], "caller"), "caller deposit");
    // Token-account setup may come first: the app creates the share account in the same transaction.
    let setup_ata = create_ata_ix(w.follower, w.follower, w.keys.share_mint);
    ok(send(&mut w.ctx, vec![setup_ata, w.keys.deposit(w.follower, 100 * USDC)], "follower"), "deposit after share-account setup");
    let shares = token_balance(&w.ctx, &ata_address(&w.follower, &w.keys.share_mint));

    // Anything that could move the mark first is refused. Here: deposit and withdraw in one
    // transaction, the shape of "deposit cheap, move the mark, withdraw dear".
    expect_err(
        send(&mut w.ctx, vec![w.keys.deposit(w.follower, 100 * USDC), w.keys.withdraw(w.follower, shares)], "follower"),
        "NotAlone",
    );
    // So is a withdrawal called from inside another program.
    let withdraw = w.keys.withdraw(w.follower, shares);
    let mut data = anchor_disc("global:forward").to_vec();
    data.extend_from_slice(&(withdraw.data.len() as u32).to_le_bytes());
    data.extend_from_slice(&withdraw.data);
    let mut accounts = vec![AccountMeta::new_readonly(withdraw.program_id, false)];
    accounts.extend(withdraw.accounts.iter().cloned());
    expect_err(send(&mut w.ctx, vec![Instruction { program_id: cpi_probe_id(), accounts, data }], "follower"), "NotAlone");
    // Sent on its own, it goes through.
    ok(send(&mut w.ctx, vec![withdraw], "follower"), "direct withdrawal");
}

fn anchor_disc(name: &str) -> [u8; 8] {
    let h = <sha2::Sha256 as sha2::Digest>::digest(name.as_bytes());
    h[..8].try_into().unwrap()
}

#[test]
fn a_flat_vault_can_be_wound_down_for_good() {
    let Some(mut w) = setup() else { return };
    let shares_ata = follower_share_account(&mut w);
    ok(send(&mut w.ctx, vec![w.keys.caller_deposit(1_000 * USDC)], "caller"), "caller deposit");
    ok(send(&mut w.ctx, vec![w.keys.deposit(w.follower, 4_000 * USDC)], "follower"), "follower deposit");
    let size = units_to_lots(&w.ctx, SYMBOL, 5.0);
    let buy = usd_to_ticks(&w.ctx, SYMBOL, 151.0);
    let sell = usd_to_ticks(&w.ctx, SYMBOL, 148.5);
    ok(send(&mut w.ctx, vec![w.keys.trade(w.caller, 0, size, buy, false)], "caller"), "open");

    // Not before an exit, nor before its notice is over.
    expect_err(send(&mut w.ctx, vec![w.keys.close_vault()], "caller"), "NoPendingWithdrawal");
    ok(send(&mut w.ctx, vec![w.keys.request_exit()], "caller"), "request exit");
    expect_err(send(&mut w.ctx, vec![w.keys.close_vault()], "caller"), "NoticePeriodActive");
    let mut clock: solana_clock::Clock = w.ctx.svm.get_sysvar();
    clock.unix_timestamp += MANDATE.caller_notice_secs + 1;
    w.ctx.svm.set_sysvar(&clock);
    w.ctx.refresh_all_prices().expect("refresh prices");
    w.ctx.maker().place_levels(SYMBOL).expect("liquidity");

    // Not while a position is open: the caller closes it first (reduce-only is still allowed).
    expect_err(send(&mut w.ctx, vec![w.keys.close_vault()], "caller"), "PositionOpen");
    ok(send(&mut w.ctx, vec![w.keys.trade(w.caller, 1, size, sell, true)], "caller"), "close position");
    ok(send(&mut w.ctx, vec![w.keys.close_vault()], "caller"), "close vault");

    // Closed for good: no trading, no new deposits, the exit can't be cancelled.
    expect_err(send(&mut w.ctx, vec![w.keys.trade(w.caller, 0, size, buy, false)], "caller"), "VaultClosed");
    expect_err(send(&mut w.ctx, vec![w.keys.cancel_exit()], "caller"), "NoPendingWithdrawal");
    expect_err(send(&mut w.ctx, vec![w.keys.caller_deposit(10 * USDC)], "caller"), "VaultClosed");
    expect_err(send(&mut w.ctx, vec![w.keys.deposit(w.follower, 10 * USDC)], "follower"), "VaultClosed");
    // The caller can take out the whole stake even though a follower remains...
    let all = w.keys.caller_shares(&w.ctx);
    ok(send(&mut w.ctx, vec![w.keys.caller_withdraw(all)], "caller"), "caller takes the whole stake");
    assert_eq!(w.keys.caller_shares(&w.ctx), 0);
    // ...and the follower can still leave with everything.
    let shares = token_balance(&w.ctx, &shares_ata);
    ok(send(&mut w.ctx, vec![w.keys.withdraw(w.follower, shares)], "follower"), "follower leaves");
}

#[test]
fn arena_accounts_must_belong_to_phoenix() {
    let Some(mut w) = setup() else { return };
    ok(send(&mut w.ctx, vec![w.keys.caller_deposit(1_000 * USDC)], "caller"), "caller deposit");
    let mut fake = w.keys.clone();
    fake.gti = vec![w.caller];
    let size = units_to_lots(&w.ctx, SYMBOL, 1.0);
    let limit = usd_to_ticks(&w.ctx, SYMBOL, 151.0);
    expect_err(send(&mut w.ctx, vec![fake.trade(w.caller, 0, size, limit, false)], "caller"), "PhoenixDataError");
}

/// Registers the program's builder key with Flight (fee in bps) and returns its Phoenix trader actor.
fn register_test_builder(w: &mut World, fee_bps: u64) -> phoenix_rise_litesvm_test::FixtureActor {
    use solana_signer::Signer;
    let builder = test_builder();
    w.ctx.init_flight(100);
    w.ctx.svm.airdrop(&builder.pubkey(), 1_000_000_000).expect("airdrop builder");
    let actor = w.ctx.add_pda_trader(builder.pubkey(), 0).expect("builder trader account");
    let trader = pk(&actor.trader_account);
    let tx = solana_transaction::Transaction::new_signed_with_payer(
        &[register_builder_ix(builder.pubkey(), trader, fee_bps)],
        Some(&builder.pubkey()),
        &[&builder],
        w.ctx.svm.latest_blockhash(),
    );
    w.ctx.svm.send_transaction(tx).unwrap_or_else(|e| panic!("register builder: {:#?}", e.meta.logs));
    actor
}

/// Phoenix holds back collateral moves for a while after a deposit, and Flight's fee is one.
fn let_deposits_settle(w: &mut World) {
    let clock: solana_clock::Clock = w.ctx.svm.get_sysvar();
    w.ctx.svm.warp_to_slot(clock.slot + 300);
    w.ctx.refresh_all_prices().expect("refresh prices");
}

#[test]
fn builder_fee_goes_to_coattail_through_flight() {
    use solana_signer::Signer;
    let Some(mut w) = setup() else { return };
    follower_share_account(&mut w);
    ok(send(&mut w.ctx, vec![w.keys.caller_deposit(1_000 * USDC)], "caller"), "caller deposit");
    ok(send(&mut w.ctx, vec![w.keys.deposit(w.follower, 4_000 * USDC)], "follower"), "follower deposit");
    let builder = register_test_builder(&mut w, 2);
    let builder_trader = pk(&builder.trader_account);
    let_deposits_settle(&mut w);

    let ten_sol = units_to_lots(&w.ctx, SYMBOL, 10.0);
    let limit = usd_to_ticks(&w.ctx, SYMBOL, 151.0);
    let before = w.ctx.margin(&builder).map(|m| m.collateral_quote_lots).unwrap_or(0);

    // Routing the builder fee anywhere but Coattail's builder is refused: a caller can't pay
    // themselves on the vault's volume.
    let other = w.ctx.add_pda_trader(w.caller, 0).expect("caller trader");
    let mut wrong = w.keys.trade(w.caller, 0, ten_sol, limit, false);
    wrong.accounts.extend(flight_metas(w.caller, pk(&other.trader_account)));
    expect_err(send(&mut w.ctx, vec![wrong], "caller"), "InvalidFlightRoute");

    let mut routed = w.keys.trade(w.caller, 0, ten_sol, limit, false);
    routed.accounts.extend(flight_metas(test_builder().pubkey(), builder_trader));
    let logs = ok(send(&mut w.ctx, vec![routed], "caller"), "trade through Flight");

    let pos = w.ctx.position(&phoenix_actor(&w), SYMBOL).expect("position");
    assert_eq!(pos.base_lots, ten_sol as i64, "the order filled for the vault");
    // Flight's fee transfer replaces Phoenix's fill report, so the program works the fill out itself.
    // Opening from flat, Phoenix's virtual quote moves by exactly what the fill paid.
    let ev = logs.iter().filter(|l| l.starts_with("Program data: ")).last().expect("Traded event");
    let raw = b64(&ev["Program data: ".len()..]);
    let reported = u64::from_le_bytes(raw[57..65].try_into().unwrap()) as i64;
    let paid = -pos.virtual_quote_lots;
    eprintln!("fill through Flight: paid {paid}, program worked out {reported}");
    assert!((reported - paid).abs() <= 1_000, "reconstructed fill {reported} vs paid {paid}");
    let after = w.ctx.margin(&builder).map(|m| m.collateral_quote_lots).unwrap_or(0);
    let fee = after - before;
    eprintln!("builder fee on a $1,500 fill at 2 bps: {} micro-USD", fee);
    // 10 SOL at about $150 = $1,500; 2 bps of that is about $0.30.
    assert!((250_000..=350_000).contains(&fee), "builder fee {fee}");

    // Without the Flight accounts the order goes straight to Phoenix, so closing never depends on Flight.
    let sell = usd_to_ticks(&w.ctx, SYMBOL, 149.0);
    ok(send(&mut w.ctx, vec![w.keys.trade(w.caller, 1, ten_sol, sell, true)], "caller"), "close without Flight");
}

#[test]
fn anyone_can_fire_a_reached_stop() {
    let Some(mut w) = setup() else { return };
    follower_share_account(&mut w);
    ok(send(&mut w.ctx, vec![w.keys.caller_deposit(1_000 * USDC)], "caller"), "caller deposit");
    ok(send(&mut w.ctx, vec![w.keys.deposit(w.follower, 4_000 * USDC)], "follower"), "follower deposit");
    let ten_sol = units_to_lots(&w.ctx, SYMBOL, 10.0);
    let buy = usd_to_ticks(&w.ctx, SYMBOL, 151.0);
    ok(send(&mut w.ctx, vec![w.keys.trade(w.caller, 0, ten_sol, buy, false)], "caller"), "buy");

    // Only the caller sets the stop.
    let stop_at = usd_to_ticks(&w.ctx, SYMBOL, 140.0);
    expect_err(send(&mut w.ctx, vec![w.keys.set_stop(w.follower, stop_at, true)], "follower"), "NotCaller");
    // A stop must protect the open position: one for a short is refused on a long.
    let short_stop = usd_to_ticks(&w.ctx, SYMBOL, 155.0);
    expect_err(send(&mut w.ctx, vec![w.keys.set_stop(w.caller, short_stop, false)], "caller"), "InvalidStop");

    ok(send(&mut w.ctx, vec![w.keys.set_stop(w.caller, stop_at, true)], "caller"), "set stop");
    assert_eq!(w.keys.stop_price(&w.ctx), stop_at);
    // Not reached at $150.
    expect_err(send(&mut w.ctx, vec![w.keys.trigger_stop(w.follower)], "follower"), "StopNotTriggered");

    // SOL falls through the stop; a follower fires it, with no help from the caller.
    w.ctx.set_mark_price(SYMBOL, 139.0).expect("mark down");
    let logs = ok(send(&mut w.ctx, vec![w.keys.trigger_stop(w.follower)], "follower"), "fire stop");
    assert!(logs.iter().any(|l| l.contains("Program data:")), "events emitted");
    let held = w.ctx.position(&phoenix_actor(&w), SYMBOL).map(|p| p.base_lots).unwrap_or(0);
    assert_eq!(held, 0, "the stop closed the whole position");
    assert_eq!(w.keys.stop_price(&w.ctx), 0, "a stop that closed everything is cleared");
    expect_err(send(&mut w.ctx, vec![w.keys.trigger_stop(w.follower)], "follower"), "StopNotTriggered");
}

#[test]
fn a_stop_is_cleared_when_its_position_closes() {
    let Some(mut w) = setup() else { return };
    follower_share_account(&mut w);
    ok(send(&mut w.ctx, vec![w.keys.caller_deposit(1_000 * USDC)], "caller"), "caller deposit");
    ok(send(&mut w.ctx, vec![w.keys.deposit(w.follower, 4_000 * USDC)], "follower"), "follower deposit");
    let ten = units_to_lots(&w.ctx, SYMBOL, 10.0);
    let one = units_to_lots(&w.ctx, SYMBOL, 1.0);
    let buy = usd_to_ticks(&w.ctx, SYMBOL, 151.0);
    let sell = usd_to_ticks(&w.ctx, SYMBOL, 149.0);
    ok(send(&mut w.ctx, vec![w.keys.trade(w.caller, 0, ten, buy, false)], "caller"), "buy");
    let stop_at = usd_to_ticks(&w.ctx, SYMBOL, 140.0);
    ok(send(&mut w.ctx, vec![w.keys.set_stop(w.caller, stop_at, true)], "caller"), "set stop");

    // Trimming the long keeps the stop; closing it clears it.
    ok(send(&mut w.ctx, vec![w.keys.trade(w.caller, 1, one, sell, true)], "caller"), "trim");
    assert_eq!(w.keys.stop_price(&w.ctx), stop_at, "a stop survives a partial close");
    let rest = ten - one;
    ok(send(&mut w.ctx, vec![w.keys.trade(w.caller, 1, rest, sell, true)], "caller"), "close");
    assert_eq!(w.keys.stop_price(&w.ctx), 0, "closing the position clears its stop");

    // So once SOL is below the old stop, a new long can't be closed by it.
    w.ctx.set_mark_price(SYMBOL, 139.0).expect("mark down");
    w.ctx.maker().place_levels(SYMBOL).expect("liquidity");
    let buy_low = usd_to_ticks(&w.ctx, SYMBOL, 140.0);
    ok(send(&mut w.ctx, vec![w.keys.trade(w.caller, 0, one, buy_low, false)], "caller"), "new long");
    expect_err(send(&mut w.ctx, vec![w.keys.trigger_stop(w.follower)], "follower"), "StopNotTriggered");
}

#[test]
fn a_caller_can_only_tighten_a_stop() {
    let Some(mut w) = setup() else { return };
    follower_share_account(&mut w);
    ok(send(&mut w.ctx, vec![w.keys.caller_deposit(1_000 * USDC)], "caller"), "caller deposit");
    ok(send(&mut w.ctx, vec![w.keys.deposit(w.follower, 4_000 * USDC)], "follower"), "follower deposit");
    let [p135, p140, p145, p151, p155] = [135.0, 140.0, 145.0, 151.0, 155.0].map(|usd| usd_to_ticks(&w.ctx, SYMBOL, usd));

    // No position, nothing to protect.
    expect_err(send(&mut w.ctx, vec![w.keys.set_stop(w.caller, p140, true)], "caller"), "InvalidStop");
    let ten = units_to_lots(&w.ctx, SYMBOL, 10.0);
    ok(send(&mut w.ctx, vec![w.keys.trade(w.caller, 0, ten, p151, false)], "caller"), "buy");

    // A stop the mark has already passed would fire at once, into whoever is quoting: refused.
    expect_err(send(&mut w.ctx, vec![w.keys.set_stop(w.caller, p155, true)], "caller"), "StopAlreadyReached");
    ok(send(&mut w.ctx, vec![w.keys.set_stop(w.caller, p140, true)], "caller"), "set stop");
    // Followers can rely on it: it can't be loosened or removed while it protects the long.
    expect_err(send(&mut w.ctx, vec![w.keys.set_stop(w.caller, p135, true)], "caller"), "StopCanOnlyTighten");
    expect_err(send(&mut w.ctx, vec![w.keys.set_stop(w.caller, 0, true)], "caller"), "StopCanOnlyTighten");
    // Tightening is fine.
    ok(send(&mut w.ctx, vec![w.keys.set_stop(w.caller, p145, true)], "caller"), "tighten");
    assert_eq!(w.keys.stop_price(&w.ctx), p145);
}

#[test]
fn a_stop_can_close_in_pieces() {
    let Some(mut w) = setup() else { return };
    follower_share_account(&mut w);
    ok(send(&mut w.ctx, vec![w.keys.caller_deposit(1_000 * USDC)], "caller"), "caller deposit");
    ok(send(&mut w.ctx, vec![w.keys.deposit(w.follower, 4_000 * USDC)], "follower"), "follower deposit");
    let ten = units_to_lots(&w.ctx, SYMBOL, 10.0);
    let four = units_to_lots(&w.ctx, SYMBOL, 4.0);
    let buy = usd_to_ticks(&w.ctx, SYMBOL, 151.0);
    ok(send(&mut w.ctx, vec![w.keys.trade(w.caller, 0, ten, buy, false)], "caller"), "buy");
    let stop_at = usd_to_ticks(&w.ctx, SYMBOL, 140.0);
    ok(send(&mut w.ctx, vec![w.keys.set_stop(w.caller, stop_at, true)], "caller"), "set stop");
    w.ctx.set_mark_price(SYMBOL, 139.0).expect("mark down");
    let held = |w: &mut World| {
        let actor = phoenix_actor(w);
        w.ctx.position(&actor, SYMBOL).map(|p| p.base_lots).unwrap_or(0)
    };

    ok(send(&mut w.ctx, vec![w.keys.trigger_stop_part(w.follower, four)], "follower"), "first piece");
    assert_eq!(held(&mut w), (ten - four) as i64, "only the piece closed");
    assert_eq!(w.keys.stop_price(&w.ctx), stop_at, "the stop stays until the vault is flat");
    w.ctx.maker().place_levels(SYMBOL).expect("liquidity");
    ok(send(&mut w.ctx, vec![w.keys.trigger_stop(w.follower)], "follower"), "the rest");
    assert_eq!(held(&mut w), 0);
    assert_eq!(w.keys.stop_price(&w.ctx), 0);
}

#[test]
fn a_stop_still_closes_after_the_30_day_cap_is_used_up() {
    let Some(mut w) = setup() else { return };
    follower_share_account(&mut w);
    ok(send(&mut w.ctx, vec![w.keys.caller_deposit(1_000 * USDC)], "caller"), "caller deposit");
    ok(send(&mut w.ctx, vec![w.keys.deposit(w.follower, 4_000 * USDC)], "follower"), "follower deposit");
    fn held(w: &mut World) -> i64 {
        let actor = phoenix_actor(w);
        w.ctx.position(&actor, SYMBOL).map(|p| p.base_lots).unwrap_or(0)
    }

    // Build a 42 SOL long (about 1.3x), skipping a day whenever the daily opening limit is reached.
    let buy = usd_to_ticks(&w.ctx, SYMBOL, 151.5);
    let six = units_to_lots(&w.ctx, SYMBOL, 6.0);
    let target = units_to_lots(&w.ctx, SYMBOL, 42.0) as i64;
    for _ in 0..40 {
        if held(&mut w) >= target {
            break;
        }
        w.ctx.maker().cancel_levels(SYMBOL).expect("reset maker");
        w.ctx.maker().place_levels(SYMBOL).expect("liquidity");
        if let Err(logs) = send(&mut w.ctx, vec![w.keys.trade(w.caller, 0, six, buy, false)], "caller") {
            assert!(logs.iter().any(|l| l.contains("TradeBudgetExceeded")), "unexpected failure:\n{}", logs.join("\n"));
            let mut clock: solana_clock::Clock = w.ctx.svm.get_sysvar();
            clock.unix_timestamp += 25 * 3_600;
            w.ctx.svm.set_sysvar(&clock);
            w.ctx.refresh_all_prices().expect("refresh prices");
        }
    }
    assert!(held(&mut w) >= target, "couldn't build the position");

    // The caller sells into "their own" bids 0.95% under the mark until the 30-day cap refuses,
    // with most of the position still open.
    w.ctx.remove_spline_liquidity(SYMBOL).expect("pull spline");
    w.ctx.maker().cancel_levels(SYMBOL).expect("pull maker levels");
    w.ctx
        .maker()
        .place_levels_with(SYMBOL, MakerLiquidity::default().spread_bps(95).levels(1).base_size(200.0))
        .expect("edge bids");
    let sell = usd_to_ticks(&w.ctx, SYMBOL, 148.5);
    let one = units_to_lots(&w.ctx, SYMBOL, 1.0);
    let mut refused = false;
    while held(&mut w) > 0 {
        if let Err(logs) = send(&mut w.ctx, vec![w.keys.trade(w.caller, 1, one, sell, true)], "caller") {
            assert!(logs.iter().any(|l| l.contains("MonthlyBudgetExceeded")), "unexpected failure:\n{}", logs.join("\n"));
            refused = true;
            break;
        }
    }
    assert!(refused, "the 30-day cap never refused");
    let left = held(&mut w);
    assert!(left > 0, "the position closed before the cap was used up");

    // The caller's stop sits just under the mark; SOL dips through it and a follower fires it. It
    // closes everything left, on the stop reserve.
    let stop_at = usd_to_ticks(&w.ctx, SYMBOL, 149.9);
    ok(send(&mut w.ctx, vec![w.keys.set_stop(w.caller, stop_at, true)], "caller"), "set stop");
    w.ctx.set_mark_price(SYMBOL, 149.8).expect("mark down");
    ok(send(&mut w.ctx, vec![w.keys.trigger_stop(w.follower)], "follower"), "fire stop past the 30-day cap");
    assert_eq!(held(&mut w), 0, "the stop closed what the cap had left open");
}

/// Decodes standard base64 (Anchor event logs).
fn b64(s: &str) -> Vec<u8> {
    let t = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = vec![];
    let mut buf = 0u32;
    let mut n = 0;
    for c in s.bytes() {
        if c == b'=' { break; }
        let v = t.iter().position(|&x| x == c).unwrap() as u32;
        buf = (buf << 6) | v;
        n += 6;
        if n >= 8 { n -= 8; out.push((buf >> n) as u8); buf &= (1 << n) - 1; }
    }
    out
}
