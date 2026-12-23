---
title: "Bob Conflicts"
description: "See what vault sync set aside, and put it back or leave it out with one key."
---

When two machines change the same thing, or a task vanishes, vault sync keeps one version
and sets the other one aside. Bob Conflicts shows a red chip until you have decided. `]c`
opens the change, and `Enter` puts it back.

`bob conflicts` decides what counts as a
[conflict](https://bobs-org.github.io/conflicts/), what can be done about it, and what gets
written. The plugin draws its report and sends back your answer.

<!-- BEGIN GENERATED: facts -->
## Plugin facts

| Fact | Value |
| --- | --- |
| Name | Bob Conflicts |
| ID | `bob-conflicts` |
| Version | 0.1.0 |
| Minimum Obsidian version | 1.8.7 |
| Desktop only | Yes |
| Description | Show what vault sync set aside, and put it back or leave it out with one key. |
<!-- END GENERATED: facts -->

<!-- BEGIN GENERATED: commands -->
## Registered commands

| Command | Command ID | Default hotkey |
| --- | --- | --- |
| Open conflicts | `open-first` | — |
| Open the last conflict | `open-last` | — |
| Show recently removed tasks | `recently-removed` | — |
| Undo the last answer | `undo-last-answer` | — |
<!-- END GENERATED: commands -->

## The chip

The chip sits in the footer, and only when something needs you.

| Chip | Meaning |
| --- | --- |
| `⚠ 2 conflicts` | Two changes are waiting for an answer |
| `⚠ Sync stopped` | Nothing syncs until you fix the merge. It also counts the open conflicts |
| `⚠ Conflicts not checked` | Bob cannot tell. The tooltip says why |

A dashed edge means that the last check failed, so the number may be old. The tooltip has
the time of the last good one. A click opens the card.

Bob is asked again when Obsidian gets the focus, when a sync or an edit touches something
in the list, and once a minute.

## In the note

A note that something was set aside in has a red banner across the top, in Live Preview,
Source mode, and Reading view. It counts what is missing and says when it happened. A click
opens the first of these conflicts in the [card](#the-conflict-card).

In Live Preview and Source mode, **ghost rows** also show the lost lines right where they
belonged, faded, with a dashed red edge. A click opens that conflict.

- A ghost is only drawn. The file, the cursor, folds, and copies never contain it.
- It shows up to three lines. The card has the rest.
- For an edit it shows the other version, above the block it is about. A change to a
  property sits right below the properties.
- It moves along while you type. When its line is gone, or Bob saw another version of the
  note, it hides until the next check says where it belongs. The banner stays.

Embeds, hover previews, and table cells have neither, because they show only a piece of a
note.

## Keys

| Key | Where | Does |
| --- | --- | --- |
| `]c` | Vim normal mode | Opens the first conflict |
| `[c` | Vim normal mode | Opens the last one |

There is nothing to add to a Vimrc. If you have mapped one of them yourself, yours stays.
Without Vim, use the chip or the commands above.

## The Conflict Card

The card shows one conflict: the note and heading, when it happened and on which machine,
the lines, and what you can do. Lines with `+` were set aside. Lines with `−` are in the
note now. The note behind the card follows along.

| Key | Does |
| --- | --- |
| `Enter` | Takes the highlighted choice |
| `Tab` | Highlights the next choice |
| `x` | Leaves the note as it is, and closes the conflict |
| `a` | Restores every missing task that can go back unseen |
| `j` / `k` | Next or previous conflict |
| `e` | Compares the two versions |
| `u` | Undoes the last answer |
| `r` | Shows [recently removed](#recently-removed) tasks |
| `Esc`, `q`, `Ctrl+[` | Goes back, or closes the card |

`Enter` starts on the safe choice: a lost task goes back, and an edited note stays as it is.
A choice that replaces or deletes something is never highlighted for you. Press `Tab` to
see exactly which lines it would change, then `Enter` to do it.

After an answer the card moves to the next conflict. After the last one it closes, puts the
cursor on what came back, and shows a receipt with **Undo**.

What you have typed in an open note is saved before anything is sent. If the note or the
list changed since you looked, Bob writes nothing. The card then shows the new list and
says so, and you decide again.

### Undo

`u` takes back the last answer given on this machine, also after a restart: `]c` `u`. It
works while the lines the answer wrote are unchanged. **Bob Conflicts: Undo the last
answer** does the same without the card.

### Compare

`e` puts the note and the saved copy side by side. When there is no copy, it shows the
versions Bob recorded, with a command that prints the original. Everything there is plain
text: no link opens and no query runs. To mix the two versions, edit the note by hand. The
conflict closes by itself when the change is in the vault again.

### Recently removed

A task you took out yourself is not a conflict and never turns the chip red. For 14 days
you can still get it back: press `r` in the card, or run **Bob Conflicts: Show recently
removed tasks**.

### When sync has stopped

The card says why and links the runbook. You can read the conflicts, but nothing can be
answered until sync runs again. **Check again** asks Bob right away.

## Links

`obsidian://bob-conflicts` opens the card. `obsidian://bob-conflicts?id=c-4f1a90b2c7d3`
opens it on one conflict, which is where Bob's
[notifications](https://bobs-org.github.io/conflicts/#notifications) lead. If that conflict
is closed, the card says so and shows what is left. A link never answers anything.

## Set it up

The plugin needs a Bob that has `bob conflicts`. With an older one it stays quiet and
writes one line to the developer console. [Deploy it](https://bobs-org.github.io/develop/plugins/deployment/), then turn on
**Bob Conflicts** once under **Settings → Community plugins** on each machine.

Bob is found on its own: first where Bob Ledger Tools finds it, then in the usual install
places, then on `PATH`. To use another one, set **Settings → Bob Conflicts → Bob
executable**.

If the plugin is off or broken, `bob conflicts` in a terminal has the same list and the
same answers.
