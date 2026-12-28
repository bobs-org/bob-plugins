---
title: "I, A, Ctrl+A and Ctrl+E"
description: "Vim I and A, and Ctrl+A and Ctrl+E on a Mac, stop at your own words on tasks, requirements and notes."
---

On a `#task` headline, a requirement or a note bullet, these keys stop at the
words you wrote. The brackets `⟦ ⟧` mark the two edges.

```text
- [/] #task ⟦Add more intuitive … note bullets!⟧ [💡](…) [[agents/…|🤖 …]] [created::2026-12-26] ^more-intuitive-i
	- [ ] ⟦Keep the date folded⟧ [created_at:: 2026-12-27T21:10] ^a-req
	- *2026-12-26 10:00* — ⟦a note you wrote⟧ [created::2026-12-26]
```

| Key | Vim mode | Goes to |
| --- | --- | --- |
| `I` | Normal | Insert mode at the start of your text |
| `A` | Normal | Insert mode at the end of your text |
| `Ctrl+A` (Mac) | Insert | Start of your text, or column 0 if already there |
| `Ctrl+E` (Mac) | Insert | End of your text, or the end of the line if already there |
| `gI` | Normal | Column 0, as in stock Vim |

On the requirement above, `A` puts the cursor after `folded`. The date stays
folded in Live Preview. Backspace removes the final `d` and leaves the date intact.

## Press twice for the real edge

A second press of `Ctrl+A` or `Ctrl+E` always reaches the real edge of the
line, and further presses stay there. After `A`, one `Ctrl+E` is enough.

`.` finds the text edge of the line it runs on, so `A` + ` (urgent)` + `Esc`
and then `j.` adds the same words to the next row. Counts, macros, and undo
work as in stock Vim. The keys only move the cursor. They never edit the note.

## Whose text is it?

What the keys skip depends on the row:

| On the line | `#task` headline | Requirement or note bullet |
| --- | --- | --- |
| Indent, `>` marks, list marker, checkbox | skipped | skipped |
| Tags at either edge | all skipped | only `#hide` skipped |
| `**0900-0930**` leading an Event Task | skipped | text |
| [Note stamp](https://bobs-org.github.io/capture/#task-note-stamps) lead | skipped | skipped |
| `[key:: value]` or `(key:: value)` at either edge | skipped | skipped |
| Trailing link labeled only with an icon, such as `[💡](…)` | skipped | skipped |
| Trailing agent link, `[[agents/…\|🤖 …]]` | skipped | text |
| Trailing `^block-id` | skipped | skipped |

Links with words in them, bold text, inline code, and properties in the middle
of a sentence are text. On a task with no words yet, both edges are right after
`#task `, where `O` leaves the cursor.

A checkbox without `#task` is a requirement when its parent is a task or
another requirement. On a carried requirement, the link is the text.
Top-level checkboxes without `#task` and checklists under notes, in drawers
or in quotes keep their stock keys.

Prose, frontmatter, fenced code, drawer headers, answers, warnings, managed
link lines, Gmail wires and logs with their entries also keep their stock
keys. Notes under a requirement, a drawer or an answer count as notes.

## Platforms and modes

`Ctrl+A` and `Ctrl+E` are Mac and iPad keys, because only there do they already
move to the edges of a line. Linux and Windows keep Select All and the Reading
view toggle. On every platform Normal mode keeps Vim's own `Ctrl+A` (add one)
and `Ctrl+E` (scroll), Visual mode and the Shift variants are unchanged, and
nothing changes with Vim mode off.

## Related

- [Task Status Cycler](task-status-cycler.md) owns these keys, and
  [`o` and `O`](task-status-cycler.md#o-and-o-continuation).
