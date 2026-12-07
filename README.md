# Coattail

**Trade alongside a caller you don't have to trust.**

Coattail is a vault program for [Phoenix](https://phoenix.trade) perpetuals on Solana. A trader (the *caller*) runs a vault; followers deposit USDC and own shares of it. Every trade the caller makes is one trade for the whole vault, so the caller and every follower always get the same fill at the same moment.

The rules live in an on-chain program, not in anyone's goodwill:

| Rule | What it stops |
|---|---|
| **One shared Phoenix account per vault** | Callers trading followers at worse prices than themselves |
| **Caller stake**: the caller keeps at least a minimum share of the vault | Callers risking only other people's money |
| **Caller lockup**: caller withdrawals need notice and a timelock | Callers exiting before their followers |
| **Mandate**: market allowlist, leverage cap, price band vs. the pre-trade mark | Pump-and-dump fills, over-leverage, illiquid markets |
| **Profit share above a high-water mark** | Callers being paid for churning, or paid twice for the same gain |
| **Pro-rata withdrawals for followers, any time** | Funds being trapped |
| **No admin key over vault funds** | Anyone, including us, moving or freezing deposits |

The program can trade the vault's Phoenix account. It cannot send funds anywhere except back to depositors.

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
| Accounting unit tests | 11 passing (`cargo test -p coattail --lib`) |
| Integration tests against Phoenix's mainnet programs in LiteSVM | 5 passing (`scripts/test.sh`) |
| Web app (`app/`) | In progress |
| Mainnet deployment | Not yet |

Integration tests load the real Phoenix, Ember and Hawkeye program binaries from mainnet into a local VM, create an exchange, and check:

- followers can't deposit past the caller's stake limit (10% stake → 10x capacity)
- only the caller can trade; orders outside the price band and trades above the leverage cap are rejected
- a follower who deposits 4,000 USDC and stays through a 10% SOL rally on a 10 SOL long withdraws 4,094.02 USDC, after Phoenix fees and the caller's 20% profit share; the caller's share count grows only because of that profit
- the caller can't withdraw without announcing an exit, can't withdraw before the notice period ends, and must keep 10% of the vault while followers remain; a winding-down vault takes no new deposits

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
