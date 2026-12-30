---
title: "Copy Card"
description: "Reference for the Cmd+Y Copy card: keys, task and bullet rows, copy formats, and copy.templates."
---

`Cmd+Y` (command `bob-navigation-hotkeys:copy-active-file-path`) opens the
Copy card: a compact, filter-less card where every row copies with one key.
`P` stays the `↵` default. The file group offers an `L` Note link row, and
the cursor's task — or the task a Task Link bullet at the cursor points to —
contributes an `I` Block ID row, a `K` Task link row and a desktop `D` Capture draft row. A list item with a
block ID adds a `B` Bullet link row, including bank rows, notebook notes, and
requirements under tasks. On a note bullet or an open or dropped requirement
without an ID, press `B` to name the row and `↵` to save and copy its link.
This action uses [Block ID Prompt](block-id-prompt.md).
`copy.templates` in `~/.config/bob/config.yml` adds copy formats such as
`the ^{block_id} task in the {path} file`. An optional `C` chip row copies
the copy chip at the cursor, or the only chip in the cursor's task, when Bob
Chips is enabled. Preview and
clipboard never disagree. Copying never writes the vault; only a name you save
in the Block ID prompt does.

## Keys

| Key | Row | Copies (cursor on `^bank-records` in `bob.md`) |
| --- | --- | --- |
| `P` · `↵` | Path | `~/bob/bob.md` (`~` only at a real home-directory boundary; a vault outside home gets the absolute path) |
| `F` | File name | `bob.md` |
| `N` | Note name | `bob` |
| `L` | Note link | `[[bob]]` |
| `I` | Block ID (task group) | `bank-records` |
| `K` | Task link (task group) | `[[bob#^bank-records]]` |
| `D` | [Capture draft](#capture-draft) (task group) | Task text with notes, requirements and drawers |
| `B` | Bullet link (BULLET group) | `[[2026-12#^bank-8b06d52a]]` |
| `C` | Chip (CHIP group; needs Bob Chips) | the payload of the copy chip at the cursor, or the only chip in the cursor's task |
| `key:` or `1`–`9` | Each `copy.templates` entry | `the ^bank-records task in the ~/bob/bob.md file` |

For example, pressing a configured `t` on a Task Link bullet uses a copy
format with the linked task's note path. To add tasks, use [Bob Chips](bob-chips.md#task-chips).

A copy format like `^{block_id}` copies the caret form for anyone who wants it.

`P F N L I K D B C` are reserved even when their row is hidden, and `q` is reserved
for closing, so a key never changes meaning. `Esc`, `q`, and `Ctrl+[` close
the card without copying; `Shift+Q` closes like `q`. Other `Shift+letter`
keys are ignored.
Row order is fixed: file builtins (Path, File name, Note name, Note link),
file-only formats, the diagnostic row, the `TASK` or `LINKED TASK` group
(Block ID, Task link, copy formats for the task, Capture draft), the `BULLET` group, then the `CHIP` group. Formats keep the order
they have in `copy.templates`. The highlight starts on Path, or on the
first copyable row when Path is unavailable. `↵` copies the highlighted
row. `↑` / `↓` and `Ctrl+P` / `Ctrl+N` move the highlight among copyable
rows and wrap. A fresh second `Cmd+Y` on the open card copies the
highlighted row (Ctrl+Y on Linux, Cmd+Y on macOS). Other modified chords
are ignored except exact `Ctrl+N` / `Ctrl+P` and `Ctrl+[`; `Alt+Escape`
does not close.
Pressing the key of a dimmed row moves the highlight there, nudges the
row, and announces the reason instead of copying. Keyboard selection and
refused keys scroll the row nearest into view, and a failed clipboard
write keeps its status visible above an overflowing list.

## Capture draft

Press `Cmd+Y` then `D` on a task or a Task Link. Paste into Capture, add any
route, type, tags or schedule, then check the preview before submitting.
The source can be closed or have no ID. This uses the editor text as it was
when the card opened, including unsaved edits.

Bob keeps notes, requirements and drawers. It removes note timestamps and
signers, IDs, task metadata and managed history. Requirements start open.
The card shows up to four clipboard lines. Hover for the whole draft.
A caption reports extra lines, skipped work and bullets moved up to fit.
The caption and the copy notice stay off the clipboard.

Press `D` while the preview loads to copy once when ready. Clicking the row,
or pressing `↵` or `Cmd+Y` with the row highlighted, works too. Moving away,
choosing another action or closing the card cancels the queued copy.
If Bob cannot preserve the task, the dimmed row explains why and the
clipboard stays unchanged. The row needs Bob Ledger Tools with the desktop
`captureDraft` API and a resolved task. An unresolved link keeps its reason on `I`.

## Which bullet

The `BULLET` group follows the selected line; one selection must keep its head
and anchor there. A `#task` line stays in TASK. Frontmatter, fences, non-list
lines, and cross-line selections have no BULLET group.

| State | When | `B` row |
| --- | --- | --- |
| `none` | The line has no copyable or nameable bullet | No group |
| `ready` | A trailing `^id` appears once in the note | Copies the canonical link, e.g. `[[2026-12#^bank-8b06d52a]]` |
| `duplicate` | More than one line ends in the same ID, ignoring case | Dimmed with `^id is on N lines in this note` |
| `no-id` | A note bullet or an open or dropped requirement has no trailing ID | Opens Block ID Prompt if available, otherwise points to `Ctrl+6` |

IDs are copyable on any list item, including checkboxes and Task Link bullets.
A Task Link bullet keeps `LINKED TASK`; `B` appears only with its own ID.
Duplicate IDs are dimmed because the link could resolve elsewhere. Quoted rows
count. Frontmatter, code fences and multiline comments do not.

`B` can name a plain note bullet, including one under another note, a drawer
or a requirement. It can also name a `[ ]` or `[-]` requirement directly
under a task or another requirement. Saving adds the ID after any
`[created_at:: …]` on that line. The task and the requirement's children
keep their own IDs.

Checklists inside drawers or notes, carried `[>]` rows, managed links and
their children, logs, Gmail wires, Bob's warnings, drawer headers and task
lines never offer naming.

Without `block-id-prompt` v1, the dimmed row points to `Ctrl+6`. With it,
the row shows a pending `[[note#^…]]` preview and says
`names a block ID first`; `B`, `↵`, or a click closes the card and opens the
Block ID prompt. Saving names the line and copies its canonical link. Esc
cancels without changing the line or clipboard. A refusal or copy failure is
reported after the card closes.

The divider title removes list and checkbox markers, the trailing block ID,
inline fields, and Tasks emoji dates. Its tooltip keeps the full cleaned title.

The palette `yank-*` commands (`yank-absolute-path-tilde`,
`yank-absolute-path`, `yank-basename`, `yank-basename-without-extension`,
plus the kept `yank-parent-directory` and `yank-relative-path`) report the
copied value, and `yank-block-id` (command
`bob-navigation-hotkeys:yank-block-id`, no hotkey) copies the bare block
ID (`id`) for the cursor's owning task or qualifying Task Link, not `^id`.

## Which task

The resolver runs once, before the card opens, against the live editor
buffer, not the metadata cache. It uses the active `MarkdownView` only in
an editing mode with one selection; reading view, multiple cursors, or no
editor mean no task. The owner covers the task line, its child notes, and
its Depends-On, BLOCKS, LINKS, and LINKED FROM lines, and skips fences,
including list-nested backtick and tilde fences and a four-space fence
under a child bullet. A cursor inside a fence is no task; it never falls
back to the surrounding parent. A checkbox without `#task` is no task. A
non-empty selection needs equal owners at both ends, or there is no task.
Any checkbox status is accepted. Pomodoro rows are not `#task` lines, so
they have no owner.

## Task Links

The owner rule runs first and stays unchanged. Only when there is no owning
task does the card consider the cursor line, and exactly one selection must
start and end on that same line. The line must be outside frontmatter and a
fence, and it must match the dedicated Task Link bullet grammar used by
the Task Card. Plain, 🍅, struck, embedded, aliased, and same-note
`[[#^id]]` links count. The Pomodoro row, prose links, LINKS rows,
Depends-On rows, and child bullets under a Task Link do not count.

For a same-note link, the card resolves against the live editor buffer and
opens synchronously. For another note, it reads the target's open editor,
then any open buffer, then the cached vault content, and opens after that read
finishes. Any checkbox status is accepted, including closed tasks. A linked
task uses the `LINKED TASK` divider and the linked note's path for `{path}`,
`{absolute_path}`, `{file_name}`, and `{note_name}` in TASK-group formats.
File rows and file-only formats continue to describe the active file. The
Task link row uses the linked note, so a same-note `[[#^id]]` bullet still
copies the full `[[bob#^id]]` form. A
missing note, unreadable note, missing or duplicate ID, or non-`#task` target
shows a dimmed unresolved group; `I` and block-ID formats announce the
specific reason.

The result has four states: `none` (no group), `no-id` (dimmed group with
`none yet · Ctrl+6 on the task line names one`), `ready` (live group), and
`unresolved` (dimmed linked group with its resolution reason).
`no-id` and `unresolved` hide the Task link row while `I` stays dimmed.

Link form is the canonical note rule: the basename (`[[bob]]`), or the vault
path without `.md` when another note shares the basename or the note lives
under `done/` (`[[notes/bob]]`, `[[done/bob]]`). The Note link needs only the
vault-relative path, so it stays ready where absolute paths are unavailable.

Tip: to keep an Absolute path row, add a copy format
`{label: Absolute path, key: a, template: "{absolute_path}"}`.

An optional `C` chip row copies the copy chip at the cursor, or the only chip
in the cursor's task, when Bob Chips is enabled. It appears only when
the resolver returns one chip; an ambiguous result is dimmed, and no result
or a missing plugin adds no group. The copy shows the card's Notice and
flashes the chip.

## What the C row shows

The card asks `api.copyChips.chipAt` to resolve the current line first:

1. A chip under the cursor wins.
2. Otherwise, the only chip on the cursor line wins.
3. A `bob-copy` fence on or under the cursor resolves as one block chip; other
   fenced lines and frontmatter never contribute chips.
4. Two or more chips on the cursor line with the cursor on none show a dimmed
   `N chips on this line · move onto one` row.
5. Only when the cursor line has no chip, the card looks for the only chip in
   the cursor's task. A ready row's `CHIP` divider says `in this task`.
6. Two or more chips in the task show a dimmed
   `N chips in this task · move onto one` row. The card never guesses.

The task scope is the task line, its child notes, and its Depends-On, BLOCKS,
LINKS, and LINKED FROM lines. A nested `#task` subtree belongs to that task,
not its parent. A `bob-copy` fence counts once as its whole payload; ordinary
code fences contribute nothing. A Task Link to another note never lends that
task's chip: the card reads only the live buffer in the current file.

## Variables

| Variable | Value |
| --- | --- |
| `{path}` | `~/…` path, or the absolute path outside home |
| `{absolute_path}` | Absolute filesystem path |
| `{file_name}` | `bob.md` |
| `{note_name}` | `bob` |
| `{block_id}` | Bare block ID (`bank-records`, so write `^{block_id}`) |

In a TASK-group format, path variables name the task's note. For a linked
task, those variables name the linked note; file rows and file-only formats
always use the active file.

## Template grammar and errors

`copy.templates` lives in `~/.config/bob/config.yml`:

```yaml
copy:
  templates:
    - label: Task ref # required
      key: t # optional: one letter or digit
      template: "the ^{block_id} task in the {path} file" # always quote templates
```

`{name}` substitutes one variable (`[a-z_]+`). `{{` and `}}` are literal
braces. Values insert in one pass and are never re-scanned. Output is plain
text; newlines stay on the clipboard and preview as `⏎`. Errors appear on
the card, never on the clipboard: unknown variables (with a
`did you mean …?` hint), unbalanced braces (`unmatched { at column N`),
empty or non-string templates (`quote the template`), blank labels
(`add a label`), non-mapping entries (`expected label and template`),
missing values (`needs a block ID`, `needs an absolute vault path`), and
collisions (`key p is Path's`, `key l is Note link's`, `key k is Task link's`, `key d is Capture draft's`, `key b is Bullet link's`, `key c is Chip's`, `key q closes the card`)
which stay copyable by `↑↓ ↵` or click.
An explicit `key:` must be one letter or digit after lowercasing, with no
trimming: blank, whitespace, padded, and null keys are invalid. Only an
omitted `key` gets the positional `1`–`9` default. Entries past the ninth
need `key:` or they stay keyless and still show `add key: to bind` without
disabling the row or changing the clipboard payload. A present `copy:` that
is not a mapping — including YAML `null`, `~`, or a blank value — diagnoses
`copy must be a mapping`. A broken `copy` block adds one diagnostic row; the
built-in rows always work.

Authored payloads live on copy chips; live context lives on the Copy card.
