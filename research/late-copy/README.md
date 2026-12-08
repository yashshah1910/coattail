# What does copying a trade late cost on Phoenix?

**Question.** If a caller takes a position and a follower copies it by hand 10 s, 30 s, 1 min or 5 min
later, how far is the follower's price from the caller's? Coattail's vault fills everyone in the
caller's single order, so this gap is what Coattail removes.

**Data.** Real Phoenix perps mainnet fills from the public, keyless endpoint
`GET https://perp-api.phoenix.trade/v1/trades/{SOL,BTC,ETH}/fills`, window
**2026-11-24 04:12 UTC to 2026-12-08 04:12 UTC (14 days)**: 82k SOL, 92k BTC and 34k ETH fills.
Phoenix serves no candles below 1 minute, and its price-history endpoint needs auth, so
every price comes from the fills themselves (1-second timestamps).

**Method** (`node research/late-copy/measure.mjs`, ~5 min; details at the top of the file).
- Fills are grouped by transaction into taker orders. `baseQty > 0` means the taker bought. We checked
  this: buy-side fills print above sell-side fills, and multi-level buys walk up the book.
- A "call" is a user market or limit taker order of at least $1,000 notional (also reported at $10,000+).
  The caller's price is that order's VWAP.
- Copier price at t+X, two estimators:
  **A, last trade**: the last fill by anyone else in (t, t+X]. Bid/ask bounce pulls it toward 0.
  **B, next same-side taker**: the VWAP of the next other order in the same direction in [t+X, t+X+max(10 s, X/2)].
  This one pays the spread like a real copier would.
- move = direction × (copier price − caller VWAP) / caller VWAP, in bps. Positive means the copier paid more.
  Dollars per $1,000 copied = bps ÷ 10.

**Results: SOL, calls of $1k or more (6,990 calls, median size $2.4k)**, in bps (÷10 = $ per $1,000)

| delay | est. | n | mean | median | p75 | p90 | copier worse | median distance from caller |
|---|---|---|---|---|---|---|---|---|
| 10 s | A | 4,324 | +2.0 | +0.3 | +6.9 | +17.9 | 52% | 4.9 |
| 30 s | A | 6,215 | +1.3 | 0.0 | +7.5 | +21.5 | 50% | 6.6 |
| 60 s | A | 6,990 | +1.0 | 0.0 | +9.6 | +27.4 | 49% | 8.7 |
| 5 min | A | 6,990 | +1.3 | 0.0 | +21.0 | +56.2 | 50% | 20.3 |
| 30 s | B | 3,068 | +3.2 | +1.5 | +12.5 | +32.6 | 55% | 9.3 |
| 5 min | B | 6,722 | +1.7 | +1.0 | +23.8 | +60.1 | 51% | 22.5 |

SOL calls of $10k or more (785 calls): at 30 s the median is 0 bps with A and +1.4 with B, and the mean is +2.0 / +2.9.
The 90th percentile is +29.5 / +42.3 bps, and the median distance from the caller's price is 9.4 / 14 bps. At 10 s, B gives
median +4.0 and mean +5.5 bps (95% CI 2.0 to 9.0), and 61% of copiers paid more (n = 293).
BTC and ETH look the same: means of about −1 to +3 bps, with tails that widen as the delay grows.
All numbers, including each mean's 95% CI, are in `results.json`.

**What this shows, plainly.**
1. The *average* systematic cost of copying late is small: about +1 to +3 bps (10 to 30 cents per $1,000).
   For SOL it is statistically above zero at 10 to 60 s. At 5 min it is not distinguishable from zero.
   Copiers do not pay a large, reliable momentum penalty on average.
2. The *uncertainty* is large and grows with delay. 30 s late, the copier's price lands a median 7 to 9 bps
   from the caller's, either way. One copier in ten pays at least 21 to 33 bps more. At 5 min that tail is 56 to 60 bps.
   Hand-copying turns "same trade" into a lottery around the caller's price. A shared vault order removes it.

**Headline (quotable).** "On Phoenix SOL perps over 14 days of real fills (6,990 trades of $1k+), copying
30 seconds late cost about 1 to 3 bps on average, but 1 copier in 10 paid at least $2.15 to $3.26 more
per $1,000 than the caller. At 5 minutes late, that tail was at least $5.60 per $1,000."

**Caveats.**
- Fills are not Telegram calls. Real calls may carry more information (bigger drift) or attract a crowd of
  copiers whose combined orders push the price further. Neither is measured here.
- Neither estimator includes the copier's own price impact, Phoenix taker fees, or funding.
- Estimator A misses calls with no trade in the window (coverage of 62% at 10 s). B covers 40 to 96%.
  The covered calls are skewed toward busy periods.
- Calls overlap: a trader splitting one order into several counts several times. So the confidence
  intervals are optimistic.
- The data covers one 14-day window. Timestamps have 1-second resolution.
