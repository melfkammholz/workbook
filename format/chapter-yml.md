# Draft: `chapter.yml` (workbook 2)

Status: draft, 2026-12-09. The shape of items, `renamed-from` and groups across chapters were decided on 2026-12-09.

## Course layout

```text
workbook.yml                  # course: title, language, landing, parts (unchanged from the old format)
landing.typ
references.bib
chapters/
  05-testing/
    chapter.yml
    intro.typ
    sumtree-eigenschaften.typ # one .typ per item, named after its id
    selfeval.typ
    code/
      SumTree.hs              # starter and solution, split by #ifdef TEMPLATE
      SumTreeCheck.hs         # tests
```

The chapter folder name is the chapter's id, as listed in `workbook.yml` under `parts[].chapters`.

## Chapter keys

| Key | Required | Meaning |
| --- | --- | --- |
| `title` | yes | Shown in the navigation and on the chapter page. |
| `summary` | no | One line under the title. |
| `intro` | no | A `.typ` file shown at the top of the chapter page. |
| `scratch` | no | `haskell` or `prolog`: the language of the scratch editor and of unlabelled code in the texts. Was `defaults.scratch`. |
| `shared` | no | Shared file groups, see below. |
| `items` | yes | The chapter's contents, in order. |

## Items

Every item is a map whose **first key names its kind** and holds its id or heading.

| Kind | Example | Text file |
| --- | --- | --- |
| Section heading | `- section: Mehr zu QuickCheck` | none |
| Lesson | `- lesson: testen-warum` | `testen-warum.typ` |
| Exercise | `- exercise: sumtree-eigenschaften` | `sumtree-eigenschaften.typ` |
| Self-evaluation | `- checklist: selbstevaluation-testen` | `selbstevaluation-testen.typ` |

Exercises are written `exercise: <id>` where the old format wrote `id: <id>`, so all four kinds look the same. The
conversion does it mechanically.

Keys on lessons, exercises and checklists:

| Key | On | Meaning |
| --- | --- | --- |
| `title` | lesson, exercise | Required. Inline code in backticks is allowed. |
| `text` | all three | Use a different `.typ` file than `<id>.typ` (the old checklists all use `selfeval.typ`). |
| `level` | exercise | 1 to 3, difficulty. Default 1. |
| `extra` | lesson, exercise | `true`: optional material, shown as such. |
| `code` | exercise | The exercise's code, see below. Without it, the exercise takes a written answer. |
| `renamed-from` | all three | A list of former ids, so saved work moves to the new id when an id changes. |

Old pages (`page:`) become lessons: a lesson without widgets.

**Ids** are lowercase with hyphens and unique across the whole course, not just the chapter. Saved student work is
stored under them, so changing an id loses that work, unless `renamed-from` lists the old one.

**Unknown keys are ignored**, so the old metadata stays in place without effect: `after`, `start-here`, `long`,
`kind`, `tags`, `similar`. A path through lessons and exercises will be built from these later. The build may list
them with `--verbose`, but never fails because of them.

## `code`

| Key | Meaning |
| --- | --- |
| `file` | The student's file, relative to the chapter folder. Its extension gives the language: `.hs`, `.pl`, `.sld`, `.eq`. |
| `check` | The test file. Without it, the exercise has no "run tests" button. |
| `language` | `haskell` or `prolog`, needed only for a scratch editor without a `file`. |
| `shared` | The name of a shared file group, instead of `file`. |
| `support` | Read-only files the student's code imports. Paths may point into other chapters (`../02-types/code/RegExp.hs`). |
| `options` | Extra compiler flags, e.g. `["-XOverloadedStrings"]`. |
| `program` | For `.sld` only, and required there: the Prolog program the SLD tree is about. The student sees it read-only next to the tree. An SLD tree has no `check` (the program is the test), no `support`, and is in no shared group. The build checks the reference tree (the `#ifndef TEMPLATE` part) with sldcheck: an error in it fails the build. The notation is sldcheck 0.6's: the empty goal is `?- .`, not `?- true.` |
| `theory` | For `.eq` only, and required there: the `.eqt` file with the definitions, the laws that may be used and the laws to prove (`eqcheck/README.md`). The student sees it read-only next to the proof. A proof has no `check`, no `support`, and is in no shared group. The build checks the reference proof (the `TEMPLATE` solution) with eqcheck: an error in it or a law it does not show fails the build. |

**Console IO in Haskell tests:** a check file that imports `Workbook.Console` can run the student's `IO` code with
scripted input and recorded output: `withConsole input action` returns the action's result (`Nothing` if the input ran
out first) and what it printed; `transcript` returns the output with the input shown as typed. `withConsoleUpTo n`
stops a program that never ends after `n` lines of output. For such test runs only, a test-only `Prelude`, `System.IO`
and `Control.Concurrent` replace the console functions (`getLine`, `putStrLn`, `hGetLine stdin`, …) and `threadDelay`,
which does not wait inside `withConsole`; outside it they use the real console. The student writes plain `IO` code and
sees none of it: the files are not shown, the REPL and other checks do not load them. API and details:
`assets/haskell/Workbook/Console.hs`.

**How code is written:** `sourceFile "M.hs"` (in `Workbook.Check`) reads the student's file, and `definitionTokens
"f" source` gives the tokens of `f`'s definition without comments and literals, for a check such as "written without
`do`" (`notElem "do" (definitionTokens …)`). A rough check on the text, not a parse: it sees only `f`'s own equations.

The five shapes found in the course:

```yaml
- exercise: gesetze-pruefen       # scratch editor, no file, no tests
  title: Gelten diese Gesetze?
  code:
    language: haskell

- exercise: sumtree-eigenschaften # own file with tests
  title: "Eigenschaften für `sumTree`"
  level: 2
  code:
    file: code/SumTree.hs
    check: code/SumTreeCheck.hs

- exercise: tropical              # shared file group with tests
  title: Kürzeste Wege mit tropischen Zahlen
  extra: true
  code:
    shared: linear-systems
    check: code/TropicalCheck.hs

- exercise: sld-tree-member       # SLD tree, checked by sldcheck
  title: "SLD-Baum für `member`"
  level: 2
  code:
    file: code/member.sld
    program: code/member.pl

- exercise: zip-list-laws         # equational proof, checked by eqcheck
  title: "`ZipList`-Gesetze"
  code:
    file: code/zip-list.eq
    theory: code/zip-list.eqt
```

### Starter and solution

One source file holds both. The build turns it into the starter and the solution:

```haskell
sumTree :: Tree Int -> Int
#ifdef TEMPLATE
sumTree _ = 0
#else
sumTree (Leaf x)  = x
sumTree (l :+: r) = sumTree l + sumTree r
#endif
```

Only `#ifdef TEMPLATE`, `#ifndef TEMPLATE`, `#else` and `#endif` are understood, in `.hs` and `.pl` alike. The browser
never sees the directives. An exercise has a "Lösungsvorschlag zeigen" button if its file has at least one `TEMPLATE`
block or its text has a `#sample`; the button shows both together (decided 2026-12-13).

## Shared file groups

Exercises that build on each other work in the same files, and a student's work carries over. A chapter declares the
group, and exercises join it with `code.shared`:

```yaml
# chapters/04-pattern-matching/chapter.yml
shared:
  linear-systems:
    files: [code/LinearAlgebra.hs, code/Tropical.hs]   # editable, shown as tabs
    support: []                                        # optional, read-only
```

- **Saving:** student work is stored once per group, not per exercise. Status, hints and answers stay per exercise.
- **Start over** resets the group's files for every exercise in it, after a warning.
- **Solutions:** each part names the exercise whose "show solution" reveals it. Later exercises of the group, in
  course order, reveal it too, because they build on it. So the solution shown is the files as a student who solved
  the exercises in order has them. A part that names no exercise is never shown:

  ```haskell
  #ifdef TEMPLATE block-matrices
  mmul = undefined
  #else
  mmul a b = …
  #endif
  ```

- **Tests** run against the group's current files, plus the exercise's own `check`.

**Groups used across chapters.** Two of the old groups span two chapters: `linear-systems` (04 and 08) and
`peano` (15 and 20). The group is declared in the chapter where it starts, and other chapters refer to it by
`<chapter>/<group>`:

```yaml
# chapters/08-type-classes/chapter.yml
- exercise: tropical
  code:
    shared: 04-pattern-matching/linear-systems
    check: code/TropicalCheck.hs
```

## Changes from the old format

| Old | New |
| --- | --- |
| `- id: x` | `- exercise: x` |
| `- page: x` | `- lesson: x` |
| `defaults: {scratch: …}` | `scratch: …` |
| `code.shared: <thread>`, files in `threads/<thread>.yml` | `code.shared: <group>`, files in the chapter's `shared:` |
| threads | back, as paths through items: see threads.md |
| adventures, `finale`, flashcards | dropped |
| `python-array` | dropped for now |
| `after`, `start-here`, `long`, `kind`, `tags`, `similar` | kept in the YAML, ignored |

## Example: chapter 05 converted

```yaml
title: Automatisches Testen
summary: Eigenschaften von Funktionen mit QuickCheck prüfen.
intro: intro.typ
scratch: haskell
items:
  - section: Eigenschaften mit QuickCheck testen

  - lesson: testen-warum
    title: Warum testen?
  - lesson: quickcheck-eigenschaften
    title: Eigenschaften mit QuickCheck prüfen
  - exercise: gesetze-pruefen
    title: Gelten diese Gesetze?
    code:
      language: haskell
  - lesson: quickcheck-typen
    title: "Fallstricke der `quickCheck`-Funktion"
  - lesson: quickcheck-generatoren
    title: Woher kommen die Testdaten?
  - exercise: sumtree-eigenschaften
    title: "Eigenschaften für `sumTree`"
    start-here: true
    level: 2
    code:
      file: code/SumTree.hs
      check: code/SumTreeCheck.hs
  - exercise: mirrortree-eigenschaften
    title: "Eigenschaften für `mirrorTree`"
    level: 2
    after: [sumtree-eigenschaften]
    code:
      file: code/MirrorTree.hs
      check: code/MirrorTreeCheck.hs
  # … tolist-eigenschaften, build-balanciert as before

  - section: Mehr zu QuickCheck

  - exercise: quickcheck-search-tree
    title: Eigenschaften von Suchbäumen
    start-here: true
    level: 2
    code:
      language: haskell
  - exercise: quickcheck-preconditions
    title: Vorbedingungen in QuickCheck
    start-here: true
  - exercise: quickcheck-implication
    title: "Nachteile von `(==>)`"
    level: 2
    after: [quickcheck-preconditions]
  - exercise: testing-limits
    title: Was Tests zeigen können

  - checklist: selbstevaluation-testen
    text: selfeval.typ
```

## Open

- `workbook.yml` and `tags.yml`: unchanged for now; `tags.yml` becomes unused metadata.
- The Typst side (`#hint`, `#sample`, `#quiz`, …): see `typst.md`.
