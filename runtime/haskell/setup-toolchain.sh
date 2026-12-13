#!/usr/bin/env bash
# Installs what build.sh needs, pinned: the wasm32-wasi GHC 9.14 toolchain (ghc-wasm-meta at META_REV) into
# $GHCW (default ~/.ghc-wasm-9.14), and bsdtar.wasm into $BSDTAR (default .runtime/bsdtar.wasm).
# Needs curl, jq, unzip, zstd. Used by CI; then: GHCW=… BSDTAR=… npm run build:runtime
#
# Usage: runtime/haskell/setup-toolchain.sh
set -euo pipefail
# ghc-wasm-meta 2026-12-10, whose 9.14 flavour is GHC 9.14.1.20261206 (bindists 20261206T191511).
META_REV=4890c0fd6025b961956f0371e25053c4d8500340
BSDTAR_URL=https://haskell-wasm.github.io/bsdtar-wasm/bsdtar.wasm
BSDTAR_SHA256=e13ebb15ca0971f6629a6313bc043c532dd9be3a0e6bb0b7f8a395de835ad0c0
GHCW=$(realpath -m "${GHCW:-$HOME/.ghc-wasm-9.14}")
BSDTAR=$(realpath -m "${BSDTAR:-.runtime/bsdtar.wasm}")

TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
curl -fsSL "https://github.com/haskell-wasm/ghc-wasm-meta/archive/$META_REV.tar.gz" | tar -xz -C "$TMP"
( cd "$TMP/ghc-wasm-meta-$META_REV" && FLAVOUR=9.14 PREFIX="$GHCW" ./setup.sh >&2 )
# The Hackage index, for the extra packages build.sh installs.
( source "$GHCW/env" && wasm32-wasi-cabal update >&2 )

mkdir -p "$(dirname "$BSDTAR")"
curl -fsSL -o "$BSDTAR" "$BSDTAR_URL"
echo "$BSDTAR_SHA256  $BSDTAR" | sha256sum -c - >&2
