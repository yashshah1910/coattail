# Coattail web app

Next.js (App Router) front end for the Coattail vault program. Followers browse vaults, read the
rules each vault enforces on-chain, and deposit or withdraw. Callers create vaults, trade, and
manage their stake and exit notice.

## Run it

```bash
cd app
npm install
cp .env.example .env.local   # then edit if needed
npm run dev                  # http://localhost:3000
```

Other scripts:

| Command | What it does |
|---|---|
| `npm run build` | Production build (type-checks too) |
| `npm run start` | Serve the production build |
| `npm run lint` | ESLint (Next.js core-web-vitals + TypeScript rules) |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Vitest unit tests for instruction encoding, account decoding and event parsing |

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `NEXT_PUBLIC_RPC_URL` | `http://127.0.0.1:8899` | Solana JSON-RPC endpoint (local validator, local fork, devnet or mainnet) |
| `NEXT_PUBLIC_ENABLE_DEMO_WALLET` | unset | Set to `1` to offer the browser demo wallet on a non-local RPC |

Everything else lives in `src/config.ts`:

- Program id (from `declare_id!` in `programs/coattail/src/lib.rs`) and the fixed Phoenix, Hawkeye
  and Ember addresses the program checks.
- Phoenix GlobalTraderIndex / ActiveTraderBuffer arena lists, passed as remaining accounts.
- Market units per market (`tickSize`, `baseLotDecimals`). SOL uses tick size 100 on mainnet and
  10 on the local test exchange; a local RPC defaults to the local profile. Add confirmed markets
  to `KNOWN_MARKETS` by orderbook address. The caller console also lets you override them.
- Optional defaults for the Create vault form's Phoenix accounts.

Per-vault Phoenix accounts (market, spline, asset id, perp asset map, global vault, withdraw
queue, Ember state and vault, PhUSD mint) are read from the vault's own `PhoenixConfig`.

## Wallets

Phantom and Solflare through `@solana/wallet-adapter-react`. Solflare works inside the Solflare
mobile in-app browser.

On a local RPC there is also a **Demo wallet**: a throwaway keypair generated in the browser and
kept in `localStorage`, so you can demo against a local validator or fork without installing an
extension. Use "Airdrop 2 SOL (local)" from the wallet menu for fees. It is for local demos only;
never send real funds to it.

## How it talks to the chain

- `src/lib/coattail.ts`: one function per program instruction, hand-encoded (Anchor
  discriminator `sha256("global:<name>")[..8]` + borsh args) with the exact account order used in
  `tests/src/lib.rs`. PDA helpers for the vault, share mint, vault token accounts and the vault's
  Phoenix trader account.
- `src/lib/vault.ts`: decodes the `Vault` account and lists all vaults with
  `getProgramAccounts` filtered on the account discriminator.
- `src/lib/events.ts`: parses `Deposited`, `Withdrawn`, `Traded`, `ProfitSharePaid`,
  `ExitRequested` and `ExitCancelled` from `Program data:` log lines of the vault's transactions,
  and builds the NAV-per-share history from them.
- `src/lib/phoenix.ts`: live NAV and position. It simulates Hawkeye's read-only
  `view_margin` / `view_margin_for_asset` instructions (nothing is signed or sent) and decodes the
  return data with the same offsets the program uses. If the vault's trader account is not
  onboarded yet, the app says so and falls back to event data.

Transactions that touch Phoenix are sent with a 1.4M compute-unit limit. Follower deposits and
withdrawals create the needed associated token accounts idempotently in the same transaction.

## Pages

- `/`: what Coattail is, and every vault on the cluster.
- `/vault/[address]`: rules enforced on-chain, caller stake and capacity, exit status, position,
  NAV history, activity, deposit and withdraw.
- `/vault/[address]/caller`: caller console (trade within the price band, reduce-only, announce or
  cancel exit, add or withdraw stake). Controls are enabled only for the vault's caller wallet.
- `/create`: create a vault. After creating it, the vault's Phoenix trader account must be
  onboarded by Phoenix before the caller adds their stake.
