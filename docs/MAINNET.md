# Mainnet launch checklist

[← README](../README.md) · [Security](SECURITY.md) · [How it works](HOW-IT-WORKS.md)

What has to be true before Coattail holds real money, in the order it would be done. Items marked done are in this repository today.

## 1. The program

- [x] Every rule the README claims is enforced on-chain and covered by an integration test against Phoenix's mainnet programs (`scripts/test.sh`, run in CI).
- [x] No admin instruction; nobody can move deposits or change a vault's rules through the program.
- [x] Wind-down path: after an exit's notice period and with the position flat, `close_vault` ends trading and deposits for good; followers keep withdrawing and the caller's minimum stake is released.
- [x] Exit notice of at least 24 hours.
- [ ] Independent audit of the program, including the hand-encoded Phoenix, Ember and Hawkeye CPIs and every fixed byte offset read from Phoenix accounts (`programs/coattail/src/phoenix.rs`). On the list: only the first trader-index and trader-buffer arena accounts are matched to Phoenix's global configuration; the rest are checked to be Phoenix-owned, relying on Phoenix to validate them.
- [ ] A 30-day cap on Phoenix fees paid by the vault, sized from real trading data, so fee churn is bounded like price cost.
- [ ] Beta limits for the first weeks: a maximum vault size and a maximum number of vaults, removed by an upgrade once the program has run without incident.
- [ ] Verifiable build (`solana-verify build`), with the hash published next to the program address so anyone can check the deployed code is this repository.

## 2. Upgrade authority

- [ ] During the beta, the upgrade authority is a Squads multisig with a timelock long enough for followers to withdraw before any upgrade lands (at least the 24-hour exit notice).
- [ ] After the beta, the upgrade authority is removed: `solana program set-upgrade-authority <PROGRAM_ID> --final`. From then on the code can't change either.

## 3. Phoenix

- [x] A self-serve path for onboarding a vault's trader account, which a program PDA can't sign for itself: Phoenix's **no-referral onboarding API** (`/v1/exchange/build-register-ixs`, then `/v1/exchange/send-register-ixs`) accepts a PDA as the trader authority; the fee payer signs and Phoenix co-signs. The vault PDA never signs, so onboarding can't give anyone access to vault funds.
- [x] Coattail's Flight builder (`J3uS…MqR`, 2 bps) registered against Phoenix's real Flight program on a mainnet fork, and vault orders through it are tested (`builder_fee_goes_to_coattail_through_flight`).
- [x] Full launch rehearsed on a mainnet fork with `app/scripts/mainnet.ts`, which simulates every step before it sends: deploy, onboard the builder and vault, register the builder, create the vault, deposit the caller's stake, buy through Flight, set a stop, sell.
- [x] A stop keeper, `app/scripts/keeper.ts`: finds every reached stop and fires it (Flight first, then direct). Rehearsed on the mainnet fork: it found a reached stop and closed the vault's position.
- [x] A keeper watching the mainnet vault's stop.
- [ ] Run the keeper from more than one place, on a server rather than a laptop; anyone else can run one too.
- [x] Launched on mainnet with that script (8 Dec 2026): program [`7JZs…4Cc`](https://solscan.io/account/7JZsEEpHFbjE6RpmwcWzoucuL6vuhP9h72VfM5WAJ4Cc), vault #1 [`FMvx…shs`](https://solscan.io/account/FMvxum22zhFgUWZiD7QHLF1gSiujs6eM3G3nRJ5toshs) with the caller's 5 USDC stake, builder registered in Flight at 2 bps, first trade through Flight and a stop at $57. Phoenix's onboarding API accepted the vault's program address on mainnet.
- [ ] Agreement on account layout stability, or a release channel to hear about Phoenix upgrades before they ship. Coattail checks discriminators and asset ids before reading fixed offsets, so a layout change makes trades fail rather than misread, but vaults would be stuck until Coattail is updated.
- [ ] Mainnet market list: start with SOL-PERP only; add markets one at a time after checking their tick sizes and liquidity inside the price bands.

## 4. The app

- [ ] Demo wallet off; real wallets only (Phantom, Solflare, Backpack), with a paid RPC provider.
- [ ] Caller profiles and comments in a database (they are a JSON file in the demo), still signed by the wallet that wrote them.
- [x] Telegram alerts for followers, built from the program's events: trades with the fill, exit notices, closing (working in the hosted sandbox).
- [x] The same alerts on mainnet, without a database: the browser that connects a chat (usually the caller's) reports each Coattail transaction it sends or sees, and the server reads it from the chain before posting. Next: a server-side watcher, so alerts don't depend on a browser being open.
- [ ] Monitoring: each vault's NAV, leverage and cost-cap usage, with alerts when a vault approaches its limits.
- [ ] Terms of use and blocking for restricted jurisdictions.

## 5. Running it

There is no admin instruction, so there is nothing an operator can do to any vault's money, in an incident or otherwise. An incident plan is therefore about telling people and, while the multisig still holds the upgrade authority, shipping a fix through the timelock:

1. Post on the site banner, in Telegram and on X: what happened and what followers should do (usually: withdraw).
2. If a fix is needed, propose the upgrade to the multisig; it lands only after the timelock, which gives everyone time to leave first.
