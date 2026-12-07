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

## Status

Work in progress. See commits for current state.

## Repository layout

```
programs/coattail/   Anchor program (Rust)
app/                 Web app
tests/               Program tests against a local fork of Phoenix
```

## Disclaimer

Experimental software, unaudited. Perpetual futures are leveraged and you can lose all deposited funds. Not available where prohibited.

## License

MIT
