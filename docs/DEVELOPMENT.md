# Development

[← README](../README.md) · [How it works](HOW-IT-WORKS.md) · [Testing](TESTING.md)

## Requirements

- Rust and the Solana CLI (Agave 4.x) with platform tools v1.58
- Node 22
- [Surfpool](https://github.com/solana-foundation/surfpool), for the mainnet fork

## Build and test

```bash
scripts/test.sh
```

Builds the program with `cargo build-sbf`, runs the unit tests, downloads Phoenix's mainnet programs (cached in `target/deploy/.cache`) and runs the integration tests.

```bash
cd app && npm install
npm run lint && npm run typecheck && npm test
```

## Run on a mainnet fork

Phoenix has no devnet, so local runs use a fork of Solana mainnet. Phoenix's programs, markets and SOL order book are copied from mainnet on demand. No real funds are used.

```bash
scripts/fork.sh                          # start the fork, deploy Coattail
cd app && cp .env.example .env.local && npm run dev
```

Open `http://localhost:3000/create?as=caller` and `http://localhost:3000/?as=follower` in two tabs, and connect the **Demo wallet** in each (a local-only burner key per tab). Then:

```bash
cargo run -p coattail-tests --bin demo -- fund <wallet> 5000   # SOL for fees + 5,000 test USDC
cargo run -p coattail-tests --bin demo -- onboard <vault>      # stands in for Phoenix's onboarding
cargo run -p coattail-tests --bin demo -- price 66             # move SOL-PERP
```

## Environment variables (`app/.env.local`)

| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_RPC_URL` | RPC endpoint (defaults to `http://127.0.0.1:8899`) |
| `NEXT_PUBLIC_SNAPSHOT=1` | Hosted sandbox mode (see below) |
| `ANTHROPIC_API_KEY` | Turns on the vault assistant and order parsing |
| `TELEGRAM_BOT_TOKEN` | Turns on the Telegram bot; then open `/api/telegram/setup?key=<sha256 of the token>` once (`echo -n "$TOKEN" \| shasum -a 256`). The mainnet site can take the bot over with `/api/telegram/setup?claim=1`. |
| `NEXT_PUBLIC_POSTHOG_KEY` | Turns on PostHog analytics and session replay (inputs masked), sent through the site's `/ingest` path |
| `MAINNET_RPC_URL` | Server-only mainnet RPC for the `/api/rpc` proxy (defaults to the public endpoint) |

`.env.local` is ignored by git; never commit keys.

## The hosted sandbox

The Vercel deployment needs no validator. It's built from a seeded fork in three steps:

```bash
export RPC_URL=http://127.0.0.1:8999        # a fresh fork with Coattail deployed
cargo run -p coattail-tests --bin demo -- prep
cargo run -p coattail-tests --bin seed -- app/src/snapshot/social.json   # vaults, followers, trades, profiles
cd app && JITI_ALIAS="{\"@\":\"$PWD/src\"}" npx jiti scripts/build-sandbox.ts  # LiteSVM state from the fork
```

Then record: run a production build with `NEXT_PUBLIC_SNAPSHOT=1 SNAPSHOT_RECORD_UPSTREAM=$RPC_URL`, visit every page, and turn `.snapshot/recording.jsonl` into `src/snapshot/rpc.json`.

- `build-sandbox.ts` copies the programs and every account the demo touches, with the fork's clock, restart slot and mainnet's runtime features, plus the oracle and market-maker accounts used for price moves.
- While recording, account reads and simulations are answered from that same LiteSVM state, so the recording and the sandbox always agree.
- After a program change, `scripts/update-sandbox-programs.ts` (run the same way) swaps the new binary in without touching any account.

How it works at runtime: [HOW-IT-WORKS.md](HOW-IT-WORKS.md#the-hosted-sandbox).

## Repository layout

```
programs/coattail/src/
  lib.rs               Instruction entry points
  instructions/        create_vault, deposit, withdraw, trade, exit, close
  math.rs              Shares, NAV, profit share, spread, cost cap (unit-tested)
  phoenix.rs           Phoenix / Ember / Hawkeye CPIs and account checks
  state.rs             Vault, mandate, trade budget
tests/
  tests/vault_flow.rs  Integration tests on Phoenix's mainnet programs
  src/bin/             Demo and seed tools for the fork
app/src/
  app/                 Pages and API routes (RPC sandbox, Blink, Telegram, AI)
  components/          UI
  lib/                 Instruction encoding, Phoenix views, sandbox, Telegram, AI
scripts/               test.sh, fork.sh
docs/                  These docs
```
