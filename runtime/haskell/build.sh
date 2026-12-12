#!/usr/bin/env bash
# Builds the workbench GHC-in-browser runtime into $OUT/site:
#   runtime.mjs (main thread)  worker.mjs rootfs.mjs dyld.mjs prelude.mjs post-link.mjs (worker)
#   browser_wasi_shim.mjs (vendored)  bsdtar.wasm  rootfs.tar.zst  index.html (test page)
# Based on GHC's testsuite/tests/ghc-api-browser/playground001.sh, plus extra
# Hackage packages (QuickCheck, random, splitmix) copied into the global db.
#
# Usage: build.sh <out-dir> <bsdtar.wasm>
set -euo pipefail
HERE=$(realpath "$(dirname "${BASH_SOURCE[0]}")")
OUT=$(realpath -m "$1"); BSDTAR=$(realpath "$2")
GHCW=${GHCW:-$HOME/.ghc-wasm-9.14}
source "$GHCW/env"
HC=wasm32-wasi-ghc; PKG=wasm32-wasi-ghc-pkg
export WASM_SO_OPT="--debuginfo --low-memory-unused --strip-dwarf -Oz"
EXTRA_PKGS=(QuickCheck random splitmix)

rm -rf "$OUT"; mkdir -p "$OUT/stage/tmp" "$OUT/pkgs"
T="$OUT/stage/tmp"

# 1. Extra packages, built by cabal into its store (shared libs, see cabal.th.config).
( cd "$OUT/pkgs"
  wasm32-wasi-cabal install --lib "${EXTRA_PKGS[@]}" --package-env="$OUT/pkgs/env" >&2 )
STORE_DB=$(grep '^package-db' "$OUT/pkgs/env" | tail -1 | cut -d' ' -f2)
EXTRA_UNITS=$(grep '^package-id' "$OUT/pkgs/env" | cut -d' ' -f2 | while read -r u; do
  [[ -f "$STORE_DB/$u.conf" ]] && echo "$u"; done)
echo "store units: $EXTRA_UNITS" >&2

# 2. The playground library.
( cd "$OUT/pkgs"
  $HC -v1 -package ghc -shared -dynamic -no-keep-hi-files -no-keep-o-files -O2 \
    -odir "$OUT/pkgs/obj" -hidir "$OUT/pkgs/obj" \
    "$HERE/Workbench.hs" -o "$T/libworkbench.so" >&2 )

# 3. C libs.
WASI_SDK_BIN=$(dirname "$(command -v wasm32-wasi-clang)")
cp -r "$WASI_SDK_BIN/../share/wasi-sysroot/lib/wasm32-wasi" "$T/clib"
find "$T/clib" -type f ! -name "*.so" -delete
rm -f "$T/clib/libsetjmp.so" "$T"/clib/libwasi-emulated-*.so

# 4. GHC libdir, trimmed.
mkdir "$T/hslib"
cp -r "$($HC --print-libdir)" "$T/hslib/lib"
DB="$T/hslib/lib/package.conf.d"
$PKG --no-user-package-db --global-package-db="$DB" unregister Cabal Cabal-syntax
HS_SEARCHDIR=$(dirname "$(find "$T/hslib/lib" -type f -name "libHSghc-prim-*.so" | head -1)")
rm -rf "$HS_SEARCHDIR"/*Cabal*

# 5. Extra units: .so files next to the others, interfaces under hslib/lib/extra/<unit>,
#    conf rewritten to ${pkgroot}-relative paths (${pkgroot} = hslib/lib).
SEARCH_REL=${HS_SEARCHDIR#"$T/hslib/lib/"}
for u in $EXTRA_UNITS; do
  conf="$STORE_DB/$u.conf"
  udir="$(dirname "$STORE_DB")/$u"
  mkdir -p "$T/hslib/lib/extra"
  cp -r "$udir" "$T/hslib/lib/extra/$u"
  find "$T/hslib/lib/extra/$u" -name "*.so" -exec mv {} "$HS_SEARCHDIR/" \;
  sed "s|$udir|\${pkgroot}/extra/$u|g" "$conf" \
    | perl -0pe "s|^dynamic-library-dirs:.*?\n(?=\S)|dynamic-library-dirs: \\\${pkgroot}/$SEARCH_REL\n|ms" > "$DB/$u.conf"
done
$PKG --no-user-package-db --global-package-db="$DB" recache
$PKG --no-user-package-db --global-package-db="$DB" check 2>&1 | grep -v 'haddock' >&2 || true

find "$T/hslib/lib" "(" -name "*.hi" -o -name "*.a" -o -name "*.p_hi" -o -name "libHS*_p.a" \
  -o -name "*.p_dyn_hi" -o -name "libHS*_p*.so" -o -name "libHSrts*_debug*.so" ")" -delete
rm -rf "$T/hslib/lib/doc" "$T/hslib/lib/html" "$T/hslib/lib/latex" "$T"/hslib/lib/*.js "$T"/hslib/lib/*.txt
LIBDIR=$($HC --print-libdir)
mkdir -p "$OUT/site"
cp "$LIBDIR"/*.mjs "$OUT/site/"
rm -f "$T"/hslib/lib/*.mjs

# 6. Site. patch-dyld.mjs points dyld.mjs at the vendored WASI shim
#    (haskell-wasm/browser_wasi_shim@2f86b49, the commit esm.sh served on 2026-12-09) and
#    speeds up linking.
VSEARCH="/tmp/hslib/lib/$SEARCH_REL"
node "$HERE/patch-dyld.mjs" "$OUT/site/dyld.mjs"
sed "s|@HS_SEARCHDIR@|$VSEARCH|" "$HERE/worker.mjs" > "$OUT/site/worker.mjs"
cp "$HERE/runtime.mjs" "$HERE/rootfs.mjs" "$HERE/vendor/browser_wasi_shim.mjs" "$OUT/site/"
cp "$BSDTAR" "$OUT/site/bsdtar.wasm"
( cd "$OUT/stage" && ZSTD_CLEVEL=19 ZSTD_NBTHREADS=0 tar -cf "$OUT/site/rootfs.tar.zst" --zstd tmp )
du -sh "$OUT/stage/tmp" "$OUT/site/rootfs.tar.zst" >&2
echo "search dir: $VSEARCH" >&2
