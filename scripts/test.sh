#!/bin/bash
# Build the program and run integration tests against Phoenix's mainnet programs in LiteSVM.
set -euo pipefail
cd "$(dirname "$0")/.."
# Tests build the program with a public test builder key (see phoenix.rs); the deployable build is target/deploy.
cargo build-sbf --tools-version v1.58 --manifest-path programs/coattail/Cargo.toml --sbf-out-dir target/test-deploy --features test-builder
# Test-only program that forwards an instruction, to show a trade called from another program is refused.
cargo build-sbf --tools-version v1.58 --manifest-path programs/cpi-probe/Cargo.toml --sbf-out-dir target/deploy
cargo test -p coattail --lib
PHOENIX_MAINNET_BPF_PROGRAMS=1 \
PHOENIX_MAINNET_BPF_PROGRAM_CACHE_DIR="$PWD/target/deploy/.cache" \
RISE_SDK_LOCALNET_REQUIRE_PROGRAMS=1 \
  cargo test -p coattail-tests -- --test-threads=1 "$@"
