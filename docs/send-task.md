---
title: "Send task to…"
description: "Ctrl+Shift+M moves a task, files it as a note, merges it, or makes it a requirement with its block ID."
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

Moves come first, so typing a name and pressing Enter still moves the task. Inside
a note you can also pick [a task or one of its drawers](#tasks).

## Picking a section {#sections}

Type `#` after a note's name, or press Tab on its row, to look inside it. In an
empty box, `#` looks inside this note. A full name beats the highlighted row:
`dev#` opens dev even when `dev_loop` is highlighted.

The rows are the note's sections, as `bob` lists them after `>` in a capture. A
name that is not there yet gets a **new section** row. Close spellings come first,
so `futre work` offers **Future Work** before a new heading.

## Picking a task or a drawer {#tasks}

Type `+` after a note's name to list its open tasks, and `+` in an empty box for this
note. Enter merges your task into the highlighted one. It becomes a requirement there,
with its notes, and the original is canceled with a link to that task.
[Task merge](https://bobs-org.github.io/task-merge/) describes the result.

A bead or an agent's name after `+` finds [that agent's task](https://bobs-org.github.io/agents/#find-task),
as in `sase+sase-281`. The row shows the ID it matched. A name that is exactly a task's
block ID still picks that task first.

To move a single task under the highlighted task with its block ID, press
`Alt+Enter` (`Option+Return` on Mac). The preview shows
**⌥↵ make it a requirement · keeps ^id** or Bob's reason for refusing.
For example, a Pomodoro link on any day keeps it a task. You can still use
Enter to merge when Bob allows it.

[`bob task demote --into`](https://bobs-org.github.io/task-demote/) moves the
task and its children, leaving no canceled copy. It fills the row a split
left under that owner, or adds a last requirement. Links follow the move.
Check the strip for renamed IDs and fields the requirement will lose, such
as priority, schedule and type. If you press `Alt+Enter` before those changes
appear, the picker asks you to review them and press `Alt+Enter` again.
The cursor follows the requirement and **Undo** restores all changed notes.

This shortcut needs desktop Obsidian and a `bob` that supports demotion.
It is off for counted sends, sections, drawers and notebooks.

Type `#` after a task, or press Tab on its row, to list its drawers. So
`garden+beds#shops` is the **SHOPS** drawer of `^beds`. Your task becomes a plain note
in the drawer. A name that is not there yet gets a **new drawer** row. When it is close
to one of the task's drawers, put it in quotes to create it.

In a notebook, `+` lists its notes instead, and Enter files the task beneath one.
Records and prose notes hold no tasks.

### Tasks without a block ID {#block-ids}

Merging and making a requirement both need two block IDs. When one is missing,
Enter or `Alt+Enter` first suggests an ID. Change it or accept it with Enter,
and then bob checks the action you chose. With several IDs to add,
each gets its own step, and nothing is written before the last.

The picker takes the new IDs away again when bob refuses, or when you press Esc or pick
another row. Undo takes them away too. They stay when bob ran out of time, because it
may have linked them. Drawers are only listed for a task that has an ID.

### Today {#today}

When your task is linked in Today, its link leaves with it. Bob then offers to link the
other task there, and the picker asks before it files. Press Tab to mark the offer and
Enter to take it, which also makes that task Next. Esc files without the link.

## A project's own task {#project}

The `^prj` task of a project can be filed or merged, but not moved, so its picker has
no **Stays a task** rows. This cancels the project, and Enter asks first. Bob refuses
while the project has open work. The note's `status` follows a moment later, when
Obsidian runs `bob projects sync`.

## Before you press Enter {#preview}

When the highlighted row files the task, a strip under the rows shows what bob would
write there: the place, the bullets, and what else changes, such as a link that
leaves Today. If bob would refuse, it shows the reason. A task that needs a
[block ID](#block-ids) can only be checked once it has one.

The strip comes a moment after you stop typing, and you can press Enter without
waiting for it. While bob looks at the next row, the last result stays, dimmed.

Looking never writes a file. So when an open note has text that Obsidian has not
saved yet, the strip waits for that save.

## Filing {#filing}

Filing runs [`bob task merge`](https://bobs-org.github.io/task-merge/). The place
gets a bullet with the task's text and its notes. The task itself is canceled, with
a link to the bullet's section. A reading task is linked instead, and stays open,
unless you merge it into another task.

Enter files what the strip shows. If there is no result yet, or a note changed since,
Enter saves your open notes and bob checks first. The picker stays open meanwhile.
When bob refuses, nothing has changed. With a count, bob files every task or none.

Enter asks once more, and says why, when:

- you file two or more tasks;
- filing [stops an agent](agent-stops.md);
- it cancels a project;
- a task that waits on yours would wait on the other task instead;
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
| `Alt+Enter` | Make one task a requirement of the highlighted task |
| `#`, or Tab | List the sections of a note, or the drawers of a task |
| `+` | List the tasks of a note |
| Backspace in an empty box | Back one step |
| Esc, `Ctrl+[`, or `q` outside the box | Back one step, then close |

Pressing Esc while bob checks stops the filing. Once **Filing…** shows, it can no
longer be stopped.
