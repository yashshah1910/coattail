#!/bin/bash
# Start a local Surfpool fork of Solana mainnet, deploy Coattail, and prepare Phoenix markets.
# Requires: surfpool (github.com/solana-foundation/surfpool), Solana CLI, a built target/deploy/coattail.so.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p target/demo
[ -f target/demo/deployer.json ] || solana-keygen new --no-bip39-passphrase --silent -o target/demo/deployer.json
DEPLOYER=$(solana-keygen pubkey target/demo/deployer.json)
surfpool start --network mainnet --no-tui --no-deploy --yes --airdrop "$DEPLOYER" \
  --airdrop-keypair-path target/demo/deployer.json --log-path target/demo/surfpool-logs > target/demo/surfpool.out 2>&1 &
until curl -s -m 2 http://127.0.0.1:8899 -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' | grep -q ok; do sleep 1; done
solana program deploy --url http://127.0.0.1:8899 --keypair target/demo/deployer.json \
  --program-id target/deploy/coattail-keypair.json target/deploy/coattail.so
cargo run -q -p coattail-tests --bin demo -- prep
echo "Fork ready on http://127.0.0.1:8899. Fund a wallet: cargo run -p coattail-tests --bin demo -- fund <wallet> 5000"
