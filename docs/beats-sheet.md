---
title: "Beats sheet"
description: "Keyboard-first sheet for placing, parking, and jumping beats in a bound prose album."
---

The Beats sheet is a desktop modal for working the beats behind a bound prose
note. It paints bob's cached `prose_albums_v1` plan — the same rows as the
[Beats cabinet](prose-card.md#beats-the-album-behind-a-post) — and writes
records through the Record Card's guarded session. It never writes the bound
post.

Open it with `gb` in Vim normal mode, **Open beats** in the command palette or
Command Mode, the prose-card pill, the cabinet's **Open sheet** action, or the
Record Card's managed **order** row. It lands on the caret's section in a bound
post, on that beat when a record is active, and on the first to-write beat from
the album note. Closing restores the caret and scroll, except **Enter**, which
jumps to the focused section first.

The sheet is desktop only. Rearrange, re-host, move, and cue keys (`J` `K` `h`
`a` `m` `c`) come in a later phase.

## Keys

| Key | Does |
| --- | --- |
| `j` / `k`, arrows, Ctrl+N / Ctrl+P | Move between beats |
| Tab / Shift+Tab | Next / previous section |
| `p` | Place it, or take it back to To write |
| `P` | Place an anchor and its to-write folds, after showing the count |
| `l` | Later; again brings it back |
| `x` | Cut; again brings it back |
| `u` | Undo the last gesture |
| `o` | Open the record |
| Enter | Close and jump to this section |
| `/` | Filter |
| `?` | List the keys |
| Esc, `q`, Ctrl+[ | Close |

Every key has a visible button on the focused row or in the footer. Parked
beats (seed, later, cut) are their own sections.

## Writes

The row changes in the next frame, then one envelope runs. Gestures queue and
run one at a time, each taking fingerprints from the previous response. A
refusal puts the row back and shows bob's sentence. **Undo** reverses the last
gesture, including a `P` batch that restores every record it placed.

Closing the sheet does not cancel an in-flight write. Parking, demoting, or
cutting an anchor that still has active folds opens the stranded-folds sheet
instead of guessing.

Needs bob reporting `prose_albums_v1`. Place-all and stranded folds need
`record_batch_v1`.
