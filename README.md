# workbook-base

Builds a workbook (a content repository: `workbook.yml`, `chapters/*/chapter.yml`, Typst texts, code) into a static
site that runs entirely in the browser. Formats: `format/chapter-yml.md`, `format/threads.md`, `format/typst.md`.

```sh
node src/build/cli.ts build [--chapters 01-expressions-functions] [--out dist] <course-dir>
node src/build/cli.ts dev   [--chapters …] [--port 5173] <course-dir>     # live: rebuilds on every change
node test/e2e-ch01.mjs <course-dir>/dist <screenshot-dir>                  # browser check of chapter 01
npm run typecheck
```

- `src/build/`: the build. `content.ts` reads the course and compiles the chosen chapters (typst.ts, no Typst
  CLI); `html.ts` splits the marked asides, fills in xref titles and highlights code with the editor's own modes (`app/src/highlight.ts`), so texts and editor colour code alike; `code.ts` splits
  `#ifdef TEMPLATE` into starter and solution; `bib.ts` reads `references.bib`.
- `src/widgets/`: shared by the build and the app: `fold.ts` works out a fold from a data declaration, and
  `evaluations.ts` builds the expressions the fold widgets show. The build evaluates them (`src/build/evaluate.ts`:
  the browser's GHC image, run in a Node worker thread by `ghcHost.ts`) and writes the results into the widget as
  `data-results`, so a lesson never starts GHC. Results are cached in `.runtime/evaluations.json`; GHC starts only
  for new expressions (about 4 s).
- `src/types.ts`: the data the build writes (`data/course.json`, `data/chapters/<id>.json`, `data/typst.css`).
- `app/`: the site (Vite, React). Hash routes, student work in IndexedDB, CodeMirror editor, GHC and SWI-Prolog in
  Workers (`haskell.ts`, `prolog.ts`, picked by language in `runtimes.ts`). `app/src/widgets/`: the widgets in
  compiled text (ported from the old app, plain CSS in `widgets.css`); `Html` in `ui.tsx` mounts them. Kinds the
  app does not know stay as Typst wrote them. `widgets/evalpath/` is eval-path's tiny language, copied from the old app;
  `widgets/unify/` holds Prolog terms, substitutions and the unification algorithm for `substitution`, `disagreement` and
  `unification`.
  An SLD tree (`.sld`) has its own panel, `pages/SldPanel.tsx`: the tree drawn as it is written (`sld/SldTreeView.tsx`,
  `sld/layout.ts`, from sldcheck's web page), syntax errors as the student types, and "Baum prüfen", which lists every
  problem sldcheck finds and marks it in the editor and the picture.
  `#sld-tree` in a text shows the same viewer (`widgets/SldPicture.tsx`); the build checks and reads its tree.
- `assets/`: the Typst prelude and the Haskell test library: `Workbook/Check.hs`, and for checks of console IO
  `Workbook/Console.hs` with its test-only `Prelude`, `System.IO` and `Control.Concurrent` (`Workbook/Shadow/`).
- `runtime/haskell/`: GHC in the browser (from spike 1). The image (49 MB) is built with
  `BSDTAR=.runtime/bsdtar.wasm npm run build:runtime` into `.runtime/haskell-build/site` (git-ignored; needs the
  wasm32-wasi GHC 9.14 toolchain in `~/.ghc-wasm-9.14`). The build copies it into the site. A REPL statement
  reads stdin from the page: `Workbench.hs` gives each statement a fresh stdin whose reads await
  `globalThis.wbReadStdin()` in the worker; `runtime.mjs` `input(text)` answers, and the timeout stops while it
  waits. In the REPL, Enter sends the line, Ctrl+D ends the input. `runtime/haskell/setup-toolchain.sh` installs the
  toolchain (ghc-wasm-meta pinned to one commit) and `bsdtar.wasm` (checksum checked); CI runs it and then
  `npm run build:runtime` (workbook-deklprog's `.github/workflows/pages.yml`, which caches the image until
  `runtime/haskell/` changes).

- `runtime/sld/`: [sldcheck](https://github.com/melfkammholz/sldcheck), which checks SLD trees, compiled to
  WebAssembly (`sldcheck.wasm`, 0.6.0.0, 2.9 MB, checked in) and run in `runtime/wasi/worker.mjs` with the WASI shim of the Haskell
  runtime; `app/src/sld/checker.ts` drives it. `npm run build:sldcheck` rebuilds the wasm from a checkout in
  `../../sldcheck` (or `$SLDCHECK`; needs ghc-wasm-meta with `FLAVOUR=9.10` in `~/.ghc-wasm`). The build runs the same
  module under Node's WASI (`src/build/sldcheck.ts`) to check every reference tree and every `#sld-tree`.
- `eqcheck/`: a checker for equational proofs (Haskell; `eqcheck/README.md`), for `.eq` exercises: `pages/EqPanel.tsx`
  shows them, `app/src/eq/checker.ts` runs `runtime/eq/eqcheck.wasm` (checked in; `npm run build:eqcheck` rebuilds it with
  the toolchain of sldcheck), and the build checks every reference proof with it (`src/build/eqcheck.ts`).
- `runtime/wasi/worker.mjs`: the Worker both checkers run in, one fresh WASI instance per request; `app/src/wasiTool.ts`
  (app) and `src/build/wasi.ts` (build) drive it.
- `runtime/prolog/`: SWI-Prolog in the browser (from spike 2): `worker.js` and the drivers `workbook_{check,load,repl}.pl`.
  The build copies them with `swipl-web.{js,wasm,data}` from the pinned npm package `swipl-wasm`. Tests get a fresh
  instance per run; the REPL keeps one, and a call that hangs or is stopped restarts the Worker.

Browser tests: `test/e2e-ch0{1,2,3}.mjs`, `test/e2e-ch06.mjs`, `test/e2e-ch15.mjs`, `test/e2e-ch04-09.mjs`
(chapters 04, 05, 07, 08, 09), `test/e2e-ch10-16.mjs` (chapters 10–14, 16: eval-path, REPL stdin), `test/e2e-ch17.mjs` (chapter 17: SLD trees), `test/e2e-ch18-23.mjs` (chapters 18–23: every item page, an xref into
chapter 15, the Prolog REPL with negation, cut, is/2, call/N, findall/3), `test/e2e-eq.mjs` (chapter 13: equational proofs), `test/e2e-offline.mjs` (chapter 01), and `test/e2e-solutions.mjs <dist> <shots>
<chapter>...`, which runs every check file of the given chapters against its starter and its solution. Each test
needs its own chapters built (and chapter 01, which the home page links first); more may be built. One build for all:
`--chapters 01-expressions-functions,02-types,03-polymorphism,04-pattern-matching,05-testing,06-higher-order-functions,07-abstract-data-types,08-type-classes,09-sequences,10-list-comprehensions,11-lazy-evaluation,12-input-output,13-functors-monads,14-test-data-generation,15-prolog-basics,16-programming-techniques,17-computation,18-negation,19-cut,20-arithmetic,21-higher-order-predicates,22-encapsulation,23-logic-puzzles`
(the whole course).

Run with Node ≥ 24 directly from the TypeScript sources (type stripping). Installed from GitHub into
`node_modules`, Node will not strip types, so that needs a compile step: not done yet.
