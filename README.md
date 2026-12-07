# Coattail

**Trade alongside a caller without handing them your money.**

**Live demo:** https://coattail-seven.vercel.app ([five-minute tour](https://coattail-seven.vercel.app/tour)) — three seeded vaults on a copy of a Solana mainnet fork. Open [a vault as the follower](https://coattail-seven.vercel.app/vault/2Z243JLUtp7bsDnuZEAmSgD5hfpa7i1MnTghw8fUYHoD?as=follower) or [its caller console](https://coattail-seven.vercel.app/vault/2Z243JLUtp7bsDnuZEAmSgD5hfpa7i1MnTghw8fUYHoD/caller?as=caller) and deposit, trade or withdraw: each transaction runs the real Coattail program and Phoenix's mainnet programs in a sandbox kept for your browser. Move SOL ±5% or skip a day ahead from the banner (Phoenix's oracles report the new price and the market makers re-quote around it) to see profit, the high-water mark and profit share play out. Try breaking a rule (a trade above the leverage cap, a limit outside the band) to see the program refuse it. Telegram: [@CoattailVaultsBot](https://t.me/CoattailVaultsBot).

Coattail is a vault program for [Phoenix](https://phoenix.trade) perpetuals on Solana. A trader (the *caller*) runs a vault; followers deposit USDC and own shares of it. Every trade the caller makes is one trade for the whole vault, so the caller and every follower always get the same fill at the same moment.

**Who it's for:** people who follow trade calls in Telegram and Discord groups. Today they copy by hand, get worse prices than the caller, and can't verify the caller's results. Handing a copy-trading service a "trade-only" key doesn't fix it: a key that can't withdraw can still drain an account by trading it against the key holder's own orders, which is how trade-only API keys were abused in the past. Coattail replaces the key with a program whose rules nobody can change. Trust doesn't drop to zero (see [Security model and known limits](#security-model-and-known-limits)), but it is bounded and stated in numbers.

![Home: one order, split to every holder at the same price](docs/home.jpg)

The rules live in an on-chain program, not in anyone's goodwill:

| Rule | What it stops |
|---|---|
| **One shared Phoenix account per vault** | Callers trading followers at worse prices than themselves |
| **Caller stake**: the caller keeps at least a minimum share of the vault | Callers risking only other people's money |
| **Caller lockup**: caller withdrawals need notice and a timelock | Callers exiting before their followers |
| **Mandate**: one market per vault, leverage cap, price band vs. the pre-trade mark | Pump-and-dump fills, over-leverage, illiquid markets |
| **Profit share above a high-water mark** | Callers being paid for churning, or paid twice for the same gain |
| **Pro-rata withdrawals for followers, any time the market can take their slice**, with a minimum payout they choose | Funds being trapped; withdrawals filled at a bad price |
| **No admin instruction over vault funds** | Anyone, including us, moving or freezing deposits through the program |
| **Cap on fills away from the mark** (at most 1% of the vault in any 24 hours; trades that add risk stop at 0.5%) | A caller draining the vault by trading against their own orders, trade after trade |

The program can trade the vault's Phoenix account. It cannot send funds anywhere except back to depositors.

The landing page lets visitors try the same checks the program runs on every trade (simulated, with the program's real error names), and shows how followers join from a group chat through the vault's follow link (a Solana Action):

![Try to break the rules: a 4x-leveraged trade is stopped at the leverage check](docs/rule-demo.jpg)

![A follow link unfurls into the vault's rules and deposit buttons in a group chat](docs/follow-link.jpg)

## How it compares

Hyperliquid and Drift vaults already give followers the leader's fill. Coattail adds limits the trader can't change after you deposit, and brings the vault to Telegram and X, where callers already have followers.

| | Coattail | Telegram copy bots | Hyperliquid vaults | Drift vaults |
|---|---|---|---|---|
| Who holds the money | A Solana program; the caller can only trade | Each follower's wallet, usually with a key the bot holds | The vault; the leader trades it | The Drift vault program; the manager trades it |
| Follower's fill | The caller's own order | A separate, later order | Same account, same fill | Same account, same fill |
| What can be traded | One market, fixed at creation | Whatever the bot copies | Any Hyperliquid market | Markets the manager picks |
| Checked on every trade | Price band, leverage cap, 24-hour cost cap, fixed on-chain | Nothing | Exchange margin rules | Exchange margin rules |
| Trader's own money | 5% to 50%, enforced; caps vault size | None | At least 5% | Not required |
| Getting out | Any time; your slice of an open trade is closed first | Any time; close each copy yourself | After a 1-day lockup | After the redeem period (7 days by default) |

Sources: [Hyperliquid vault docs](https://hyperliquid.gitbook.io/hyperliquid-docs/hypercore/vaults/for-vault-depositors), [Drift vault manager docs](https://docs.drift.trade/developers/vault-managers). Individual vaults can set different terms.

What Coattail doesn't have yet: evidence from real callers (it hasn't been put in front of any), and Phoenix's approval for vault trader accounts on mainnet (see [Onboarding a vault on Phoenix](#onboarding-a-vault-on-phoenix)).

## Architecture

```mermaid
flowchart LR
    F[Followers] -- deposit USDC / withdraw --> V
    C[Caller] -- trade / exit notice --> V
    subgraph Coattail program
      V[Vault PDA<br/>shares, stake, mandate,<br/>high-water mark]
    end
    V -- "one IOC order (CPI), signed by the vault" --> P[Phoenix perps<br/>vault's own trader account]
    V -- "margin and mark (CPI)" --> H[Hawkeye view program]
    V -- "USDC to PhUSD (CPI)" --> E[Ember wrapper]
    E --> P
```

The vault PDA is the only authority of its Phoenix trader account. Followers and the caller hold shares of that one account, so a trade can't treat them differently. Every money-moving path goes through the program, which has no admin instruction.

## Follow link (Solana Blink)

Callers post their vault link (`https://<app>/vault/<address>`) wherever their group is. On X, wallet extensions with Blinks support (Phantom, Solflare, Backpack) unfurl it into a card with the vault's rules and **Deposit 50 / 100 / 250 / custom USDC** buttons; this needs the action to be registered with Dialect for a production domain. Telegram and Discord don't unfurl Blinks natively: there the link opens the vault page, and any link works on dial.to. The card's image is generated per vault (`/vault/<address>/opengraph-image`).

- `GET /api/actions/follow/<vault>` returns the card (rules summary, deposit buttons).
- `POST /api/actions/follow/<vault>?amount=<usdc>` with `{ "account": "<wallet>" }` returns an unsigned deposit transaction for that wallet. The program still enforces every rule, including the vault's capacity.
- `/actions.json` maps vault pages to the action, so a plain vault URL unfurls.

## How it works

1. **Caller creates a vault** with a mandate (markets, max leverage, price band) and a profit share, and seeds it with their own USDC.
2. **Followers deposit USDC** and receive shares at the current net asset value (NAV), computed on-chain from the vault's Phoenix account.
3. **Caller trades** through Coattail. The program checks the mandate, then places the order on Phoenix from the vault's account.
4. **Anyone can withdraw** their pro-rata share. The caller must give notice and keep their minimum stake while followers are in the vault.
5. **Track record** is the vault's NAV history, read directly from Solana.

## How a trade is checked

Every `trade` call runs these steps in one Solana transaction. If any step fails, nothing happens.

1. Signer must be the vault's caller; the market must be the one in the mandate.
2. Read the market's mark price from Phoenix (Hawkeye view) **before** the order. The order's limit price must be within the price band around it, so a caller can't push followers' fills to a price they set up elsewhere.
3. Place one immediate-or-cancel order on Phoenix, signed by the vault PDA. It never rests on the book.
4. Read the vault's margin again. If position notional / equity is above the leverage cap, revert.
5. If the caller has announced an exit, the order is forced to reduce-only.

## Status

| Piece | State |
|---|---|
| Vault program (`programs/coattail`) | Done: create, deposit, withdraw, trade, exit notice, profit share |
| Accounting unit tests | 19 passing (`cargo test -p coattail --lib`) |
| Integration tests against Phoenix's mainnet programs in LiteSVM | 21 passing (`scripts/test.sh`, also run in CI) |
| Web app (`app/`) | Done: vault list, vault page (summary, tabs, what-if simulator, caller profile with verified accounts, wallet-signed discussion, optional Claude assistant) with each follower's profit and loss, portfolio across vaults, deposit/withdraw, caller console with live check rail and a max-size-within-cap helper, create vault with term-sheet preview |
| Follow Blink (Solana Actions) | Done; the deposit transaction it builds simulates successfully on the fork |
| CI (program unit tests, app lint/typecheck/tests/build) | Runs on every push |
| End-to-end on a mainnet fork (Surfpool) against Phoenix's live SOL book | Verified through the web app |
| Mainnet deployment | Not yet; needs Phoenix's onboarding approval for vault trader accounts, and the upgrade authority removed at launch |

Integration tests load the real Phoenix, Ember and Hawkeye program binaries from mainnet into a local VM, create an exchange, and check:

- followers can't deposit past the caller's stake limit (10% stake → 10x capacity)
- only the caller can trade; orders outside the price band and trades above the leverage cap are rejected
- a follower who deposits 4,000 USDC and stays through a 10% SOL rally on a 10 SOL long withdraws 4,089.11 USDC, after Phoenix fees, the 0.1% entry and exit spread and the caller's 20% profit share; the caller's share count grows only because of that profit
- the caller can't withdraw without announcing an exit, can't withdraw before the notice period ends, and must keep 10% of the vault while followers remain; a winding-down vault takes no new deposits
- a withdrawal asking for more than its slice is worth is refused (`SlippageExceeded`); with no liquidity inside the band the withdrawal is refused (`UnwindIncomplete`) and the position and shares are unchanged
- mandates below the floors (a 1% stake, an exit notice under 24 hours) are refused
- round trips at the band edge are refused once their cost versus the mark passes 0.5% of the vault in 24 hours (`TradeBudgetExceeded`), and allowed again once those fills are a day old
- closing a position against the caller's own bids at the band edge is stopped at 1% of the vault, before the position is gone (reduce-only trades are not a way around the cap)
- arena accounts not owned by Phoenix are refused, and a new vault's PhUSD mint, global vault, perp asset map, withdrawal queue and Ember accounts must match Phoenix's global configuration and Ember's own PDAs
- closing a withdrawer's slice may cost at most 0.5% by default, whatever minimum payout the client sends (refused with `UnwindTooCostly` against band-edge bids); a withdrawer who explicitly allows up to the band can still leave, and arena accounts that aren't Phoenix's own trader index and buffer are refused
- a trade that follows anything but compute-budget instructions in its transaction is refused (`TradeNotAlone`), including another Coattail instruction, and deposits and withdrawals leave a 0.1% spread in the vault for the other holders
- a flat vault can be wound down for good after its exit notice (`close_vault`): no more trades or deposits, the caller can take the whole stake, and followers still withdraw; it is refused before the notice ends (`NoticePeriodActive`) or while a position is open (`PositionOpen`)
- a withdrawal with no trades returns the full deposit less at most Phoenix's fee, charged once

## Run the demo on a mainnet fork

The hosted demo is built from such a fork, with no validator to run:

1. `cargo run -p coattail-tests --bin seed` creates the demo vaults, followers and trades on the fork.
2. `scripts/build-sandbox.ts` copies the Coattail program, Phoenix's mainnet programs and every account the demo's deposits, trades and withdrawals touch into one [LiteSVM](https://github.com/LiteSVM/litesvm) state (`app/src/snapshot/sandbox.bin.gz`, 1.8 MB), with the fork's clock, restart slot and mainnet's runtime feature set.
3. The app runs with `NEXT_PUBLIC_SNAPSHOT=1 SNAPSHOT_RECORD_UPSTREAM=<fork RPC>` while every page is visited, recording history from the fork and account reads from that same LiteSVM state into `app/src/snapshot/rpc.json`.

With only `NEXT_PUBLIC_SNAPSHOT=1`, `/api/rpc` replays the recording. Once a visitor sends a transaction from a demo wallet, the browser keeps it and sends its list with every RPC call; the server replays the list on a fresh copy of the LiteSVM state and answers account reads, simulations (Phoenix's margin views) and history from the result. Signatures aren't checked (the demo wallets hold no keys); everything else is the real runtime and the real programs, so rule-breaking trades fail with the program's own errors. Nothing is shared between visitors. The banner's price buttons move SOL the way Phoenix does: all five SOL oracles report the new price (`UpdateOraclePricesWithOrdering`) and each market maker's spline is re-centred on it (`UpdateSplinePrice`), sent as those accounts would send them; Phoenix's own code then recomputes the mark.


Phoenix has no devnet, so the demo runs on a local fork of Solana mainnet made with [Surfpool](https://github.com/solana-foundation/surfpool). Phoenix's real programs, markets and SOL order book are copied from mainnet on demand; no real funds are used.

```bash
scripts/fork.sh                                   # start the fork, deploy Coattail, keep Phoenix markets usable
cd app && npm install && cp .env.example .env.local && npm run dev
# for recording, use a production build: npm run build && npm start
```

Open `http://localhost:3000/create?as=caller` and `http://localhost:3000/?as=follower` in two tabs and connect the **Demo wallet** in each (a local-only burner key per tab). Then:

```bash
cargo run -p coattail-tests --bin demo -- fund <wallet> 5000     # SOL for fees + 5,000 test USDC
cargo run -p coattail-tests --bin demo -- onboard <vault>        # stands in for Phoenix's onboarding approval
cargo run -p coattail-tests --bin demo -- price 66               # move SOL-PERP (oracle, makers, book)
```

A recorded run through the web app: caller stakes 500 USDC, a follower deposits 2,000, the caller buys 20 SOL at $62, an attempt to add 120 SOL is reverted on-chain with `LeverageTooHigh` (Phoenix filled it inside the transaction; the vault's post-trade check undid the whole thing), SOL moves to $66, the caller closes, and the follower withdraws 2,050.49 USDC.

![Vault page: the rules as on-chain clauses](docs/vault-page.jpg)

![Caller console: the program's checks for a trade; this one is reverted at the leverage cap](docs/constraint-rail-rejected.jpg)

## AI helpers (optional)

Two features use Claude through the Anthropic API. Both are off unless the server has an API key: put `ANTHROPIC_API_KEY=...` in `app/.env.local` (git ignores it) and restart the app. The key stays on the server.

- **Ask about this vault** (vault page, Claude Sonnet 5.5): answers questions like "what happens to me if SOL drops 10%?" from data the server reads from Solana for that vault (rules, live position, NAV, the asker's own share). It explains; it is told not to give advice or price predictions.
- **Describe the order** (caller console, Claude Haiku 5.5): turns "buy $2k of SOL at the edge" or "close half" into the order form's fields. The model only names the intent; sizes and prices are computed in the app from the live position and band, and nothing is sent until the caller signs. The program still checks every rule.

## Caller profiles and comments

Callers can add a name, bio and social accounts to their vault, signed by the caller wallet. An X or Telegram account is marked verified once a public post from that account contains the vault's address (checked through X's oEmbed and Telegram's post embed). Anyone can comment on a vault by signing the comment with their wallet; the server records whether the wallet was the caller or a holder at that moment, so readers can filter to holders. Profiles and comments are stored off-chain (a JSON file in `app/.data/` for the demo; a database in production), but every entry carries its wallet signature.

## Security model and known limits

The path to holding real money (audit, multisig and timelocked upgrades, Phoenix onboarding, beta limits) is in [docs/MAINNET.md](docs/MAINNET.md).

What the program guarantees, and where it stops. Unaudited; do not use with funds you can't lose.

**Enforced on-chain**
- One Phoenix trader account per vault, authority = vault PDA. Caller and followers share every fill.
- The vault's market is verified at creation: a real Phoenix orderbook for the stated asset, with its own spline. The band and leverage checks can't read a different market than orders go to.
- Trades: caller-only, IOC only, limit within the band (max 1%) of the mark read before the order, leverage checked after the fill.
- Withdrawals close the withdrawer's pro-rata slice of the open position first (reduce-only, inside the band) and charge that cost to the withdrawer. If Phoenix can't close the whole slice inside the band, the withdrawal reverts (`UnwindIncomplete`), so remaining holders keep the same leverage and value per share. The withdrawer passes `min_usdc_out`; a payout below it reverts (`SlippageExceeded`). Phoenix's withdrawal fee comes out of the payout; a queued or shortened withdrawal reverts.
- Stray USDC/PhUSD in the vault's token accounts is swept into Phoenix before pricing, so donations can't block the last withdrawal.
- 1 USDC minimum deposit (no dust share inflation or cooldown griefing). Vault capacity = caller stake / minimum stake.
- Mandate floors: the minimum caller stake is at least 5% (so a vault is at most 20x the caller's money), the exit notice at least 24 hours, leverage at most 10x, the price band at most 1%.
- Caller exit needs notice; while winding down the vault only reduces risk and takes no deposits.

**Known limits**
- **Self-dealing is bounded, not eliminated.** A dishonest caller with resting orders on Phoenix could trade the vault against them at up to the band (at most 1%) from the mark. The program measures each fill against the mark read before the order and keeps hourly totals for the last 25 hours, so every fill in any 24-hour span is counted. Trades that add risk are refused once that total passes 0.5% of the vault; reduce-only trades may use a reserve up to 1%, so a caller can still cut risk after the opening limit is used, and are refused beyond it (`TradeBudgetExceeded`). Fills at or better than the mark cost nothing and are never refused. So the most a caller can extract through the vault's own trades is 1% of the vault in any 24 hours; withdrawals are bounded separately (below). In the hosted sandbox, "Try to drain the vault" in the caller console plays this out: quotes 0.9% above the mark, buys at the band edge, until `TradeBudgetExceeded`. Their own stake bears only its pro-rata share of that loss, so at a 10% stake a caller could still net up to about 0.9% of the vault a day; every such trade is public on-chain and shows on the vault page. Trading ahead of the vault from a personal account is only bounded to the extent it shows up as fills away from the pre-trade mark.
- **The program is upgradeable while in testing.** It has no admin instruction, but whoever holds the upgrade authority could deploy new code. Before mainnet the upgrade authority is removed (`solana program set-upgrade-authority --final`) or handed to a timelocked multisig.
- Phoenix arena accounts passed to the program must be owned by Phoenix, and at creation every Phoenix and Ember account a vault will use is checked against Phoenix's global configuration and Ember's PDAs.
- **Withdrawals pay for closing their own slice.** Each withdrawal names a minimum payout and a limit on what closing its slice may cost (`max_unwind_bps`; 0 means the program's 0.5% default, never more than the band). The app uses the 0.5% default unless the withdrawer chooses to allow the full band. So resting orders at the band edge can take at most that limit from a withdrawer's slice, on top of the trade cap above.
- **Deposits and withdrawals are priced at Phoenix's mark.** If the mark lagged the market, someone could deposit just before a known move and withdraw after it at the other holders' expense. Each deposit and withdrawal therefore leaves a 0.1% spread in the vault for the other holders (not for the very first deposit or the last holder out), so such a round trip has to beat 0.2% plus Phoenix's fee. The high-water mark rises with the spread, so the caller's profit share never applies to it. There is no lockup: shares are ordinary tokens, and a per-wallet lockup would be bypassed by moving them.
- **Within a transaction, nothing before a trade can move the mark it is measured against.** The cost cap compares each fill with the mark read just before the order, so `trade` reads the instructions sysvar and refuses to run after anything but compute-budget instructions (`TradeNotAlone`); any other program, Coattail included (a trade on another vault in the same market), could reach Phoenix. Earlier transactions in the same block or bundle are out of reach of an on-chain check: a caller who moves Phoenix's mark in a preceding transaction is limited only by Phoenix's own mark rules (it blends oracle prices with the book, clamped) and the 1% band.
- **Winding down.** After an announced exit and its notice period, once the caller has closed the position, `close_vault` ends trading and deposits for good. Followers keep withdrawing whenever they like (with nothing to unwind, nothing can stop them) and the caller's minimum stake is released.
- The caller lockup covers the caller's stake. Money the caller holds through another wallet as a follower is just a follower's: it can leave any time, like everyone else's.
- Withdrawals depend on Phoenix: a slice that can't close inside the band, a queued Phoenix withdrawal, or a payout under the follower's minimum makes the withdrawal revert until conditions allow it.
- NAV uses Phoenix's mark (via Hawkeye); deposits and withdrawals price at the mark in that slot.
- Profit share is crystallized on deposits and withdrawals (at the current mark, so it can include unrealized gains), so its timing follows vault activity; a caller could time it with a deposit.
- Phoenix currently requires its onboarding approval for new trader accounts, including a vault's.

## Build and test

Requires Rust, the Solana CLI (Agave 4.x) with platform tools v1.58.

```bash
scripts/test.sh
```

This builds the program with `cargo build-sbf`, runs the unit tests, downloads Phoenix's mainnet programs (cached in `target/deploy/.cache`) and runs the integration tests.

## Onboarding a vault on Phoenix

Phoenix currently requires new trader accounts to be onboarded. After `create_vault`, the vault's trader account (Phoenix PDA `["trader", vault, [0, 0]]`, authority = vault PDA) is registered and enabled through Phoenix's onboarding API (`/v1/exchange/build-register-ixs` → `/v1/exchange/send-register-ixs`). The vault PDA never signs in that flow, so onboarding can't grant anyone access to vault funds.

## Repository layout

```
programs/coattail/   Anchor 1.2 program (Rust)
  src/math.rs        Share, NAV, profit-share and limit math (pure, unit-tested)
  src/phoenix.rs     Minimal Phoenix / Ember / Hawkeye CPI layer
  src/instructions/  create_vault, deposit, withdraw, trade, exit
tests/               Integration tests against Phoenix in LiteSVM
app/                 Web app
scripts/             Build and test helpers
```

## Disclaimer

Experimental software, unaudited. Perpetual futures are leveraged and you can lose all deposited funds. Not available where prohibited.

## License

MIT
