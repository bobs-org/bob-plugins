---
title: "Block ID defaults"
description: "Learn how Bob suggests a missing task block ID and handles collisions."
---

When a prompt needs to assign a missing block ID, it starts with a selected,
valid suggestion derived from the task headline. The suggestion is collision
aware, so it can be accepted immediately or replaced by typing.

| Task text | Suggested ID |
| --- | --- |
| `Fix flaky sync test` | `fix-flaky-sync` |
| `Add support for new %hold directive` | `hold` |
| `Review [[project-notes#^fix-sample\|sample fix]] notes` | `sample-fix` |
| `Réparer café` | `reparer-cafe` |

A plain note bullet gets a suggestion too, such as a note in a notebook. The
bullet's `[created::DATE]` stamp and any other inline field are ignored, so
only the note's own words name it. A canonical note-stamp lead
(`*YYYY-MM-DD HH:MM* — `, signed or not) is dropped the same way; see the
[capture note-stamp grammar](https://bobs-org.github.io/capture/#task-note-stamps).

| Note bullet | Suggested ID |
| --- | --- |
| `- Try mergiraf for merge conflicts [created::2026-11-09]` | `try-mergiraf-merge` |
| ``- Use `<C-x><C-e>` to edit the command [created::2026-11-09]`` | `c-x-c-e` |
| `- *2026-12-13 15:02* — Ping Alice` | `ping-alice` |
| `- the and of` | `note` |

A bullet with no usable words falls back to `note` (a task falls back to
`task`), then walks `note-2`, `note-3`, and so on. A paragraph, a heading, or
an empty bullet still gets a blank prompt.

Press Enter to accept the suggestion. Typing replaces it; cancelling does
not write. An explicit rename prompt keeps the task's current ID as its
starting value.

The `＋ id` dependency prompt reuses a valid, unused `[id::]`
value such as `flights`. A path-qualified value such as
`Tasks__target` is not reused; the prompt generates an ID from the
task text instead.

Bob checks the whole note for a match, ignoring case. If `docs` is taken,
`Ctrl+6` and the Copy card first try `export-docs` for a row under a task
named `^export`. If that name is taken, too long or unavailable because the
task has no ID, Bob tries `docs-2`, `docs-3` and so on, even past `docs-9`.
Suggested IDs stay within 32 characters, including the suffix.

## Related

- [Block ID Prompt](block-id-prompt.md) — task linking, ID assignment, and guards.
- [Task dependencies](https://bobs-org.github.io/task-dependencies/) — the Depends-On line that the dependency prompt edits.
