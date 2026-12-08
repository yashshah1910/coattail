# What's tested

[← README](../README.md) · [How it works](HOW-IT-WORKS.md) · [Security](SECURITY.md) · [Development](DEVELOPMENT.md)

| Suite | Count | Runs | Command |
|---|---|---|---|
| Program unit tests (share, NAV, profit share, cost cap math) | 21 | CI | `cargo test -p coattail --lib` |
| **Integration tests on Phoenix's mainnet programs** | 30 | CI | `scripts/test.sh` |
| App tests (instruction encoding, payout math, parsing, alert tokens, the sandbox keeper) | 69 | CI | `cd app && npx vitest run` |

The integration tests download Phoenix's real **Eternal, Ember, Hawkeye and Flight** binaries from mainnet, load them into [LiteSVM](https://github.com/LiteSVM/litesvm) with an exchange and market makers, and drive the Coattail program through them.

## Integration tests

**Deposits and capacity**
- Followers can't deposit until the caller has, or past what the caller's stake allows (10% stake → 10x capacity).
- Deposits leave a 0.1% spread for the other holders; every deposit reaches Phoenix.
- Dust deposits are refused.

**Trading rules**
- Only the caller can trade; limits outside the band and trades above the leverage cap are refused.
- The market and its spline must match at creation (`MarketNotAllowed`).
- Round trips at the band edge stop once their cost passes 0.5% of the vault in 24 hours (`TradeBudgetExceeded`), and work again a day later.
- Closing a position against the caller's own bids at the band edge goes through even after the daily cap is spent (new risk that day is refused), and doing it again the next day is stopped by the 30-day cap (`MonthlyBudgetExceeded`).
- A trade after any instruction other than compute-budget, including another Coattail instruction, is refused (`TradeNotAlone`).
- A trade called through another program (a test-only forwarding program, `programs/cpi-probe`) is refused (`TradeNotAlone`); the same trade sent directly fills.
- A deposit after share-account setup goes through; a deposit and withdrawal in one transaction, or a withdrawal called through another program, are refused (`NotAlone`).

**Stop-loss and builder fee**
- Only the caller sets the stop; a stop that protects a short does nothing to a long; a stop that hasn't been reached can't be fired (`StopNotTriggered`). Once SOL falls through it, a follower fires it with no help from the caller, the whole position closes, and the stop clears.
- A stop needs an open position on its side (`InvalidStop`) and can't be set where the mark has already passed it (`StopAlreadyReached`). While it protects the long it can be tightened but not loosened or removed (`StopCanOnlyTighten`).
- Trimming a long keeps its stop; closing it clears the stop, so after SOL falls below the old stop price a new long can't be closed by it (`StopNotTriggered`).
- A stop fired for 4 of 10 SOL closes only that piece and stays set; firing it again closes the rest and clears it.
- A stop still closes the position after the caller has used up the 30-day cap selling into their own bids (their next reduce-only sell is refused with `MonthlyBudgetExceeded`; the stop closes the rest on its reserve). With the reserve set to zero this test fails.
- In the hosted sandbox, a price move that reaches a stop fires it through the keeper and the stop clears; a move that doesn't reach it leaves it set (`app/src/lib/server/sandbox.test.ts`).
- A vault order routed through Phoenix Flight pays Coattail's builder 2 bps (about $0.30 on a $1,500 fill), and the program works out the fill exactly even though Flight's fee transfer replaces Phoenix's fill report. Routing the fee to any other builder, such as the caller's own, is refused (`InvalidFlightRoute`); without the Flight accounts the order goes straight to Phoenix.
- The tests build the program with a public test builder key (`--features test-builder`); the deployable build carries Coattail's real one.

**Withdrawals**
- A follower who deposits 4,000 USDC and stays through a 10% SOL rally on a 10 SOL long gets back more than they put in, after Phoenix's fees, the spread and the caller's 20% profit share (4,089.11 USDC in the current run), and the caller's share count grows only by that profit share.
- Withdrawing mid-trade closes exactly the withdrawer's slice; the rest keep the same exposure.
- A small withdrawal (about 1.4 SOL of a 90 SOL position) against a thin book goes through at the default 0.5% unwind limit and pays the withdrawer their share, less only their slice's cost.
- Asking for more than the slice is worth is refused (`SlippageExceeded`); with no liquidity inside the band the withdrawal is refused (`UnwindIncomplete`), and nothing changes.
- Closing a slice against band-edge bids is refused at the 0.5% default (`UnwindTooCostly`), whatever minimum the client sends; allowing the full band lets the follower leave.
- With no trades, a withdrawal costs only the spread and Phoenix's fee, charged once.
- A donation sent to the vault can't trap the last holder.

**Exits**
- The caller can't withdraw without announcing an exit or before the notice ends, and keeps 10% of the vault while followers remain.
- A flat vault can be closed for good after its notice (`close_vault`). Close is refused before the notice or with a position open. After closing: no trading, no deposits from anyone (`VaultClosed`), the exit can't be cancelled, the caller can take their whole stake, and followers can still leave.

**Account checks**
- Weak mandates (a 1% stake, under 24 hours of notice) are refused.
- Look-alike Phoenix accounts at creation (withdrawal queue, global vault) are refused.
- Arena accounts not owned by Phoenix, or not Phoenix's own headers, are refused.

## End-to-end

The hosted sandbox runs the same programs. These flows were run through the web app:

| Flow | Result |
|---|---|
| Deposit 1,000 USDC as a follower, +5%, withdraw everything | Shares minted; 1,053.08 USDC back |
| Buy 1 SOL / try 400 SOL as the caller | Fills / `LeverageTooHigh`, transaction reverted |
| +5% price move, then withdraw | Value rises; payout confirmed with the amount received |
| Try to drain the vault | 6 buys, then `TradeBudgetExceeded` |
| Announce exit, +24h, close all, close vault | Vault closed for good |
| Create a vault | Created, with the Phoenix onboarding step shown |
| Get alerts in Telegram, then trade as the caller | The fill arrives in the Telegram chat |
