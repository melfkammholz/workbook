# Draft: threads (workbook 2)

Status: draft, 2026-12-14. The basic model only: a named path through items. Adventures (`page`, `finale`) and weekly
sessions (`kind`) are not part of it yet.

A thread is a path through lessons, exercises and checklists that build on each other, across chapters: the regular
expressions of chapters 2, 11, 13 and 14, for example. The items stay where they are in their chapters; a thread only
lists them in its own order.

## Layout

```text
workbook.yml                  # threads: [regular-expressions, linear-systems]
threads/
  regular-expressions.yml
  linear-systems.yml
```

`workbook.yml` lists the threads to build, in the order the home page shows them. A file in `threads/` that it does
not list is not built, with a warning.

## Thread keys

| Key | Required | Meaning |
| --- | --- | --- |
| `title` | yes | Shown on the home page, the thread page and in the bar. Inline code in backticks is allowed. |
| `summary` | no | One line under the title. Was `description`. |
| `steps` | yes | Item ids, in the thread's order. Any chapter, any order. |

```yaml
# threads/linear-systems.yml
title: Lineare Gleichungssysteme
summary: Von Blockmatrizen zur LR-Zerlegung.
steps: [block-matrices, mat22, log-fib, tropical, lr-decomposition]
```

The build fails on a step that is no item of the course, and on a step listed twice in one thread. An item may be a
step of several threads. Unknown keys are ignored, so the old keys (`page`, `finale`, `kind`, `files`, `support`) can
stay in place without effect.

## In the app

- The home page lists the threads under the chapters, with how many of each one's items are done.
- `#/thread/<id>` shows the steps under their chapters' titles, and a button to the first step not done yet.
- An item opened from a thread (`#/item/<id>?via=<thread>`) has the thread in the bar and the rail, and the previous and
  next buttons follow the thread instead of the chapter. Opened any other way, the item is the chapter's as before.
- A step in a chapter not in this build is listed but not linked, and the pager skips it.
- Progress is the items' own: a thread saves nothing of its own.

## Changes from the old format

| Old | New |
| --- | --- |
| every file in `threads/` | only those `workbook.yml` lists under `threads` |
| `description` | `summary` |
| `[a, b]` alternatives in `steps` | one id per step |
| `files`, `support`, `language` | the chapter's `shared:` groups (see chapter-yml.md) |
| `page`, `finale`, `kind` | not yet: ignored |
| plain paths that only declared files | dropped: the shared groups cover them |
