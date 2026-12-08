# How Coattail works

[← README](../README.md) · [Security](SECURITY.md) · [Testing](TESTING.md) · [Development](DEVELOPMENT.md) · [Mainnet plan](MAINNET.md)

- [The vault](#the-vault)
- [A trade, step by step](#a-trade-step-by-step)
- [Deposits and withdrawals](#deposits-and-withdrawals)
- [How the caller gets paid](#how-the-caller-gets-paid)
- [Leaving: exit notice and wind-down](#leaving-exit-notice-and-wind-down)
- [Follow link (Solana Blink)](#follow-link-solana-blink)
- [Telegram bot](#telegram-bot)
- [AI helpers](#ai-helpers)
- [Caller profiles and comments](#caller-profiles-and-comments)
- [The hosted sandbox](#the-hosted-sandbox)

## The vault

A vault is a program-derived address (PDA) that owns **one Phoenix trader account**. Nobody else can sign for it.

| Who | Holds | Can |
|---|---|---|
| **Caller** | Their stake, as shares kept in vault state | Trade the vault within its rules, announce an exit, wind it down |
| **Followers** | Share tokens (SPL) | Deposit and withdraw their pro-rata share |
| **Anyone else** | Nothing | Read everything on-chain |

Because there's only one account, a trade can't treat the caller and followers differently: they own slices of the same position.

![Vault page: position, what-if slider, track record, deposit and withdraw](images/vault-page.jpg)

## A trade, step by step

Every `trade` runs in one Solana transaction. If any step fails, the whole transaction is undone.

| # | Check | Error |
|---|---|---|
| 1 | The signer is this vault's caller | `NotCaller` |
| 2 | The market is the one fixed at creation, and the vault isn't closed | `MarketNotAllowed`, `VaultClosed` |
| 3 | It's the transaction's own instruction (not called from another program), after nothing but compute-budget instructions | `TradeNotAlone` |
| 4 | The limit price is within the band (≤1%) of the mark, **read before the order** | `OutsidePriceBand` |
| 5 | Phoenix fills one immediate-or-cancel order for the whole vault, or cancels it | — |
| 6 | Leverage **after the fill** is within the cap (reduce-only orders skip this) | `LeverageTooHigh` |
| 7 | Trades that add risk: fills away from the mark cost at most 0.5% of the vault over 24 hours | `TradeBudgetExceeded` |
| 8 | Every trade: fills away from the mark hand counterparties at most 1% of the vault over 30 days | `MonthlyBudgetExceeded` |

The caller console shows the main steps as a live checklist before and after each order.

### The builder fee (how Coattail earns)

Vault orders are sent through **Phoenix Flight**, Phoenix's builder-code layer, which adds Coattail's **2 bps** on top of Phoenix's own fee. The builder is a constant in the program (`COATTAIL_BUILDER` in `phoenix.rs`): an order routed to any other builder is refused (`InvalidFlightRoute`), so a caller can't earn by churning the vault. Withdrawals never pay it. If Flight can't take an order (Phoenix holds collateral moves, Flight's fee among them, for a short while after a deposit), the app sends it straight to Phoenix, so trading never depends on Flight; that order pays no builder fee. It retries only when a program refused the Flight order, so nothing traded; a cancelled wallet prompt or a send whose outcome is unknown is never resent. The program fixes who receives the fee but doesn't force the route: the fee is collected on orders the app and keeper send through Flight. The 2 bps rate is what Coattail's builder registered with Phoenix; the program assumes that rate when it works out a Flight fill, so a different registered rate would shift that by the difference.

Flight moves its fee after the fill, which replaces Phoenix's fill report, so on that route the program works the fill out itself: the size is what the position moved, and what the fill handed to counterparties is what the trade took from equity, less Phoenix's fee (from the market's running fee total) and the builder fee. The cost caps below see the same numbers either way.

### The stop-loss

The caller can set a stop price (`set_stop`): below the mark it protects a long, above it a short. The program reads the position and the mark when it's set: the stop must protect the open position and the mark must not have passed it yet, and while it protects that position it can only move closer to the mark, never further or off. Followers can rely on it once they see it. Once Phoenix's mark reaches it, **anyone** can call `trigger_stop`: one reduce-only order closes the whole position at the band edge, under the same band and cost caps as the caller's own trades, except that a stop may also use a **0.5% reserve** on the 30-day cap that ordinary trades can't touch, so a cap used up by ordinary trading doesn't block it. (A caller who spends the caps on purpose by trading against their own quotes can still leave it too little; see [Security](SECURITY.md).) It works without the caller, so a caller who goes quiet in a crash can't leave followers holding the position. `trigger_stop` takes a size (0 = everything), so a keeper can close a large position in pieces when one order would cost more than the caps have left or the book is thin; the stop stays until the vault is flat. A stop protects the position it was set on: a caller's trade that leaves the vault flat, flips it, or opens a new position from flat clears it, so it can't fire on the next position.

A keeper fires reached stops: `app/scripts/keeper.ts` watches every vault's stop and sends `trigger_stop` when the mark reaches it (it only pays the transaction fee, and anyone can run one). In the hosted sandbox the server plays the keeper: a price move that reaches a stop fires it. The vault page also shows the stop to followers, with a **Fire the stop** button once it's reached.

### The cost caps

The band limits each order. Two caps limit what bad fills can cost **in total**:

- Each trade's cost is the larger of: how far the fill was from the mark read before the order, times its size; and how much the trade lowered the vault's equity at that mark, which includes Phoenix's fees. Fills at or better than the mark, with no fee, count as zero.
- **Daily, for new risk.** Costs are kept in hourly buckets for the last 25 hours. Trades that add risk stop once the last 24 hours' costs pass **0.5%** of the vault.
- **Closing trades never face the daily cap**, so a caller can always cut risk.
- **30 days, for every trade.** What fills away from the mark hand to counterparties (the price part, not Phoenix's fees) is kept in daily buckets and capped at **1%** of the vault over any 30 days (**1.5%** for a triggered stop, see above). This is what stops a caller draining the vault a little every day, through opening or closing trades. Closing at or better than the mark hands over nothing and never counts.

## Deposits and withdrawals

**Deposits** buy shares at the vault's value per share, read from Phoenix in the same transaction. The USDC is wrapped to PhUSD (Ember) and moved into the vault's Phoenix account.

**Withdrawals** happen in three steps:

1. Price the vault and pay any profit share that's due.
2. Close **your slice** of the open position (reduce-only, inside the band), so the people who stay keep the same leverage.
3. Pay you your share, less what closing your slice cost and Phoenix's withdrawal fee.

Deposits and withdrawals are priced at Phoenix's mark, so like trades they must be the transaction's own instruction, after nothing but compute-budget and token-account setup (`NotAlone`). Nothing earlier in the transaction can move the mark they're priced at.

What closing your slice cost is measured at the mark read **before** the order: your slice's fill and fees, not the revaluation of everyone else's position if your order moves Phoenix's mark. Trades are measured the same way for the cost caps.

You choose two limits, and if either is missed nothing happens:

| Limit | Default in the app | Error |
|---|---|---|
| Minimum payout | Your share, less 0.5% of your slice, the spread, Phoenix's fee and a small buffer | `SlippageExceeded` |
| Most that closing your slice may cost | 0.5% (or the full band if you allow it) | `UnwindTooCostly` |

Both deposits and withdrawals leave a **0.1% spread** in the vault for the other holders (not on the very first deposit or the last holder's exit). It makes timing deposits around a lagging mark unprofitable.

## How the caller gets paid

- A share of gains (0–50%, fixed per vault) **above the high-water mark**, so never on losses and never twice for the same gain.
- Paid in **new shares** whenever someone deposits or withdraws. No money leaves the vault for it.
- The high-water mark rises with the spread, so the caller earns nothing from it.

## Leaving: exit notice and wind-down

```mermaid
stateDiagram-v2
    [*] --> Active: create_vault
    Active --> WindingDown: request_exit
    WindingDown --> Active: cancel_exit
    WindingDown --> Closed: close_vault (after notice, position flat)
    Closed --> [*]
```

| State | Trading | Deposits | Caller's stake | Followers |
|---|---|---|---|---|
| **Active** | Yes | Yes | Fully locked; taking it out needs an exit notice | Withdraw any time the book allows |
| **WindingDown** | Reduce-only | Caller only | Withdrawable after ≥24h notice, keeping the minimum while followers remain | Same |
| **Closed** | No | No (`VaultClosed`) | Fully withdrawable | Same; with no position, nothing can block them |

## Follow link (Solana Blink)

Callers post their vault link wherever their group is.

- **On X**, wallet extensions that support Blinks (Phantom, Solflare, Backpack) unfurl it into a card with the vault's rules and **Deposit 50 / 100 / 250 / custom** buttons. This needs the action registered with Dialect for a production domain.
- **In Telegram and Discord**, Blinks don't unfurl. The link opens the vault page and shows its preview image.

![A follow link unfurls into the vault's rules and deposit buttons](images/follow-link.jpg)

| Endpoint | Returns |
|---|---|
| `GET /api/actions/follow/<vault>` | The card: rules summary and deposit buttons |
| `POST /api/actions/follow/<vault>?amount=<usdc>` | An unsigned deposit transaction for the given wallet |
| `/actions.json` | Maps vault pages to the action, so a plain vault URL unfurls |

In the hosted sandbox the card is shown as read-only.

## Telegram bot

[@CoattailVaultsBot](https://t.me/CoattailVaultsBot) brings vaults into chats:

| Command | What it does |
|---|---|
| `/vaults` | Lists vaults with performance and value |
| `/vault <address or link>` | The vault's rules and live numbers, with buttons to open or share it |
| `/ask <address> <question>` | Answers a question from the vault's on-chain data (same assistant as the site) |
| `/alerts <address>` | A message in this chat (private or group) whenever the caller trades (with the fill followers got), announces an exit, cancels it or closes the vault. Callers add the bot to their group from the caller console. |
| A pasted vault link | Replies with the vault's card. In groups it stays quiet unless the address is a vault. |

The bot runs as a webhook on the mainnet site (`app/src/lib/telegram/`), so `/vaults`, `/vault` and `/ask` read mainnet. It turns on when `TELEGRAM_BOT_TOKEN` is set.

### Alerts

**Get alerts in Telegram** on a vault page opens the bot, which turns alerts on for that chat.

- Alerts are built from the program's own events (`Traded`, `ExitRequested`, `ExitCancelled`, `VaultClosed`, `StopTriggered`), so they say exactly what happened on-chain.
- **On mainnet**, the bot replies with a **Connect alerts** link carrying a token signed with a key derived from the bot token, naming only that chat and that vault (valid 30 days). The browser that opens it, usually the caller's, reports each Coattail transaction it sends and each vault event it sees on the vault page. The server reads that transaction from mainnet, keeps only this vault's program events and messages the chat, so a report can only point at a real transaction. No database is needed. Alerts go out while a connected browser is in use; a server-side watcher would remove that limit ([MAINNET.md](MAINNET.md)).
- **In the hosted sandbox**, trades happen in the visitor's browser, so the bot replies to a sandbox vault with a "Connect my sandbox" link. It carries a token signed with a key derived from the bot token that names only that chat and that vault. After each sandbox transaction, the browser asks `/api/telegram/alert` to describe it; the server replays the session, reads the transaction's events and messages that chat. The request names a transaction, never the text, and each token is rate-limited.

![A Telegram alert for a trade](images/telegram-alert.jpg)

## AI helpers

Both use Claude through the Anthropic API, run on the server, and are off unless `ANTHROPIC_API_KEY` is set.

| Feature | Model | What it does |
|---|---|---|
| **Ask about this vault** | Claude Sonnet 5.5 | Answers questions like "what happens if SOL drops 10%?" from data the server reads from Solana for that vault. It explains; it doesn't advise. |
| **Describe the order** | Claude Haiku 5.5 | Turns "buy $2k of SOL at the edge" into the order form. Sizes and prices are computed in the app, and nothing is sent until the caller signs. |

## Caller profiles and comments

- Callers can add a name, bio and social accounts, **signed by the caller's wallet**.
- An X or Telegram account is marked verified once a public post from it contains the vault's address.
- Anyone can comment by signing with their wallet. The server records whether they were a holder at the time, so readers can filter to holders.
- Stored off-chain (a JSON file in the demo, a database in production). Every entry carries its signature. Read-only in the hosted demo.

## The hosted sandbox

Phoenix has no devnet, and a hosted validator would need a server. The demo instead runs **LiteSVM inside a Vercel function**:

```mermaid
sequenceDiagram
    participant B as Browser
    participant S as /api/rpc (Vercel)
    participant L as LiteSVM
    B->>S: JSON-RPC call + this browser's list of sent transactions
    S->>L: load the recorded fork state, replay the list (cached)
    L-->>S: accounts, simulations, results
    S-->>B: answer (falls back to the recording for untouched data)
```

- **The state** (`app/src/snapshot/sandbox.bin.gz`, 1.8 MB) holds the Coattail program, Phoenix's mainnet programs and every account the demo touches. It is copied from a mainnet fork, with mainnet's runtime features and Phoenix's restart-slot check.
- **The demo vaults have four weeks of history**, seeded on the fork by moving its clock forward between trades. The sandbox keeps its own clock (shown in the header), which +24h moves forward.
- **Each visitor's transactions** live in their browser and are replayed on the server, so nothing is shared between visitors.
- **Signatures aren't checked** (the demo wallets hold no keys). Everything else is the real runtime and the real programs, so a rule-breaking trade fails with the program's own error.
- **Price moves** send Phoenix's own instructions: all five SOL oracles report the new price, and each market maker re-centres its quotes. Phoenix's code then recomputes the mark.
- **+24h** moves the clock forward and has the oracles report again, so exit notices end and the cost window rolls over.
- **"Try to drain the vault"** runs on a copy of your sandbox and leaves your session unchanged.

How to rebuild it: [DEVELOPMENT.md](DEVELOPMENT.md#the-hosted-sandbox).
