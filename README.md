# Coattail

**Copy a trader without handing them your money.**

Coattail is a copy-trading vault for [Phoenix](https://phoenix.trade) perpetual futures on Solana. A trader with a following (the *caller*) runs the vault, and followers deposit USDC. A Solana program holds the money and checks every trade the caller makes.

[![Mainnet: live](https://img.shields.io/badge/mainnet-live-2563eb)](https://coattail.xyz)
[![Demo video](https://img.shields.io/badge/demo_video-2:31-ff0000?logo=youtube&logoColor=white)](https://youtu.be/wSBBs86WeTk)
[![Sandbox: no wallet needed](https://img.shields.io/badge/sandbox-no_wallet_needed-16a34a)](https://sandbox.coattail.xyz)
[![Solana program](https://img.shields.io/badge/Solana-Anchor_program-9945ff)](https://solscan.io/account/7JZsEEpHFbjE6RpmwcWzoucuL6vuhP9h72VfM5WAJ4Cc)
[![Phoenix perps](https://img.shields.io/badge/trades_on-Phoenix_perps-f97316)](https://phoenix.trade)
[![License: MIT](https://img.shields.io/badge/license-MIT-64748b)](LICENSE)

- **Demo video (2:31): [youtu.be/wSBBs86WeTk](https://youtu.be/wSBBs86WeTk)**: the problem, how it works, and the program refusing bad trades.
- **Mainnet live at [coattail.xyz](https://coattail.xyz)**: real USDC, a capped beta ([details](#live-on-mainnet)).
- **Sandbox live at [sandbox.coattail.xyz](https://sandbox.coattail.xyz)**: the same program on a copy of mainnet, no wallet or money needed ([5-minute tour](https://sandbox.coattail.xyz/tour)).

[Telegram bot](https://t.me/CoattailVaultsBot) · [How it works](docs/HOW-IT-WORKS.md) · [Security](docs/SECURITY.md) · Built for the Solana Perps and Prediction Markets hackathon (December 2026).

![Coattail on mainnet: one vault order filled once and split across the caller and two followers at the same price](docs/images/mainnet-home.jpg)

## The problem

Traders with a following post their calls in Telegram and Discord groups. To follow them today you either:

- give a copy bot a "trade-only" key, which can still drain your account by trading against the key holder's own orders;
- send the trader your money and trust them;
- or copy by hand, later and at a different price, with no way to check their real results.

Copying late is a lottery, not just a delay. On 14 days of real Phoenix fills, copying a SOL trade 30 seconds late cost 1–3 bps on average, but one copier in ten paid at least $2.15–$3.26 more per $1,000 than the caller ([data and method](research/late-copy/README.md)).

## What Coattail does

- **Your money stays yours.** The vault's Phoenix account belongs to a program. The caller can trade it; nobody can take it.
- **Same fill as the caller.** Each trade is one order for the whole vault: the caller and every follower get the same price in the same slot.
- **Rules in code.** Every vault has one market, a leverage cap, a price band and a minimum caller stake, fixed when it is created and checked on every order.
- **Out any time, in one transaction.** A withdrawal closes your slice of the open trade and pays you at once, at a minimum payout you set. No queue, no lockup.
- **A track record you can check.** A share's value and every trade come from the chain, not from screenshots.

## What sets it apart

Holding followers' money in a program is the baseline for a trading vault. Coattail adds:

- **No admin key, no pause switch.** Nobody, not the caller and not Coattail, can pause the program, change a vault's rules or profit share, or move deposits. (The program code is still upgradeable while in testing; see [Status and limits](#status-and-limits).)
- **Self-dealing is capped by what it costs, not by how much is traded.** Each fill is measured against Phoenix's mark read before the order. New risk stops once bad fills cost the vault 0.5% in 24 hours, and every trade stops at 1% in 30 days.
- **A stop that doesn't need the trader.** While the position is open, the caller can only tighten it. Anyone can fire it once the price reaches it, and an open-source keeper does it automatically.
- **Open and tested.** The program is open source, with 51 tests that run it against Phoenix's real mainnet programs in CI.
- **Built for Telegram callers.** [@CoattailVaultsBot](https://t.me/CoattailVaultsBot) lists vaults, answers questions about one from its on-chain data, and posts every trade, stop and exit to the group, each read from the transaction on Solana. A follow link unfurls on X.
- **AI that explains, never trades.** On every vault page, followers can ask questions like "what happens if SOL drops 10%?", and Claude answers from the vault's live on-chain data: its position, rules and stop. Callers can type an order in plain words ("buy $2k of SOL at the edge") and get the order form filled in. Prices and sizes are computed by the app, and nothing is sent until the caller signs. The same assistant answers `/ask` in Telegram.
- **A business model aligned with Phoenix.** Coattail earns 2 bps per vault order through Phoenix's builder codes. The fee can only go to Coattail, so a caller can't earn by churning the vault.

## Try it (no wallet needed)

The [sandbox](https://sandbox.coattail.xyz) is a risk-free copy of the app: every deposit, trade and withdrawal runs the real Coattail program and Phoenix's mainnet programs on a copy of mainnet, kept in your browser. The callers and their history are demo data.

1. [Open a vault as a follower](https://sandbox.coattail.xyz/vault/EK3WdEeSpW13L1UdS6nSgZ8TB3N69dV7RbtjA5C7Hkgx?as=follower) and deposit 1,000 USDC.
2. [Open the caller console](https://sandbox.coattail.xyz/vault/EK3WdEeSpW13L1UdS6nSgZ8TB3N69dV7RbtjA5C7Hkgx/caller?as=caller). Buy 1 SOL, then try 400 SOL: it is refused because it breaks the leverage cap.
3. Press **+5%** in the banner, then withdraw everything as the follower. You get about 1,053 back.
4. In the caller console, press **Trade against my own quotes**. The program stops the dishonest caller after a few buys.
5. Set a stop with **Use … (5% below the mark)**, then press **−5%**. Coattail's keeper fires the stop and closes the position.
6. Announce an exit, press **+24h**, and close the vault for good.

Or follow the guided [five-minute tour](https://sandbox.coattail.xyz/tour).

<table>
  <tr>
    <th width="50%">A rule-breaking trade is undone</th>
    <th width="50%">The stop fires without the caller</th>
  </tr>
  <tr>
    <td valign="top"><img src="docs/images/trade-refused.jpg" alt="The caller's 400 SOL buy passes four checks, fails the leverage check at about 4.98x against a 3x cap, and the whole transaction is reverted"></td>
    <td valign="top"><img src="docs/images/stop-fired.jpg" alt="SOL falls through the caller's stop and Coattail's keeper closes the vault's 186.6 SOL long, shown in the banner and the activity log"></td>
  </tr>
</table>

## Live on mainnet

Coattail runs on Solana mainnet as a capped beta at **[coattail.xyz](https://coattail.xyz)**: one vault, trading Phoenix's SOL-PERP market, holding only the team's own 5 USDC stake (so it can take at most $50 from followers).

| | |
|---|---|
| Program | [`7JZs…J4Cc`](https://solscan.io/account/7JZsEEpHFbjE6RpmwcWzoucuL6vuhP9h72VfM5WAJ4Cc) ([deploy](https://solscan.io/tx/5gVtaKR4WywWnTkh3EHGbdk7JBS5GbQP6hPvPADzGEt2gnvK4gMrj1EPK7mSeTyJ19vLbUHxtM7yidodx2Z6Vkec)) |
| Vault #1 | [open in the app](https://coattail.xyz/vault/FMvxum22zhFgUWZiD7QHLF1gSiujs6eM3G3nRJ5toshs) · [`FMvx…oshs`](https://solscan.io/account/FMvxum22zhFgUWZiD7QHLF1gSiujs6eM3G3nRJ5toshs): 3x leverage cap, 1% price band, 10% minimum caller stake, 20% profit share, 24h notice |
| Its Phoenix account | [`36FW…ctFF`](https://solscan.io/account/36FWHcoqeQFzyCo2HVngPTn9vyjBsPthAhcr6LA1ctFF), owned by the vault's program address ([onboarded](https://solscan.io/tx/3zHyAZeXJk3JwNicmryCfq18m79vnnF5jwFxm65XyCgkQ4attr2yuqM47uC9ojmkHRv8zgWiuPB1b5HQCFapFdrU) through Phoenix's API) |
| Coattail's builder | [`J3uS…WMqR`](https://solscan.io/account/J3uSrLcbpHi8CKqyi2vhnNcsCeU4JD6JdBy5RzTsWMqR), 2 bps ([onboarded](https://solscan.io/tx/2eumi5j3qXUgsMawn6gWNdipaSmhEQooch6iaR6Vhu8oqs3MYu98HJ1EA8JyuH4ZoEcyY65SgZHKXAiupQonZX17), [registered in Flight](https://solscan.io/tx/424Nwvxzs5X84a3c1Ft2FmUwLk7aCkCsZxGd3otXyVAHdadbhaPdTeDLWZBJHRTTZdV6d9ZVZPAPWbegZC1kuvmL)) |

![Vault #1 on mainnet at coattail.xyz: long 0.05 SOL at 0.6x leverage with a $57 stop, and its activity read from the chain](docs/images/mainnet-vault.jpg)

The first transactions: [create the vault](https://solscan.io/tx/5J4jeEU53Q6bLBfC6deccMpvUcwQU9e3NnvhMBPsJBmfNJ5cACbhaVknysXZxoZbV4wYCmYMPKDhU2y1mif6VPUg) · [caller deposits 5 USDC](https://solscan.io/tx/3ySHQJB4XR16d8kvYPg2gH6yGQmHeEY6t32jQFhE6L4FvBsWgjTRhHpuAmcWhJFu7TZ2eydm6h1gGauan2c9r4DW) · [first trade, 0.05 SOL through Flight](https://solscan.io/tx/62FDYNBVge9KVNJJZGViAgSxXWpt3QECiZfv2znFmTC5B3abAec9j43Pbmwr6A82R8asdPnsB81hQy1bYjMzz6sD) · [stop set at $57](https://solscan.io/tx/wySqQrMCYCfF2ytpX5y5xMthRnQryVEw1Murds6TSKUywspiVaM6HQmRxsTYmsjSqnMqRgJHH74aWPkEBghDBJ4). A keeper watches the stop.

The [Telegram bot](https://t.me/CoattailVaultsBot) and the AI vault assistant run on mainnet too: try `/vaults`, or `/ask FMvxum22zhFgUWZiD7QHLF1gSiujs6eM3G3nRJ5toshs what if SOL drops 10%?`.

## How it works

```mermaid
flowchart LR
    F[Followers] -- "deposit / withdraw USDC" --> V
    C[Caller] -- "trade / give notice / set stop" --> V
    K[Anyone or the keeper] -- "fire a reached stop" --> V
    subgraph Coattail program
      V[Vault<br/>shares, stake, rules]
    end
    V -- "one order for everyone" --> P[Phoenix perps<br/>the vault's own account]
    P -- "price and margin, checked around every trade" --> V
```

1. A caller **creates a vault** with its rules and puts in their own stake.
2. Followers **deposit USDC** and get shares at the vault's current value, read live from Phoenix.
3. The caller **trades**. The program reads Phoenix's mark, places one order for the vault, then checks leverage after the fill. If any rule fails, the whole transaction is undone, the fill included.
4. Anyone **withdraws** their share. The caller must give notice to leave (at least 24 hours) and is paid only on gains above the vault's previous high.

Phoenix is an on-chain order book that lets a program own a trader account, so the order and every check happen in one Solana transaction. More detail: [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md).

## What the program enforces

Each rule has its own error, and breaking one reverts the whole transaction.

| Rule | Error |
|---|---|
| Only the vault's caller trades, and only the vault's one market | `NotCaller`, `MarketNotAllowed` |
| Every order's limit price is within the vault's band of the mark (at most 1%) | `OutsidePriceBand` |
| Leverage after the fill stays under the vault's cap | `LeverageTooHigh` |
| New risk stops once bad fills cost the vault 0.5% in 24 hours | `TradeBudgetExceeded` |
| Every trade stops once bad fills hand over 1% of the vault in 30 days | `MonthlyBudgetExceeded` |
| A trade runs alone in its transaction, so nothing can move the mark first | `TradeNotAlone` |
| The caller keeps their minimum stake and gives notice (at least 24 hours) to leave | `CallerStakeTooLow`, `NoticePeriodActive` |
| A stop protects the open position, isn't already reached, and can only be tightened | `InvalidStop`, `StopAlreadyReached`, `StopCanOnlyTighten` |
| A withdrawal pays at least the minimum you set | `SlippageExceeded` |

The full model, including what a dishonest caller can still do: [docs/SECURITY.md](docs/SECURITY.md).

## How it compares

| | **Coattail** | Telegram copy bots | Hyperliquid vaults | Drift vaults |
|---|---|---|---|---|
| Who holds the money | A program; the caller can only trade | Your wallet, with a key the bot holds | The vault | The vault program |
| Your fill | The caller's own order | A later, separate order | Same account | Same account |
| Limits checked on every trade | Band, leverage, 24h and 30-day cost caps | None | Exchange margin | Exchange margin |
| Trader's own money in it | 5–50%, enforced | None | At least 5% | Not required |
| Getting out | One transaction, any time the book can take your slice | Close each copy yourself | 1-day lockup | Redeem period (7 days by default) |

Sources: [Hyperliquid](https://hyperliquid.gitbook.io/hyperliquid-docs/hypercore/vaults/for-vault-depositors), [Drift](https://github.com/drift-labs/drift-vaults/wiki). Individual vaults can set different terms.

## Status and limits

- **Early mainnet beta.** One vault, holding only the team's own 5 USDC stake ([plan](docs/MAINNET.md)). Don't use it with money you can't lose.
- **Upgradeable while in testing.** There is no admin instruction, but the upgrade authority could ship new code. It moves to a timelocked multisig for a beta, then is removed.
- **Self-dealing is bounded, not zero.** A caller trading against their own quotes can hand away at most 1.5% of the vault in 30 days, including through stops.
- **One market per vault, stop-loss but no take-profit.** Only the caller sets the stop; followers can fire it or withdraw.
- **No users yet.** It hasn't been put in front of real callers.

## Run it locally

You need Rust with the Solana CLI, Node 22 and [Surfpool](https://github.com/solana-foundation/surfpool). Details: [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

```bash
scripts/test.sh                       # build the program; run unit and Phoenix integration tests
scripts/fork.sh                       # start a mainnet fork with Coattail deployed
cd app && npm install && npm run dev  # run the app
```

## Learn more

- [How it works](docs/HOW-IT-WORKS.md): trade checks, withdrawals, profit share, the stop and keeper, the sandbox, Telegram and AI
- [Security model](docs/SECURITY.md): what the program guarantees and its known limits
- [What's tested](docs/TESTING.md): 21 unit, 30 integration and 69 app tests
- [Mainnet plan](docs/MAINNET.md): launch checklist and onboarding on Phoenix
- [Late-copy research](research/late-copy/README.md): what copying a trade late really costs

Repository layout: `programs/coattail` (the Anchor program), `tests` (integration tests on Phoenix's mainnet programs), `app` (Next.js app, sandbox, Telegram bot, keeper and mainnet scripts), `docs`, `research`.

## License

[MIT](LICENSE). Experimental software: perpetual futures are leveraged and you can lose all deposited funds.
