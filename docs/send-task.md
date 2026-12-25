---
title: "Send task to…"
description: "Ctrl+Shift+M moves a task to another note, or files it as a note in a section, notebook, record, or prose note."
---

`Ctrl+Shift+M` sends the task under the cursor to another place. A count takes
more: `3 Ctrl+Shift+M` sends that task and the next three.

## What each row does {#rows}

| Group | Notes | Enter |
| --- | --- | --- |
| **Stays a task** | Areas and open projects | Moves the task there, as [Task move](https://bobs-org.github.io/task-move/) describes |
| **Becomes a note** | Areas and projects, this note included | Asks for a section |
| **Becomes a note** | Notebooks and records | Files the task there |
| **Becomes a note** | Prose notes | Asks for a section |

Moves come first, so typing a name and pressing Enter still moves the task.

## Picking a section {#sections}

Type `#` after a note's name, or press Tab on its row, to look inside it. In an
empty box, `#` looks inside this note. A full name beats the highlighted row:
`dev#` opens dev even when `dev_loop` is highlighted.

The rows are the note's sections, as `bob` lists them after `>` in a capture. A
name that is not there yet gets a **new section** row. Close spellings come first,
so `futre work` offers **Future Work** before a new heading.

## Before you press Enter {#preview}

When the highlighted row files the task, a strip under the rows shows what bob would
write there: the heading, the bullets, and what else changes, such as a link that
leaves Today. If bob would refuse, it shows the reason.

The strip comes a moment after you stop typing, and you can press Enter without
waiting for it. While bob looks at the next row, the last result stays, dimmed.

Looking never writes a file. So when an open note has text that Obsidian has not
saved yet, the strip waits for that save.

## Filing {#filing}

Filing runs [`bob task merge`](https://bobs-org.github.io/task-merge/). The place
gets a bullet with the task's text and its notes. The task itself is canceled, with
a link to the bullet's section. A reading task is linked instead, and stays open.

Enter files what the strip shows. If there is no result yet, or a note changed since,
Enter saves your open notes and bob checks first. The picker stays open meanwhile.
When bob refuses, nothing has changed. With a count, bob files every task or none.

Enter asks once more, and says why, when:

- you file two or more tasks;
- filing [stops an agent](agent-stops.md);
- bob has a warning, such as a waiting task that would lose its prerequisite.

Afterwards the cursor is on the new bullet, and `Ctrl+O` goes back to the task. The
notice has **Undo**, which restores every note bob changed. It does not start a
stopped agent again. A [review walk](bob-navigation-hotkeys.md) stays where it was:
`]s` goes on with the next task, and later returns to a reading that was only linked.

Filing needs the desktop app and a `bob` that can file tasks as notes. Without them
those rows are dimmed and the group says what is missing. Moves still work.

## Keys

| Key | Does |
| --- | --- |
| Enter | What the highlighted row says |
| `#`, or Tab | Look inside a note |
| Backspace in an empty box | Back to all notes |
| Esc, `Ctrl+[`, or `q` outside the box | Back one step, then close |

Pressing Esc while bob checks stops the filing. Once **Filing…** shows, it can no
longer be stopped.
