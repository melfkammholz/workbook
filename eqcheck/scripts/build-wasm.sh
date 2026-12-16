#!/usr/bin/env bash
# Builds eqcheck for wasm32-wasi and shrinks it with wasm-opt.
#
# usage: scripts/build-wasm.sh [OUT.wasm]     (default: ../runtime/eq/eqcheck.wasm)
#
# Needs ghc-wasm-meta (FLAVOUR=9.10); ~/.ghc-wasm/env is sourced when the tools
# are not on the PATH.

set -euo pipefail
out=$(realpath -m "${1:-$(dirname "$0")/../../runtime/eq/eqcheck.wasm}")
cd "$(dirname "$0")/.."

if ! command -v wasm32-wasi-cabal > /dev/null && [[ -f ~/.ghc-wasm/env ]]; then
  # shellcheck disable=SC1090
  source ~/.ghc-wasm/env
fi

wasm32-wasi-cabal build -v0 exe:eqcheck
mkdir -p "$(dirname "$out")"
wasm-opt -Oz "$(wasm32-wasi-cabal list-bin -v0 exe:eqcheck)" -o "$out"
echo "$out: $(stat -c%s "$out") bytes"
