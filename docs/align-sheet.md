---
title: "Align sheet"
description: "Keyboard-first sheet that lines an album's sections up with its post's headings through bob prose align."
---

The Align sheet makes a bound album's section choices follow the headings of the
post it feeds. It runs
[`bob prose align`](https://bobs-org.github.io/records/#aligning-sections-with-headings),
shows each edit bob proposes, and writes the ones you keep to the **album** in
one guarded, undoable write. The post is never written: bob changes no byte of
it.

Open it with `gB` in Vim normal mode, **Align outline** in the command palette
or Command Mode, the `⇄ Align N` chip in the
[merged Outline](prose-card.md#merged-outline) header, or **⇄ Align** on the album
card's [prose strip](albums.md#prose-binding). It works from the post, from its
album, or from any of its records, the same as `gb`.

Opening saves the post and the album if they have unsaved changes, then asks bob
for a preview. When the two already agree, a notice says **Outline and album
agree ✓**, and no sheet opens. Otherwise each row starts at bob's default, so
`gB` and then Enter applies the defaults.

The sheet is desktop only, because it runs bob. It needs bob reporting
`prose_align_v1`. An older bob gets a notice, and nothing runs.

## Rows

Each row is one item from bob's plan: a sign, what kind of item it is, a line
that says what the chosen action does, and the action itself. `+` adds,
`~` changes, `−` removes, and `·` leaves things as they are.

| Row | When | Default | Also |
| --- | --- | --- | --- |
| not in album | A heading no section has | `add` a section under its enclosing heading's section | `skip`, or match it to an album-only section |
| deep heading | Deeper than any heading the album covers | `skip` | `add`, or match it |
| key taken | Its label makes a key another section has | `skip` | match it |
| renamed | The one unmatched heading and the one unmatched section in the same place | `relabel`: the section takes the heading's words; its key, records, and track pages stay | `map`, `split` |
| no heading yet | A section no heading matches | `leave`; the row names the line a heading would go before | `preamble`, `remove` (only with no records and no subsections) |
| exception | A `prose.sections` entry that repeats the label or names no heading | `clean` | `leave` |
| order | The sections' order or nesting differs from the headings' | `skip` | `reorder` |

Choosing a section another row already matches frees that row. Rows that add a
section show its description: the section's `> [!summary]` text, or none. Things
no action can fix, such as two headings that read the same, are listed below the
rows with what to do instead.

The **order** row comes last, under **Structure**. With `reorder`, Enter first
shows one confirm line that names the track pages that move on the next
`bob albums sync`. Enter again applies, and Esc goes back.

## Keys

| Key | Does |
| --- | --- |
| `j` / `k`, arrows, Ctrl+N / Ctrl+P | Move between rows |
| Space / Tab | The row's next action; Shift+Tab goes back |
| `m` | Match: point a heading at an album-only section, or pick the heading for one |
| `x` | Skip the row, or leave the section as it is |
| `d` | Describe the section the row adds; empty means none |
| Enter | Apply the chosen actions to the album |
| `u` | Undo the last Align write |
| `?` | List the keys |
| Esc, `q`, Ctrl+[ | Back out one layer, then close |

In a text box, every letter is text, `q` included.

## Writes

Every change asks bob for a fresh preview, and the header counts what Enter
would write. Enter sends bob the preview's token, so the write is exactly what
you saw. If the post or the album changed since that preview, bob writes
nothing. The sheet says so, shows the fresh plan, and the next Enter applies
that. If bob refuses a combination, for example two rows claiming one section,
the message shows above the footer and Enter waits until you change a row.

Nothing is written to the post. New sections reach the album's track pages
through the usual `bob albums sync`.

After a write, **u** undoes it: the sheet sends bob's inverse ops through
`bob albums update`, the same path the [Schema Card](albums.md) uses, and the album's
bytes come back exactly. The Schema Card's own Undo can take the same write
back. If the album changed again since, Undo refuses rather than overwrite that
change.

The live proof in `scripts/obsidian-beats-e2e.cjs` checks that the post's bytes
never change, that Enter adds a section for a post-only heading, and that Undo
restores the album's bytes exactly.
