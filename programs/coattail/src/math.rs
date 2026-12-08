//! Pure vault accounting. No Solana types here so it can be unit-tested with `cargo test`.
//!
//! Units:
//! - USDC amounts are in micro-USDC (6 decimals), `u64`.
//! - Shares are an SPL token with 6 decimals. The first deposit mints 1 share per micro-USDC.
//! - Per-share values (NAV per share, high-water mark) are scaled by `PRICE_SCALE`.
//! - Ratios are in basis points (`BPS` = 100%).

pub const BPS: u128 = 10_000;
pub const PRICE_SCALE: u128 = 1_000_000_000_000; // 1e12

fn to_u64(v: u128) -> Option<u64> {
    u64::try_from(v).ok()
}

/// Shares to mint for a deposit of `amount` given the vault's current `equity` and share `supply`.
/// Rounds down, so rounding always favours existing holders.
pub fn shares_for_deposit(amount: u64, equity: u64, supply: u64) -> Option<u64> {
    if supply == 0 {
        return Some(amount);
    }
    if equity == 0 {
        // Shares exist but the vault is worth nothing: refuse, depositor would be diluted by old holders.
        return None;
    }
    to_u64((amount as u128).checked_mul(supply as u128)? / equity as u128)
}

/// USDC owed for burning `shares`. Rounds down in favour of the vault.
pub fn usdc_for_shares(shares: u64, equity: u64, supply: u64) -> Option<u64> {
    if supply == 0 || shares > supply {
        return None;
    }
    to_u64((shares as u128).checked_mul(equity as u128)? / supply as u128)
}

/// NAV per share scaled by `PRICE_SCALE`. Defined as 1.0 for an empty vault.
pub fn nav_per_share(equity: u64, supply: u64) -> Option<u128> {
    if supply == 0 {
        return Some(PRICE_SCALE);
    }
    (equity as u128).checked_mul(PRICE_SCALE)?.checked_div(supply as u128)
}

/// Profit share above a high-water mark, paid by minting new shares to the caller.
///
/// Returns `(fee_shares, new_high_water_mark)`. If NAV per share is not above the
/// high-water mark, no fee is due and the mark is unchanged.
pub fn performance_fee(
    equity: u64,
    supply: u64,
    high_water_mark: u128,
    fee_bps: u16,
) -> Option<(u64, u128)> {
    if supply == 0 || fee_bps == 0 {
        return Some((0, high_water_mark.max(nav_per_share(equity, supply)?)));
    }
    let nav = nav_per_share(equity, supply)?;
    if nav <= high_water_mark {
        return Some((0, high_water_mark));
    }
    // Total gain above the mark, in micro-USDC.
    let gain = (nav - high_water_mark).checked_mul(supply as u128)? / PRICE_SCALE;
    let fee_value = gain.checked_mul(fee_bps as u128)? / BPS;
    if fee_value == 0 {
        return Some((0, nav));
    }
    // Mint s shares so the caller's new shares are worth fee_value:
    // s / (supply + s) * equity = fee_value  =>  s = fee_value * supply / (equity - fee_value)
    let denom = (equity as u128).checked_sub(fee_value)?;
    if denom == 0 {
        return None;
    }
    let fee_shares = fee_value.checked_mul(supply as u128)? / denom;
    let new_supply = (supply as u128).checked_add(fee_shares)?;
    let new_mark = (equity as u128).checked_mul(PRICE_SCALE)? / new_supply;
    Some((to_u64(fee_shares)?, new_mark))
}

/// True if the caller still owns at least `min_stake_bps` of all shares.
pub fn caller_stake_ok(caller_shares: u64, supply: u64, min_stake_bps: u16) -> bool {
    if supply == 0 {
        return true;
    }
    (caller_shares as u128) * BPS >= (supply as u128) * (min_stake_bps as u128)
}

/// Largest total share supply the vault may reach given the caller's stake.
/// With a 10% minimum stake the vault can hold at most 10x the caller's shares.
pub fn max_supply(caller_shares: u64, min_stake_bps: u16) -> Option<u64> {
    if min_stake_bps == 0 {
        return Some(u64::MAX);
    }
    to_u64((caller_shares as u128).checked_mul(BPS)? / min_stake_bps as u128)
}

/// True if `price` is within `band_bps` of `mark`.
pub fn within_band(price: u64, mark: u64, band_bps: u16) -> bool {
    if mark == 0 {
        return false;
    }
    let diff = (price as i128 - mark as i128).unsigned_abs();
    diff * BPS <= (mark as u128) * (band_bps as u128)
}

/// True if `notional / equity <= max_leverage_bps / BPS`.
pub fn leverage_ok(notional: u64, equity: u64, max_leverage_bps: u32) -> bool {
    if notional == 0 {
        return true;
    }
    if equity == 0 {
        return false;
    }
    (notional as u128) * BPS <= (equity as u128) * (max_leverage_bps as u128)
}

/// A withdrawer's pro-rata slice of the open position, in base lots (rounded down).
pub fn pro_rata_lots(position_abs: u64, shares: u64, total_shares: u64) -> Option<u64> {
    if total_shares == 0 {
        return None;
    }
    to_u64((position_abs as u128).checked_mul(shares as u128)? / total_shares as u128)
}

/// Worst acceptable price for an order that stays inside the band around `mark`.
/// Buying (`up`): at most mark * (1 + band). Selling: at least mark * (1 - band).
pub fn band_edge(mark: u64, band_bps: u16, up: bool) -> Option<u64> {
    let m = mark as u128;
    let b = band_bps as u128;
    if up {
        to_u64(m.checked_mul(BPS + b)? / BPS)
    } else {
        // Round up so the price never falls below the band.
        to_u64((m.checked_mul(BPS.checked_sub(b)?)? + BPS - 1) / BPS)
    }
}

/// Largest total cost of fills away from the pre-trade mark a vault may pay per day: 0.5% of its
/// equity. Ordinary spread costs stay well inside it; a caller trading against their own orders at
/// the band edge, trade after trade, hits it quickly. Trades that add risk stop here.
pub const MAX_DAILY_TRADE_COST_BPS: u64 = 50;

/// Entry and exit spread (0.1%), kept by the vault for the other holders. Deposits and withdrawals
/// are priced at Phoenix's mark; the spread makes a round trip timed against a lagging mark cost more
/// than it could take from the holders who stay.
pub const SPREAD_BPS: u64 = 10;

pub fn after_spread(x: u64) -> u64 {
    x - ((x as u128 * SPREAD_BPS as u128) / BPS) as u64
}

/// How much to raise the high-water mark (per share, PRICE_SCALE) when the vault keeps `kept` of
/// spread with `total_after` shares outstanding, so the caller's profit share never applies to
/// spread income, only to trading gains.
pub fn hwm_lift(kept: u64, total_after: u64) -> u128 {
    if total_after == 0 {
        0
    } else {
        (kept as u128 * PRICE_SCALE) / total_after as u128
    }
}

/// Unless the withdrawer accepts more, closing their slice may cost at most this much of its value at
/// the mark (0.5%).
pub const DEFAULT_MAX_UNWIND_COST_BPS: u16 = 50;

/// The unwind cost limit a withdrawal gets: the default when it names none, never more than the band.
pub fn unwind_limit_bps(requested: u16, band_bps: u16) -> u16 {
    let want = if requested == 0 { DEFAULT_MAX_UNWIND_COST_BPS } else { requested };
    want.min(band_bps)
}

/// Hourly buckets kept: the current hour plus the 24 before it.
pub const BUDGET_HOURS: usize = 25;

/// Move the bucket ring forward to `now_hour`, clearing hours that fell out of the window, and
/// return the total cost still inside it.
/// Works for any ring of `N` buckets (hours for the daily cap, days for the 30-day one).
pub fn roll_budget<const N: usize>(buckets: &mut [u64; N], last_hour: i64, now_hour: i64) -> u64 {
    if now_hour > last_hour {
        if now_hour - last_hour >= N as i64 {
            *buckets = [0; N];
        } else {
            for h in (last_hour + 1)..=now_hour {
                buckets[h.rem_euclid(N as i64) as usize] = 0;
            }
        }
    }
    buckets.iter().fold(0u64, |s, b| s.saturating_add(*b))
}

/// What a fill cost the vault versus the mark read before the order, in quote lots: buying above or
/// selling below the mark costs; the better side counts as zero.
pub fn fill_cost(buy: bool, filled_base_lots: u64, filled_quote_lots: u64, mark_ticks: u64, tick_size: u64) -> Option<u64> {
    let at_mark = (filled_base_lots as u128).checked_mul(mark_ticks as u128)?.checked_mul(tick_size as u128)?;
    let paid = filled_quote_lots as u128;
    let cost = if buy { paid.saturating_sub(at_mark) } else { at_mark.saturating_sub(paid) };
    u64::try_from(cost).ok()
}

/// The daily allowance for a vault with this much equity (quote lots).
pub fn trade_budget_cap(equity: u64) -> u64 {
    ((equity as u128 * MAX_DAILY_TRADE_COST_BPS as u128) / BPS as u128) as u64
}


/// How much a position valued at `position_value` (quote lots, signed: negative is short) at
/// `from_mark` would change in value at `to_mark`. Used to value the vault after an order at the
/// mark read before it, so an order's cost is only its own fill and fees, never the revaluation of
/// the rest of the position when the order itself moves Phoenix's mark.
pub fn revalue(position_value: i64, from_mark: u64, to_mark: u64) -> Option<i128> {
    if from_mark == 0 {
        return None;
    }
    let pv = position_value as i128;
    pv.checked_mul(to_mark as i128 - from_mark as i128)?.checked_div(from_mark as i128)
}

/// Daily buckets kept for the 30-day cap: the current day plus the 30 before it.
pub const BUDGET_DAYS: usize = 31;
/// What fills away from the mark may hand to counterparties over any 30 days: 1% of the vault.
/// The demo vault's ordinary trading used about a quarter of that in four weeks.
/// The daily caps stop a caller draining the vault quickly; this stops them doing it day after day.
/// Only the price paid away from the mark counts here, not Phoenix's fees, because that is the part
/// a counterparty (possibly the caller) receives.
pub const MAX_30_DAY_COST_BPS: u64 = 100;

/// The 30-day ceiling for a vault with this much equity (quote lots).
pub fn monthly_budget_cap(equity: u64) -> u64 {
    ((equity as u128 * MAX_30_DAY_COST_BPS as u128) / BPS as u128) as u64
}

/// A further allowance on the 30-day cap that only a triggered stop may use, so a stop still closes
/// the position after the caller has used up the cap, by accident or on purpose. 0.5% covers closing
/// a 3x position about 17 bps from the mark. A caller who fires their own stops could hand away at
/// most this much more, so the worst case over 30 days is 1.5% of the vault.
pub const STOP_RESERVE_30_DAY_COST_BPS: u64 = 50;

/// The 30-day ceiling a triggered stop is held to: the ordinary cap plus the stop reserve.
pub fn stop_budget_cap(equity: u64) -> u64 {
    ((equity as u128 * (MAX_30_DAY_COST_BPS + STOP_RESERVE_30_DAY_COST_BPS) as u128) / BPS as u128) as u64
}

#[cfg(test)]
mod tests {
    use super::*;

    const USDC: u64 = 1_000_000;

    #[test]
    fn first_deposit_is_one_to_one() {
        assert_eq!(shares_for_deposit(100 * USDC, 0, 0), Some(100 * USDC));
    }

    #[test]
    fn deposit_after_gain_gets_fewer_shares() {
        // Vault grew from 100 to 110 USDC with 100 shares; 11 USDC buys 10 shares.
        assert_eq!(shares_for_deposit(11 * USDC, 110 * USDC, 100 * USDC), Some(10 * USDC));
    }

    #[test]
    fn deposit_into_worthless_vault_is_refused() {
        assert_eq!(shares_for_deposit(10 * USDC, 0, 100 * USDC), None);
    }

    #[test]
    fn withdrawal_is_pro_rata() {
        assert_eq!(usdc_for_shares(25 * USDC, 120 * USDC, 100 * USDC), Some(30 * USDC));
        assert_eq!(usdc_for_shares(101 * USDC, 120 * USDC, 100 * USDC), None);
    }

    #[test]
    fn deposit_then_withdraw_never_profits_from_rounding() {
        let (equity, supply) = (1_000_003u64, 999_999u64);
        let s = shares_for_deposit(7, equity, supply).unwrap();
        let back = usdc_for_shares(s, equity + 7, supply + s).unwrap();
        assert!(back <= 7);
    }

    #[test]
    fn no_fee_below_high_water_mark() {
        let hwm = PRICE_SCALE * 12 / 10; // 1.2
        assert_eq!(performance_fee(110 * USDC, 100 * USDC, hwm, 2_000), Some((0, hwm)));
    }

    #[test]
    fn fee_is_share_of_gain_only() {
        // 100 shares, NAV 1.0 -> 1.5. Gain 50 USDC, 20% fee = 10 USDC worth of new shares.
        let (fee_shares, new_hwm) =
            performance_fee(150 * USDC, 100 * USDC, PRICE_SCALE, 2_000).unwrap();
        let fee_value = usdc_for_shares(fee_shares, 150 * USDC, 100 * USDC + fee_shares).unwrap();
        assert!((fee_value as i64 - 10 * USDC as i64).abs() <= 1);
        // Followers keep 140 USDC of value, NAV per share becomes 1.4.
        assert_eq!(new_hwm / (PRICE_SCALE / 100), 140);
    }

    #[test]
    fn fee_not_charged_twice_for_same_gain() {
        let (s1, hwm1) = performance_fee(150 * USDC, 100 * USDC, PRICE_SCALE, 2_000).unwrap();
        let (s2, hwm2) = performance_fee(150 * USDC, 100 * USDC + s1, hwm1, 2_000).unwrap();
        assert_eq!(s2, 0);
        assert_eq!(hwm1, hwm2);
    }

    #[test]
    fn caller_stake_and_capacity() {
        assert!(caller_stake_ok(10, 100, 1_000));
        assert!(!caller_stake_ok(9, 100, 1_000));
        assert_eq!(max_supply(50 * USDC, 1_000), Some(500 * USDC));
    }

    #[test]
    fn price_band() {
        assert!(within_band(100_500, 100_000, 50)); // +0.5%
        assert!(!within_band(100_501, 100_000, 50));
        assert!(within_band(99_500, 100_000, 50));
        assert!(!within_band(100_000, 0, 50));
    }

    #[test]
    fn pro_rata_slice_of_position() {
        // 20 SOL (2000 lots), withdrawing 800 of 2000 shares closes 40%: 800 lots.
        assert_eq!(pro_rata_lots(2_000, 800, 2_000), Some(800));
        assert_eq!(pro_rata_lots(2_000, 1, 3), Some(666));
        assert_eq!(pro_rata_lots(0, 5, 10), Some(0));
        assert_eq!(pro_rata_lots(10, 5, 0), None);
    }

    #[test]
    fn band_edges_stay_inside_the_band() {
        let mark = 6_201; // $62.01 in ticks
        let up = band_edge(mark, 100, true).unwrap();
        let down = band_edge(mark, 100, false).unwrap();
        assert!(within_band(up, mark, 100) && within_band(down, mark, 100));
        assert_eq!(up, 6_263);
        assert_eq!(down, 6_139);
    }

    #[test]
    fn leverage_cap() {
        assert!(leverage_ok(300 * USDC, 100 * USDC, 30_000)); // 3x
        assert!(!leverage_ok(301 * USDC, 100 * USDC, 30_000));
        assert!(leverage_ok(0, 0, 30_000));
        assert!(!leverage_ok(1, 0, 30_000));
    }

    #[test]
    fn fill_cost_counts_only_the_worse_side_of_the_mark() {
        // 10 SOL (1000 lots) at a $62.00 mark (6200 ticks, tick size 100): $620 at the mark.
        let at_mark = 1000 * 6200 * 100;
        assert_eq!(fill_cost(true, 1000, at_mark + 5 * USDC, 6200, 100), Some(5 * USDC));
        assert_eq!(fill_cost(true, 1000, at_mark - 5 * USDC, 6200, 100), Some(0));
        assert_eq!(fill_cost(false, 1000, at_mark - 3 * USDC, 6200, 100), Some(3 * USDC));
        assert_eq!(fill_cost(false, 1000, at_mark + 3 * USDC, 6200, 100), Some(0));
    }

    #[test]
    fn daily_budget_is_half_a_percent_of_equity() {
        assert_eq!(trade_budget_cap(10_000 * USDC), 50 * USDC);
    }

    #[test]
    fn budget_window_keeps_the_last_24_hours() {
        let mut b = [0u64; BUDGET_HOURS];
        // Fresh account: hour 0, so everything is cleared.
        assert_eq!(roll_budget(&mut b, 0, 1_000), 0);
        b[(1_000 % 25) as usize] = 7;
        // 24 hours later the cost still counts.
        assert_eq!(roll_budget(&mut b, 1_000, 1_024), 7);
        b[(1_024 % 25) as usize] += 3;
        // At hour 1025 the bucket from hour 1000 is reused and cleared; hour 1024 remains.
        assert_eq!(roll_budget(&mut b, 1_024, 1_025), 3);
        // A long gap clears everything.
        assert_eq!(roll_budget(&mut b, 1_025, 2_000), 0);
    }

    #[test]
    fn closing_trades_have_headroom_above_the_opening_limit() {
        assert_eq!(monthly_budget_cap(10_000 * USDC), 100 * USDC);
        assert_eq!(stop_budget_cap(10_000 * USDC), 150 * USDC);
    }

    #[test]
    fn unwind_limit_defaults_and_never_exceeds_the_band() {
        assert_eq!(unwind_limit_bps(0, 100), 50);
        assert_eq!(unwind_limit_bps(100, 100), 100);
        assert_eq!(unwind_limit_bps(500, 100), 100);
        assert_eq!(unwind_limit_bps(0, 30), 30);
    }

    #[test]
    fn spread_keeps_a_tenth_of_a_percent() {
        assert_eq!(after_spread(10_000 * USDC), 9_990 * USDC);
        assert_eq!(after_spread(0), 0);
    }

    #[test]
    fn revalue_moves_with_the_mark_and_the_side() {
        // Long 1,000 at a mark of 100: back to 101 is worth +10.
        assert_eq!(revalue(1_000, 100, 101), Some(10));
        // Short loses when the mark rises.
        assert_eq!(revalue(-1_000, 100, 101), Some(-10));
        assert_eq!(revalue(1_000, 100, 100), Some(0));
        assert_eq!(revalue(1_000, 0, 100), None);
    }

    #[test]
    fn day_ring_keeps_thirty_days() {
        let mut d = [0u64; BUDGET_DAYS];
        assert_eq!(roll_budget(&mut d, 0, 100), 0);
        d[100 % BUDGET_DAYS] = 5;
        assert_eq!(roll_budget(&mut d, 100, 130), 5);
        assert_eq!(roll_budget(&mut d, 130, 131), 0);
    }
}
