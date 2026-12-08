<div align="center">

# Coattail

**Trade alongside a caller without handing them your money.**

Copy-trading vaults for [Phoenix](https://phoenix.trade) perpetuals on Solana. Followers never hand over a key: a Solana program holds the money, checks the caller's rules on every order, and keeps the track record on-chain. One order for the whole vault, so everyone gets the caller's fill.

[**Live demo**](https://coattail-seven.vercel.app) · [**5-minute tour**](https://coattail-seven.vercel.app/tour) · [**Telegram bot**](https://t.me/CoattailVaultsBot) · [How it works](docs/HOW-IT-WORKS.md) · [Security](docs/SECURITY.md)

[![CI](https://github.com/yashshah1910/coattail/actions/workflows/ci.yml/badge.svg)](https://github.com/yashshah1910/coattail/actions/workflows/ci.yml)
![Program tests](https://img.shields.io/badge/program_tests-21_unit_%2B_30_on_Phoenix_mainnet_programs-2ea043)

</div>

![Coattail: one vault order, split to every holder at the same price](docs/images/home.jpg)

> **Caller**: a trader with a following who runs a vault. **Mark**: Phoenix's reference price for the market, which every check below is measured against.

## The problem

Crypto traders with a following ("callers") post trades in Telegram and Discord. Followers today:

- **hand a bot a "trade-only" key**, or send money to the caller, and hope: a trade-only key can still drain an account by trading it against the key holder's own orders;
- **can't check** the caller's real results, or what limits they trade to;
- or **copy by hand**, after the caller, at a different price.

The first two are the big ones, and they're what Coattail's program is for. **We measured the third on 14 days of real Phoenix fills** ([method and data](research/late-copy/README.md)): copying a SOL trade 30 seconds late costs only 1 to 3 bps on average, but where you land is a lottery. One copier in ten paid at least $2.15 to $3.26 more per $1,000 than the caller; five minutes late, at least $5.60. A shared vault order gives everyone the caller's price.

## The idea

| | |
|---|---|
| 💸 **Your money stays yours** | The program can trade the vault's Phoenix account. It can only send money back to depositors. Withdraw your share whenever the market can take your slice. |
| 🔒 **Rules in code** | Leverage cap, price band, a cap on what bad fills can cost, the caller's own stake. Fixed when the vault is created; the program has no admin instruction. |
| 🧾 **One account, one fill** | The vault has one Phoenix trader account. Each trade is one order for everyone, so the caller and every follower get the same price in the same slot. |
| 🛑 **A stop that doesn't need the caller** | The caller sets a stop; once Phoenix's mark reaches it, anyone can close the whole position, and an open-source keeper does it automatically. A caller who goes quiet mid-crash can't leave followers holding it, and while the position is open they can only tighten it. |
| 💰 **How Coattail earns** | 2 bps on each vault order, through Phoenix's builder codes (Flight). The fee can only go to Coattail's builder, fixed in the program, so a caller can't pay themselves on the vault's volume; withdrawals never pay it. |
| 💬 **Where callers already are** | A follow link for X (a Solana Blink) and a [Telegram bot](https://t.me/CoattailVaultsBot) that shows a vault's rules and numbers, and posts each trade, stop, exit notice and closing to a follower's chat or the caller's group. |

## Try it in 5 minutes

The hosted demo is a **sandbox**: every deposit, trade and withdrawal runs the real Coattail program and Phoenix's mainnet programs against a copy of a Solana mainnet fork, kept in your browser. No wallet or funds needed.

1. **[Follow a vault](https://coattail-seven.vercel.app/vault/EK3WdEeSpW13L1UdS6nSgZ8TB3N69dV7RbtjA5C7Hkgx?as=follower)** and deposit 1,000 USDC.
2. **[Trade as the caller](https://coattail-seven.vercel.app/vault/EK3WdEeSpW13L1UdS6nSgZ8TB3N69dV7RbtjA5C7Hkgx/caller?as=caller)**: buy 1 SOL, then try 400 SOL and watch it get refused.
3. Press **+5%** in the banner to move SOL, then **withdraw** and see your profit paid out (1,000 in, about 1,053 back).
4. Press **Try to drain the vault** in the caller console and watch the program stop a dishonest caller.
5. In the caller console, **set a stop** with **Use … (5% below the mark)**. Back on the vault page as the follower, press **−5%** (again if it hasn't fired): SOL falls through the stop and the sandbox's keeper fires it, closing the caller's position with nobody's help.
6. Announce an exit, press **+24h**, and close the vault for good.

Press **Get alerts in Telegram** on the vault page before you start, and each step arrives as a message.

Or follow the guided [**five-minute tour**](https://coattail-seven.vercel.app/tour).

<table>
<tr>
<td width="50%"><img src="docs/images/trade-refused.jpg" alt="A 400 SOL buy is refused at the leverage check"><br><sub><b>Every rule, live.</b> The checklist shows which rule a trade passes or breaks. This one fills on Phoenix, then the leverage check reverts the whole transaction.</sub></td>
<td width="50%"><img src="docs/images/drain-refused.jpg" alt="The drain demo is stopped with TradeBudgetExceeded"><br><sub><b>Draining is capped.</b> A caller buying from their own quotes at the band edge is stopped once bad fills cost the vault 0.5% in a day, and at most 1% can go that way in 30 days.</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/images/stop-fired.jpg" alt="SOL falls 5% through the caller's stop and Coattail's keeper closes the vault's 186.6 SOL long"><br><sub><b>A stop that doesn't need the caller.</b> SOL falls through the caller's stop; Coattail's keeper fires it and the whole position closes at one price for everyone. Once set, the caller can only tighten it.</sub></td>
<td width="50%"><img src="docs/images/withdraw-after-move.jpg" alt="Withdrawal after a price move, with the amount received"><br><sub><b>Get out any time the market can take your slice.</b> Your share of the open trade is closed first, and you see exactly what arrived.</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/images/telegram-alert.jpg" alt="Telegram alert: the caller bought 1 SOL, with the fill and the new position"><br><sub><b>Alerts where followers already are.</b> Turn on alerts from the vault page; every trade, exit notice and closing arrives in Telegram, built from the program's own events.</sub></td>
<td width="50%"><img src="docs/images/follow-link.jpg" alt="The follow link unfurled into the vault's rules and deposit buttons"><br><sub><b>One link to follow.</b> On X, wallets that support Blinks show the vault's rules with deposit buttons.</sub></td>
</tr>
</table>

## What the program enforces

| The rule | What it stops |
|---|---|
| Every order is within the vault's price band (at most 1% from the mark), and leverage stays under its cap | Bad fills and over-leveraging followers' money |
| New risk stops once bad fills cost the vault 0.5% in 24 hours; what the caller's trades pay away from the mark is capped at 1% of the vault in 30 days | A caller draining the vault by trading against their own orders, quickly or a little every day |
| Closing trades never face the daily limit (they still count toward the 30-day cap) | A vault stuck in a position it can't cut |
| Once the mark reaches the caller's stop, anyone can close the position with one reduce-only order at the band edge; stops get an extra 0.5% on the 30-day cap that ordinary trades can't use | Followers left in a falling trade while the caller is away |
| The builder fee on vault orders can only go to Coattail's builder, fixed in the program | A caller earning fees by churning the vault |
| The caller keeps at least the vault's minimum stake in it (5–50%, set per vault) | Risking only other people's money |
| The caller needs 24 hours' notice to take their stake out | Leaving before followers can react |
| The caller is paid only on gains above the previous high | Being paid for churn, or twice for the same gain |
| Withdrawals close only your own slice, at a payout you set | Being trapped, or exiting at a bad price |

Each rule has its own on-chain error, so a broken rule reverts the whole transaction. Full list and the limits: [**docs/SECURITY.md**](docs/SECURITY.md) · [**docs/HOW-IT-WORKS.md**](docs/HOW-IT-WORKS.md#a-trade-step-by-step).

## What sets it apart

Holding followers' money in a program is the baseline for a trading vault. These are the design choices Coattail adds on top:

- 🔑 **No admin key, no pause switch.** The program has no admin instruction: nobody, not the caller and not Coattail, can pause it, change a vault's rules or profit share, or move deposits. A vault's rules are fixed when it is created. (The program itself is still upgradeable while in testing; see [Honest limits](#honest-limits).)
- 🚪 **Out in one transaction.** A withdrawal closes your slice of the open trade and pays you in the same transaction, at a minimum payout you set. No request queue, no processing step, no lockup.
- 🎯 **Self-dealing is capped by what it costs, not by how much is traded.** Each fill is measured against Phoenix's mark read before the order: new risk stops at 0.5% of the vault in 24 hours, and every trade at 1% in 30 days. A trade must also run alone in its transaction, so nothing can move the mark around it.
- 🛑 **A stop that doesn't need the trader.** The caller sets it and, while the position is open, can only tighten it. Anyone can fire it once the mark reaches it, and an open-source keeper does it automatically.
- 🧪 **Open and tested.** The program is open source, with 51 tests that run it against Phoenix's real mainnet programs in CI.
- 💬 **Built for where callers already are.** A Telegram bot posts every trade, stop and exit to the group, and the follow link unfurls on X.
- 💰 **Earns through Phoenix's own builder codes.** 2 bps per vault order via Flight, which can only go to Coattail; the caller can't redirect it.

## How it compares

| | **Coattail** | Telegram copy bots | Hyperliquid vaults | Drift vaults |
|---|---|---|---|---|
| Who holds the money | A program; the caller can only trade | Your wallet, with a key the bot holds | The vault | The vault program |
| Your fill | The caller's own order | A later, separate order | Same account | Same account |
| Limits checked on every trade | Band, leverage, 24h and 30-day cost caps | None | Exchange margin | Exchange margin |
| Trader's own money in it | 5–50%, enforced | None | ≥5% | Not required |
| Getting out | Whenever the book can take your slice | Close each copy yourself | 1-day lockup | Redeem period (7 days default) |

Sources: [Hyperliquid](https://hyperliquid.gitbook.io/hyperliquid-docs/hypercore/vaults/for-vault-depositors), [Drift](https://github.com/drift-labs/drift-vaults/wiki). Individual vaults can set different terms.

## How it works

```mermaid
flowchart LR
    F[Followers] -- "deposit / withdraw USDC" --> V
    C[Caller] -- "trade / give notice" --> V
    subgraph Coattail program
      V[Vault<br/>shares, stake, rules]
    end
    V -- "one order for everyone" --> P[Phoenix perps<br/>the vault's own account]
    P -- "price and margin, checked around every trade" --> V
```

**Why Phoenix on Solana:** Phoenix is an on-chain order book, so the vault program can place the order and check price and margin in the same transaction. The rules are enforced around the trade, not reported after it.

1. A caller **creates a vault** with its rules and puts in their own stake.
2. Followers **deposit USDC** and get shares at the vault's value, read live from Phoenix.
3. The caller **trades through Coattail**; the program checks every rule around one Phoenix order.
4. Anyone **withdraws** their share; the caller gives notice first and can wind the vault down when flat.

More: [**docs/HOW-IT-WORKS.md**](docs/HOW-IT-WORKS.md), covering trade checks, withdrawals, profit share, the follow link, the sandbox, the AI helpers and the Telegram bot.

## Honest limits

- 🧪 **Unaudited prototype.** Don't use it with money you can't lose.
- 🔧 **Upgradeable while in testing.** No admin instruction, but the upgrade authority could ship new code. It moves to a timelocked multisig, then is removed ([plan](docs/MAINNET.md)).
- 🎯 **Self-dealing is bounded, not zero.** The caller's trades can pay others at most 1% of the vault in 30 days away from the mark, plus 0.5% through stops (which have their own reserve so a used-up cap can't block them). A caller with a 10% stake could net about 0.9% a month that way, or 1.35% by also firing their own stops. A withdrawal's own unwind is bounded separately, by the withdrawer's limit (0.5% of their slice by default). Every trade is public.
- 🪞 **A stake can be hedged.** The caller's stake is locked, but they could take the opposite position in another account. Their results are still public; their incentives just aren't guaranteed.
- 🏛️ **Not on mainnet yet.** Each vault's Phoenix account is onboarded through Phoenix's onboarding API, which accepts the vault's program address; the whole launch was rehearsed on a mainnet fork, not run on mainnet ([plan](docs/MAINNET.md#3-phoenix)).
- 👥 **No users yet.** It hasn't been put in front of real callers.
- 💰 **The builder fee is opt-in at the program level.** The app and keeper route vault orders through Flight, but the program doesn't require it, so trading never depends on Flight; right after a deposit Phoenix briefly holds collateral moves and orders go straight to Phoenix without the fee. The 2 bps rate is what Coattail's builder registered with Phoenix.
- 📉 **Stop-loss, but no take-profit, and only the caller sets it.** Followers can fire a reached stop but can't set their own; their protection beyond that is withdrawing. A stop closes at the band edge, not at its price, and its reserve is finite: a very large, leveraged position in a thin book may take several pieces over time. It protects against an absent caller; a dishonest one who has already spent the cost caps trading against their own quotes can leave it too little to close.
- 📏 **Vault size follows the caller's stake.** At a 10% minimum stake, a caller with $1,000 in can run a vault of about $10,000, $9,000 of it followers'. That is the point of skin in the game, and also a ceiling on growth.

## Built with

- **Program:** Anchor 1.2 (Rust), calling Phoenix directly. Program ID `7JZsEEpHFbjE6RpmwcWzoucuL6vuhP9h72VfM5WAJ4Cc` (on a mainnet fork; not on mainnet yet).
- **Tests:** 21 unit and 30 integration tests that load Phoenix's real mainnet programs, run in CI ([what's tested](docs/TESTING.md)).
- **App:** Next.js 16, React 19, Tailwind 4, Solana wallet adapter.
- **Demo:** LiteSVM running inside Vercel, replaying each visitor's transactions; the server also plays the stop keeper.
- **Keeper:** `app/scripts/keeper.ts` fires reached stops on a real network; anyone can run one.
- **AI:** Claude Sonnet 5.5 answers questions about a vault; Haiku 5.5 turns plain-English orders into the order form.

## Run it yourself

```bash
scripts/test.sh                  # build the program, run unit + Phoenix integration tests
scripts/fork.sh                  # mainnet fork with Coattail deployed (Surfpool)
cd app && npm install && npm run dev
```

Details in [**docs/DEVELOPMENT.md**](docs/DEVELOPMENT.md): fork setup, demo commands, building the hosted sandbox, environment variables.

## Repository

```
programs/coattail/   The Anchor program: vault, trade checks, stop-loss, withdrawals, wind-down
tests/               Integration tests against Phoenix's mainnet programs (LiteSVM)
app/                 Next.js app, sandbox server, Telegram bot, AI helpers
app/scripts/         Stop keeper, mainnet launch script, sandbox builders
research/late-copy/  What copying a trade late costs, from Phoenix's public fills
docs/                How it works, security model, testing, development, mainnet plan
```

---

<sub>Experimental software, unaudited. Perpetual futures are leveraged and you can lose all deposited funds. Not available where prohibited. MIT licensed.</sub>
