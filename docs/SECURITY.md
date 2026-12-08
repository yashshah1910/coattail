# Security model and known limits

[← README](../README.md) · [How it works](HOW-IT-WORKS.md) · [Testing](TESTING.md) · [Mainnet plan](MAINNET.md)

> **Experimental beta.** Don't use it with money you can't lose. The path to real money is in [MAINNET.md](MAINNET.md).

## What the program guarantees

| Guarantee | How |
|---|---|
| **Nobody can take the money** | No admin instruction. The only paths that move funds out pay depositors their own share. |
| **Same fill for everyone** | One Phoenix trader account per vault, owned by the vault PDA. Each trade is one order. |
| **The right market** | Checked at creation: a real Phoenix orderbook for the stated asset, with its own spline. Price and leverage checks read the market orders go to. |
| **The exchange's own accounts** | At creation, the vault's PhUSD mint, global vault, perp asset map, withdrawal queue and Ember accounts must match Phoenix's global configuration and Ember's PDAs. On every call, arena accounts must be owned by Phoenix and match its headers. |
| **Prices near the mark** | Limit prices within the band (≤1%) of the mark read **before** the order. |
| **Leverage cap** | Checked **after** the fill. Reduce-only orders skip it, but still face the price band and the cost cap. |
| **Stop-loss without the caller** | Once the mark reaches the caller's stop, anyone can close the position; the order is reduce-only and goes through the same band and caps, plus a 0.5% reserve on the 30-day cap that only stops can use, and a large position can close in pieces. While the position is open the caller can't weaken the stop: it must protect that position, can't be set where the mark has already passed it (so it can't be fired straight into the caller's own quotes), and while it protects a position it can only move closer to the mark. A trade that leaves the vault flat, flips it, or opens from flat clears the stop, so it never fires on a later position; a caller can therefore end a stop only by closing the position, which is itself a trade under the same band and caps. It isn't a guarantee: it fills at the band edge, and a caller who has already spent the cost caps on their own quotes can leave its reserve too small. A keeper (`app/scripts/keeper.ts`) fires reached stops; anyone can run one. |
| **Fees can't be redirected** | Vault orders can pay a builder fee only to Coattail's builder, fixed in the program; withdrawals pay none. The rate (2 bps) is what that builder registered with Phoenix, not a program constant, and the program doesn't force orders through Flight: the fee is collected on the orders the app and keeper route through it. |
| **Bounded self-dealing** | Trades that add risk stop once what trades cost the vault (distance from the mark, or the drop in equity including fees, whichever is larger) passes 0.5% of the vault in 24 hours. Every trade, closing ones included, stops once fills away from the mark have handed counterparties 1% of the vault in 30 days; a triggered stop may go to 1.5%. |
| **Risk can always be cut** | Closing trades never face the daily cap, and a triggered stop has 0.5% of the vault on the 30-day cap that ordinary trades can't use. A caller's own reduce-only trades can still be refused by the 30-day cap once it's used up. |
| **Nothing moves the mark first** | Trades, deposits and withdrawals must be the transaction's own instruction (not called from another program). A trade may only follow compute-budget instructions; a deposit or withdrawal, compute-budget and token-account setup. |
| **Fair withdrawals** | You close only your slice, pay only your slice's cost, and set a minimum payout and a maximum unwind cost (0.5% by default). If the slice can't close, nothing changes. |
| **Fair pricing** | A 0.1% spread on deposits and withdrawals stays with the other holders. Stray tokens sent to the vault are swept in before pricing, so donations can't block withdrawals. A 1 USDC minimum deposit prevents dust share tricks. |
| **Skin in the game** | The caller keeps 5–50% of the vault (set per vault); vault size is capped by the caller's stake. |
| **No surprise exits** | The caller needs ≥24h notice to take their stake; while winding down the vault only reduces risk and takes no deposits. |
| **A clean ending** | After notice, once flat, `close_vault` ends trading and deposits for good; followers keep withdrawing. |

## Known limits

**Self-dealing is bounded, not eliminated.**
A dishonest caller with resting orders on Phoenix could trade the vault against them at up to the band from the mark. The 30-day cap stops it once fills away from the mark have handed over **1% of the vault in 30 days** (the daily cap slows new risk further). Their own stake takes only its pro-rata share of the loss, so at a 10% stake a caller could still net about **0.9% of the vault a month**. Stops add their reserve (0.5%) to that: a stop can't be set where the mark has already passed it, but a caller can set one just under the mark and fire it into their own bids on the next small dip, so the worst case is 1.5% handed over and about **1.35% netted** in 30 days. Every such trade is public. Trading ahead of the vault from another account is bounded only to the extent it shows up as fills away from the pre-trade mark.

**Fees are bounded by the daily cap, not the 30-day cap.**
The 30-day cap counts the price paid away from the mark, which is what a counterparty receives. Phoenix's trading fees go to Phoenix and count toward the daily cap on opening trades (0.5% of the vault in 24 hours, fees included). Closing trades aren't capped daily, so a caller churning positions could cost the vault roughly twice that in fees a day. It gains the caller nothing unless Phoenix pays them a rebate or referral share on the vault's volume; a 30-day fee cap is on the mainnet list.

**Withdrawals are bounded per withdrawal, not by the 30-day cap.**
A withdrawal's unwind order is not a caller trade, so it doesn't count toward the caps. A caller with resting orders at the band edge could fill it there, but the withdrawer sets the limit: by default closing their slice may cost at most 0.5% of it, or the full band if they choose to allow it. If the book is worse, nothing happens and they can retry.

**The 30-day cap can block closing trades too.** Once a vault has handed 1% away in 30 days, closing trades must fill at or better than the mark. Followers can still withdraw (their slice is closed under the withdrawal's own cost limit), and Phoenix's liquidation rules still apply.

**The caller's stake can be hedged.** The stake is locked while followers remain, but nothing stops a caller taking the opposite position in a personal account at the mark. That costs the vault nothing, so no cap sees it, and it means the stake no longer guarantees the caller shares followers' losses. Followers see the caller's public track record either way.

**Earlier transactions can move the mark.**
Within a transaction nothing can come before a trade, and a trade can't be called from another program. But a caller who moves Phoenix's mark in an earlier transaction in the same block or bundle is limited only by Phoenix's mark rules (oracle prices blended with the book, clamped) and the 1% band. An on-chain check can't see other transactions.

**Withdrawals depend on the book.**
If Phoenix can't close your slice inside the band at your cost limit, or queues the withdrawal, the transaction reverts and nothing changes. You can retry, or allow up to the full band.

**Deposits and withdrawals price at Phoenix's mark.**
If the mark lagged the market, someone could time a round trip. The 0.1% spread each way and Phoenix's fee make that cost at least 0.2% plus the fee. There's no lockup: shares are ordinary tokens, so a per-wallet lockup could be bypassed by moving them.

**A withdrawal's market impact falls on those who stay.**
A withdrawer pays for their own slice's fill and fees, measured at the mark before the order. If closing the slice moves Phoenix's mark, the change in value of the remaining position is shared by the holders who stay, as with any fund redemption. The 0.1% exit spread they keep offsets typical impact.

**Profit share timing.**
Profit share is paid at the current mark (including unrealized gains) whenever someone deposits or withdraws, so a caller could time it with a deposit.

**The caller's other wallets.**
The exit notice covers the caller's stake. Money the caller holds through another wallet is a follower's and can leave any time, like everyone else's.

**The program is upgradeable.**
It has no admin instruction, but whoever holds the upgrade authority could deploy new code. The plan is a timelocked multisig during a beta, then `--final` ([MAINNET.md](MAINNET.md)).

**Phoenix dependencies.**
Each vault's trader account is onboarded through Coattail's Phoenix Flight builder (or Phoenix's onboarding API); the vault PDA never signs either flow. Phoenix account fields are read at fixed offsets after checking discriminators and asset ids, so a Phoenix layout change makes trades fail rather than misread, but vaults would wait for an update.

**The hosted sandbox's alerts.**
In the sandbox, signatures aren't checked, so anyone holding a chat's alert token could replay trades from their own sandbox session into that chat. Tokens are per chat and rate-limited, and alerts are marked "(sandbox)". On mainnet the server reads each reported transaction from the chain, so a token holder can only make that chat hear about the vault's real transactions.

## Reporting a vulnerability

Please report privately through [GitHub's security advisories](https://github.com/yashshah1910/coattail/security/advisories/new) rather than in a public issue.

## Onboarding a vault on Phoenix

After `create_vault`, the vault's trader account (Phoenix PDA `["trader", vault, [0, 0]]`, authority = the vault PDA) is registered and enabled through Phoenix's onboarding API (`/v1/exchange/build-register-ixs` then `/v1/exchange/send-register-ixs`). The vault PDA never signs in that flow, so onboarding can't give anyone access to vault funds.
