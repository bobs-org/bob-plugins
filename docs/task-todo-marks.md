---
title: "Task TODO marks"
description: "How Bob Ledger Tools highlights the unfinished TODOs of a task and counts them on its task line, on links to it, and in Tasks query results."
---

A task often holds something you still have to settle: a name to pick, a
sentence to write. Write it as `TODO: pick a host` and Bob Ledger Tools marks
the spot and counts it on the task line.

[Task TODOs](https://bobs-org.github.io/task-todos/) defines what counts as a
TODO and which text of a task is searched. This page covers how the plugin
draws it.

## What you see

| Where | Mark |
| --- | --- |
| The header, such as `TODO:` or `TODO(bryan):` | Bold navy on gold |
| The text after it, up to the next header or the end of the line | Warm italic |
| The end of the task's title, before its agent chip, tags, and dates | A pill with the count: `TODO 2` |
| The same pill on an open task tagged `#agent` | `⚠ TODO 2`, with a ring in the warning color |
| A TODO in a closed task | The same marks, faded, with no pill |
| After a [link to the task](#links) | A smaller pill with the same count |

The marks style the text and never replace it. The cursor, Vim motions, search,
and copy work on the line as you typed it. A mark adds no space and doesn't
change the line height. Selected text keeps the selection's own colors.

The pill always says `TODO`, so it doesn't depend on color. It stays visible
when the task is folded. A task with no TODO shows no pill.

## Go to the first TODO

Click the pill, or focus it and press `Enter` or `Space`. The task unfolds and
the cursor lands on its first marker. In Reading view, the page scrolls to the
marker instead.

Hover over the pill to read the first three TODOs. A longer list ends with
`+N more`.

## On links and query rows {#links}

A link to a task with TODOs shows the count, so you see it from any note:

```text
Waiting on [[dev#^fix]] TODO 2 before the release.
```

| Where | Pill |
| --- | --- |
| A link in your text that can carry a [status ring](https://bobs-org.github.io/task-link-marks/) | After the link |
| A task's row under a Pomodoro in a daily note | After the link. The row still has no ring |
| Depends On, BLOCKS, MOVED, LINKS, and LINKED FROM rows | Inside each chip, before its `×` |
| A row in the results of a Tasks query | At the end of the title, as on the task line, `⚠` included |

A link's pill comes after the agent robot and before the off-clock chip. It has
no `⚠`, because the warning belongs on the task itself. An embedded task gets no
link pill: its own task line is there with its marks.

The count follows what you type in an open editor, before you save. For any
other note it comes from the saved file. A link shows no pill when:

- its task is closed or has no TODO
- it leads nowhere, or its block ID appears twice in the note
- Bob hasn't read the note yet

A query row without a block ID gets a pill only when exactly one task in the
note has that row's text.

Hover over a link's pill to read the first TODOs. Screen readers announce only
the count. In Live Preview, a click puts the cursor next to the link, and
`Mod`+click follows it. The pill on a query row opens the note at the first TODO.

## Before you arm a task

Adding `#agent` from the [Task Card](task-card.md#todo-card) to a task that has
TODOs opens a card that lists them and asks first. So do [making a task of text
that is already tagged](task-card.md#tagged-text) and [reopening a tagged
task](task-card.md#reopening). This works with the marks turned off too.

## In a SASE recipe

A TODO in the task's `sase` recipe counts too. [Bob SASE](bob-sase.md) paints
it on the recipe card and in the fence while you edit. It needs Bob Ledger
Tools for this: without that plugin, the recipe shows no TODO marks.

## Where the marks appear

Live Preview and Reading view show the marks, including on rows that the Tasks
plugin draws itself. Source mode shows plain Markdown. A row in the results of a
Tasks query shows the pill only, because the task's notes and requirements
aren't part of the row. Dataview task lists show pills on links only.

## Turn them off

**Toggle task TODO marks** hides or shows the markers and pills everywhere,
including on links and in recipes. The toggles for link rings and agent chips
don't affect it. It is on by default, and Obsidian remembers your choice.
The command has no default hotkey. It changes only what is drawn: TODOs are
still counted for other features.

## Colors

A theme or CSS snippet can set these properties on `body`:

| Property | Default | Colors |
| --- | --- | --- |
| `--bob-todo-ink` | `#00005f` | Text of the header and the pill |
| `--bob-todo-bg` | `#ffd700` | Background of the header and the pill |
| `--bob-todo-body` | `#8a5200` light, `#e8b765` dark | The text after a header |

With forced colors, such as Windows High Contrast, headers and pills get an
outline.

## Related

- [Task TODOs](https://bobs-org.github.io/task-todos/) — the rules and the
  shared test vectors.
- [`taskTodos` v1](https://bobs-org.github.io/develop/plugins/plugin-apis/#tasktodos-v1)
  — the API for other plugins.
- [Bob Ledger Tools](bob-ledger-tools.md) — the other marks.
