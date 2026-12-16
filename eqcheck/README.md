# eqcheck

Checks equational proofs about Haskell programs, such as the functor laws of `ZipList`. The
app runs it in `.eq` exercises (`runtime/eq/eqcheck.wasm`, rebuilt by `npm run build:eqcheck` in the base).

```sh
cabal run -v0 eqcheck -- examples/zip-list.eqt examples/zip-list.eq
cabal test
```

`--json` prints `{ diagnostics: [{ line, column, message }], goals: [{ name, status, case? }] }` with status `proven`, `open`,
`errors` or `missing-case`, or `{ theoryError: { line, column, message } }`.

Exit status: 0 everything is proven, 1 not yet, 2 bad theory or usage.

## Proof (`.eq`), written by the student

```haskell
fmap id (ZipList xs)  -- Definition fmap
= ZipList (map id xs) -- Identity law for lists
= ZipList (id xs)     -- Definition id
= ZipList xs          -- Definition id
= id (ZipList xs)
```

- A line without `=` in front starts a new chain. Any number of chains, in any order; lines with only a comment are headings.
- The comment names the step to the **next** line and is required: `Definition fmap`, `Def. fmap`, `fmap`, or the name of a
  law, in any case. It may stand alone on the line below its term.
- Each step uses one rule at one place, from left to right or back. The equations of a definition are tried from top to
  bottom as in Haskell: a later one may be used only where constructors rule out the earlier ones.
- The checker finds the law a chain proves from its first and last line. Variable names are free.
- A law between functions is shown for an argument. Chains for different constructors together must cover all cases.
- Not supported: lambdas, `if`, `case`, `let`, induction.

## Theory (`.eqt`), written by the author

See `examples/`. Data types, signatures, `infixl`/`infixr`/`infix` (the Prelude's operators are known), and blocks:
`define` (definitions, instances included), `law "Name"` (may be used), `prove "Name"` (to be shown, with a type: `fmap id =
id :: ZipList a -> ZipList a`). Types are inferred, so `fmap` on lists and on `ZipList` are told apart. Names without a
signature are variables. Class contexts are read and ignored. The theory's laws are trusted.
