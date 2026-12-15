---
title: "Beats sheet"
description: "Keyboard-first sheet for placing, parking, and jumping beats in a bound prose album."
---

The Beats sheet is a desktop modal for working the beats behind a bound prose
note. It paints bob's cached `prose_albums_v1` plan — the same rows as the
[merged Outline](prose-card.md#merged-outline), or the
[Beats cabinet](prose-card.md#beats-the-album-behind-a-post) on an older
bob — and writes
records through the Record Card's guarded session. It never writes the bound
post.

Open it with `gb` in Vim normal mode, **Open beats** in the command palette or
Command Mode, the prose-card pill, the merged Outline's **Parked** line, the
Beats cabinet's **Open sheet** action, or the Record Card's managed **order**
row. It lands on the caret's section in a bound
post, on that beat when a record is active, and on the first to-write beat from
the album note. Closing restores the caret and scroll, except **Enter**, which
jumps to the focused section first.

The sheet is desktop only. When it opens from the post, the caret's section
reads **you're here**. From a record or the album, **Enter** opens the post, or
brings up the pane that already shows it.

To make the album's sections follow the post's headings, use the
[Align sheet](align-sheet.md) (`gB`).

The header's `📇 <album title>` is a vault link to the album. Clicking it closes
the sheet and opens the album, `Ctrl`/`Cmd`-click or a middle click opens it in
a new tab, and hovering previews it.

## Keys

| Key | Does |
| --- | --- |
| `j` / `k`, arrows, Ctrl+N / Ctrl+P | Move between beats |
| `J` / `K` | Move the beat down / up among its siblings; `JJJ` is three places |
| `h` | Pick a host: the beat becomes a fold under that anchor |
| `a` | Make it an anchor |
| `m` | Move it to another section |
| `c` | Edit or clear its one-line cue |
| Tab / Shift+Tab | Next / previous section |
| `p` | Place it, or take it back to To write |
| `P` | Place an anchor and its to-write folds |
| `l` | Later; again brings it back |
| `x` | Cut; again brings it back |
| `u` | Undo the last gesture |
| `o` | Open the record |
| Enter | Go to its section in the post; a parked beat goes to its own |
| `/` | Filter; Enter goes back to the rows with the filter on, Esc clears it |
| `?` | List the keys |
| Esc, `q`, Ctrl+[ | Back out one layer, then close |

In a text box, every letter is text, `q` included.

## Arrange

The footer's **Arrange** button has the same moves for the pointer: **J Down**,
**K Up**, **Anchor**, **Host**, **Move section**, and **Edit cue**. A button that
does not apply to the focused beat is off.

- **`J` and `K`** work among siblings: the anchors of one section, or the folds
  of one anchor. Parked beats are skipped.
- **`h`** works on any beat. A fold goes under the anchor you pick, a seed
  becomes a fold and To write, and an anchor becomes a fold and brings its folds
  with it. **No host** is offered only when the section has no other anchor.
- **`a`** makes a fold or a seed an anchor. A seed becomes To write.
- **`m`** moves a beat within the album. An anchor brings its folds. A fold then
  picks its host in the new section, or goes there without one when the section
  has no anchor yet.
- **`c`** changes the record's `placement` field.

When `a` or `h` turns a seed into a beat, its cue box opens next. Enter saves
the cue. Esc, or Enter in an empty box, skips it.

The focused beat stays in view when it changes section.

## Writes

The row changes at once, then bob writes the records. You don't have to wait:
gestures queue, and each is worked out again from the plan bob returned for the
one before it. A gesture that no longer applies when its turn comes is skipped,
and the line above the footer says so. If bob refuses one, its row goes back and
bob's message shows under it.

A gesture that changes one record is written right away. One that changes more
asks first and lists the folds that come along.

**Undo** reverses the last gesture, every record of it. There is one level.

Closing the sheet does not cancel a write in flight.

The sheet writes records only, never the bound post.

## When an anchor carries folds

Parking or cutting an anchor that still has active folds opens one more sheet,
**“…” carries 3 folds**. Its first button gives every fold the same change:
**Cut these 3 too**, or **Keep these 3 for later too**.

Or answer for each fold: the same change, another anchor in its section, or
**Make it an anchor**. Nothing is chosen for you, and **Apply together** stays
off until every fold has an answer. Bob writes the anchor and all its folds in
one guarded batch, so one **Undo** brings them all back. Cancel writes nothing.

Beat rows in the [merged Outline](prose-card.md#merged-outline) or the
[Beats cabinet](prose-card.md#beats-the-album-behind-a-post), and the
[Record Card editor](record-card.md#prose-beat-fields), open the same sheet. From
the editor the first button can also read **Move these 3 to Memory too** or
**Put these 3 under “…” too**.

Needs bob reporting `prose_albums_v1`. Place-all and stranded folds need
`record_batch_v1`.

The live arrangement proof runs in a disposable vault with the current `bob`
binary:

```sh
xvfb-run -a node scripts/obsidian-beats-e2e.cjs --out /tmp/beats-e2e-shots
```

It presses real keys. It covers place, undo, and place again, chained reorders,
re-hosting, an anchor made a fold, seed triage with its cue, section moves, each
stranded-folds answer, the Record Card chips, and **Enter** from a record and the
album. It also checks that undo restores each record's bytes and that the post's
bytes never change. Review the saved light and dark screenshots after a
successful run.
