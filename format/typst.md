# Draft: Typst texts (workbook 2)

Status: draft, 2026-12-11. **Decided 2026-12-11:** the port goes chunk by chunk, starting with chapter 01 (no widgets); a widget is designed when the first chapter that uses it is ported, so the sections on widgets below are notes for then, not decisions.

Originally based on the old prelude, its HTML post-processing and a count of every function in the converted
course (450 `.typ` files). Points marked **decide** need your call.

## Summary

The Typst authors write does **not change**. Every function the course uses keeps its name, its arguments and the
HTML it produces. Everything that changes is in what happens *after* Typst:

- The old server split each item's HTML whenever the item was requested. The new **build** does that split once and
  writes the result into the site.
- Things the old server filled in on request (xref titles, the `practice` list, interpreter results for the fold
  widgets) are now filled in at **build time**.
- Features that were dropped (flashcards, PDF library, notes, AI) lose their prelude functions or their hooks.

So the conversion copied the `.typ` files unchanged.

## What the course uses

Counts are calls in the converted course. "JS" means the app needs code in the browser for it.

| Function | Calls | Becomes | JS |
| --- | --- | --- | --- |
| `link` | 90 | `<a>` (Typst) | – |
| `remark` | 81 | split out (exercise) / inline (lesson) | – |
| `question` | 69 | checklist question (all in the 23 `selfeval.typ`) | yes |
| `xref` | 68 | link, title filled in at build | – |
| `align`, `grid`, `h`, `v`, `columns`, … | ~80 | layout shims, unchanged | – |
| `quiz` + `choice` | 50 / 50 | widget | yes |
| `hint` | 44 | split out, shown one by one | yes |
| `sample` | 23 | split out, shown on request | yes |
| `cite-work` | 23 | reference entry | – |
| `practice` | 15 | exercise list, titles/levels at build, status at runtime | yes |
| `steps` + `step` | 13 / 54 | widget | yes |
| `diagram`, `cetz.canvas`, packages | 10 + 11 files | SVG picture | – |
| `tabs` + `tab` | 9 | widget | yes |
| `note` (= `footnote`) | 5 | Typst footnote | – |
| `draft-note` | 5 | removed at build | – |
| `fold-tree` / `fold-signature` / `eval-path` | 4 / 4 / 4 | widget | yes |
| `muted` | 4 | `<span>` | – |
| `fold-steps`, `expr-trees`, `compare`, `recipe` + `example` | 2 each | widget | yes |
| `fold-explorer`, `bracketing`, `flow`, `open-question` | 1 each | widget | yes |
| `substitution`, `disagreement`, `unification` | new, 1 each (chapter 17) | widget | yes |
| `sld-tree(program: …, tree)` | new, 2 (chapter 17) | the viewer of the SLD exercises; the build checks the tree | yes |
| `fold-list`, `wide`, `check`, `refs`, `pdf-ref` | 0 | see below | |

The 15 widget kinds are used in 9 files (chapters 06, 07, 08, 11). Everything else is plain text with hints, remarks
and samples.

## The prelude

`prelude.typ` ships with the base, and a content repo can add its own `prelude.typ` as before. Changes from the old
one:

| Old | New |
| --- | --- |
| `remark`, `hint`, `sample`, `question`, `draft-note` as `aside[data-wb]` | unchanged |
| `xref(id, body: none)` → `a.wb-xref[data-xref]`, `href="#/item/<id>"` | unchanged; the build rewrites `href` to the item's real URL and fills in the title |
| `quiz(_src: …)`: its own source, for flashcards | `_src` dropped (no flashcards). The build no longer inserts it |
| `_cite-work`: `wb-work-actions` for the student's library | the entry only: title, meta, the author's words, and a DOI/URL link. No library |
| `pdf-ref` | dropped (no materials). Unused in the course |
| `check`, `refs` | dropped for now (decided 2026-12-11). Unused, and `refs` was already deprecated |
| `open-question`: "Card" and "Note" buttons | question, hint and optional answer only |
| `_as-picture`, `_page-width`, `_app-look` (students' own Typst) | dropped: students never write Typst now. `diagram` and the shims stay |
| widgets, layout shims, `workbook` show rule | unchanged. Spike 3 compared exactly this output |

The generated header in front of each item stays as it was: import the prelude (and the course's own), define
`cite-work` with the course's works, `#show: workbook`, `#set text(lang: …)`, and `#set raw(lang: …)` from the
exercise's `code` or the chapter's `scratch`. Diagnostics map back to the author's lines by subtracting the header,
as spike 3 confirmed.

## The marker contract

Each marker is an element the build looks for in Typst's HTML. Authors never see these names. They are the interface
between the prelude, the build and the app.

### Asides: `aside[data-wb=<kind>]`

The build takes them out of the item's HTML and stores them separately:

| Kind | Exercise | Lesson | Checklist |
| --- | --- | --- | --- |
| `remark` | moved below the task | stays inline | stays inline |
| `hint` | list, shown one by one | list (lessons have none today) | – |
| `sample` | list, the written part of the suggested solution: behind "Lösungsvorschlag zeigen" in the work pane, above the code solution if there is one | – | – |
| `question` | – | – | list of `{id, html}` |
| `draft` | removed (the dev server shows it) | removed | removed |

A checklist question's **id** is a hash of its HTML, as before: questions can be reordered, but rewording one starts
its answers over. **Decided 2026-12-11:** keep the hash, no explicit ids.
A reworded question often means a different question.

### Widgets: `div.wb-widget[data-widget=<kind>]` with `div[data-part=<name>]` inside

Unchanged. The configuration is in `data-*` attributes (`data-config` holds JSON), and every part is ordinary Typst
HTML. Without JavaScript the parts appear one after another, so the page still reads in order. The app finds each
`[data-widget]` and mounts its component on it.

### Links: `a.wb-xref[data-xref=<id>]`

The build checks the id (an unknown id is an error), fills in the target's title when the link has no text, and sets
`href`. This replaces the old app's lookup when a page was shown.

## Build output per item

The build writes one JSON file per item (or one per chapter; that belongs to the build design):

```ts
interface ItemText {
  html: string;                       // the body without the split-out asides, sanitized
  css: string;                        // Typst's <style>, if any
  remarks: string[];                  // exercises only; inline elsewhere
  hints: string[];
  samples: string[];
  questions: { id: string; html: string }[];  // checklists
  diagnostics: TypstDiagnostic[];     // warnings; errors fail the build
}
```

Solutions ship in the bundle (decided 2026-12-09), so samples do too. They are loaded with the item, not on request.

Post-processing that the build keeps from the old `html.ts`: `sanitize`, which is now a safety net only because all
Typst comes from the author; `flattenPrimes`; `themePictures` (black in a
picture becomes the text colour, white the page, so `diagram`s follow dark mode; other colours stay); and dropping the general "html export is under active development"
warning. Typst never runs in the browser.

## Code in texts

Code blocks and inline code get their language from the `#set raw(lang: …)` in the header, as before. The old app set
`raw(theme: none)` and highlighted the code in the browser.

**Decided 2026-12-11:** highlight at build time instead of in the browser: there is less JS on every page and nothing
jumps when highlighting lands. **Decided 2026-12-13:** with the editor's own CodeMirror modes and token classes
(`app/src/highlight.ts`), not Shiki, so that code looks the same in a text and in the editor. Languages: `haskell`
(`hs`), `prolog` (`pl`), `sld`, `java`, `python` (`py`); `text` is left plain, and any other language too, with a
warning.

## Widgets that need an interpreter

Five widgets asked the old server's `/api/evaluate` for results (`useEvaluate`): `fold-explorer`, `fold-steps`,
`fold-tree`, `fold-list` and `bracketing`. That is 8 calls, all in three lessons of chapter 06. In the new app, the
browser's GHC would answer, but it costs about 5.5 s to start, 49 MB on first load and 0.5 GB of memory for a page
that is otherwise text.

Every expression these widgets ask for is fixed by their configuration (`setup` and `exprs`); the student only picks
among them. So:

**Deferred to the port of chapter 06** (decided 2026-12-11). Proposal: compute them **at build time** with the same GHC WASM image in Node (the runtime already runs
under Node), and store the results in the widget's `data-results`. The
lesson then never boots GHC. The cost is that the build needs the Haskell image, which it needs anyway to check the
exercises' solutions. The fallback, evaluating in the browser on first use, works too, but it makes the most visual
lessons the slowest ones.

`eval-path`, `fold-signature`, `expr-trees`, `compare`, `flow`, `recipe`, `steps`, `tabs` and `quiz` compute nothing
and only need their component.

## What students' state each widget keeps

Lessons start fresh on every visit, as before; only the lesson's done state is saved. The exceptions are stored per
item id:

| Thing | Saved |
| --- | --- |
| hints, suggested solution | nothing: they start closed on every visit (decided 2026-12-13) |
| checklist question | rating 1–5 and a note, per question id |
| quiz, steps, tabs, fold widgets | nothing |

## Checks the build makes

These replace the parts of the old `lint` that the new app still needs:

- Typst errors fail the build, and warnings are listed (e.g. "… was ignored during HTML export", a missing
  `#diagram`).
- An unknown id in `xref` or `practice` fails the build.
- An unknown key in `cite-work` fails it. A work cited nowhere is a warning.
- Widget configuration is read and checked: a `recipe` with one result per step, `compare` marks that have names,
  and fold widgets whose expressions evaluate.
- `draft-note` is counted in `--verbose`, so leftover notes stay visible.

## Authoring

As before: Tinymist in an editor marks prelude names as unknown. **Later (decided 2026-12-11), with the build design:** the base
can write a `prelude.typ` stub into the content repo (git-ignored) so that Tinymist knows `#hint` and the rest.

## Open, for the build design

- One JSON per item or per chapter, and how pages are loaded (all of a chapter at once suits offline use).
- How the dev server shows `draft-note` and diagnostics in the page.
