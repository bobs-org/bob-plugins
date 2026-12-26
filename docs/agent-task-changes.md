---
title: "Changing a task while its agent works"
description: "How an edit of a task reaches its working agent early, what the agent chip and the Agent Card show about it, and what to do when it does not arrive."
---

The machine that runs an agent sends your later changes to the task to the agent's
bead, and the agent is reminded once to read them. Obsidian has two parts in this. It
[syncs the vault](#early-sync) soon after your edit, and it shows how far a change got.
For the second it reads the sparse
[`task_changes_*` keys](https://bobs-org.github.io/agents/#task-changes) of the agent
note and writes nothing.

## Sync right after an edit {#early-sync}

Five seconds after your last edit of an agent's task, the desktop app runs
[`bob vault-sync`](https://bobs-org.github.io/vault-git-sync/), so the edit does not wait
for the computer's regular sync. An agent's task is one of these:

- An open task with `#agent` on its own line. Adding or removing the tag, ticking the
  task off and canceling it count too.
- A task that links an agent which SASE started and which has not finished: Queued, Held,
  Running or Needs you.

Everything under the task belongs to it: requirements, notes, subtasks and the `sase`
block. An edit of any other task starts nothing, and neither does one in the `done/`
archive or in a copy under `_conflicts/`.

- The five seconds start again with each save of an edit, and Obsidian saves every two
  seconds while you type. An edit that is not saved yet puts the sync off.
- There is never more than one such sync at a time, and at most one every 10 seconds.
- When another sync is at work, or `bob` fails, nothing is shown and nothing is tried
  again. The regular sync, every minute on the Mac, sends the edit.
- It does not matter who writes the note: you, a command or `bob`. So a change that a sync
  brings in can cause one more sync, which finds nothing to do.

**Sync agent tasks after edits** in the settings of Bob Ledger Tools turns this
off. It is on by default, and each computer has its own setting. Phones and tablets cannot
run `bob`, so they do nothing here and do not show the setting.

## On the chip {#chip}

The [agent chip](agent-chips.md) changes only when there is something to say:

| Chip | Meaning |
| --- | --- |
| `● Running · 12m` | The agent has read everything, or nothing changed |
| `● Running · 12m ✎`, muted pencil | The change is on the bead, and the agent has not read it yet |
| `● Running · 12m ✎ not sent`, amber pencil | The change could not go to the bead; the card says why |
| `✓ Review · 1 change missed`, amber | The change came too late for this run; a new run reads the task again |

- The pencil follows every unfinished state: `◌ Queued ✎`, `? Needs you ✎ not sent`.
- `not sent` counts toward the chip's six words, so a long time or reason gets shorter
  beside it: `● Running on apollo · 2h ✎ not sent`. The pencil itself does not count.
- A Failed or Declined chip keeps its reason. Its tooltip and card name the missed change.
- The tooltip and the `aria-label` always say the state in words, and forced colors draw
  the pencil in the chip's own ink.
- A state or a reason code that this release does not know leaves the chip plain, and a
  note without the keys looks as it always did.

Your own changes never put a task in the [agent walk](agent-walk.md).

## On the Agent Card {#card}

The [Agent Card](agent-chips.md#agent-card) has a **Task changes** row when you changed
the task during the run:

```text
Task changes   2 sent · last 10:19 · read 10:21
```

Times are your local time, with the date when it is another day. Instead of `read 10:21`
the row can end in `not read yet`, `newest change not sent`, or `1 missed`.

A change that could not go to the bead adds one sentence with the reason and what helps:

| Reason in the note | What to do |
| --- | --- |
| `attachment_not_found` | Add the picture or file to the vault, or remove the embed |
| `attachment_too_large` | Use a smaller picture or file |
| `attachment_unsupported` | Convert the file, or remove the embed |
| `destination_changed` | Move the task back to its project, or drop the agent and ask again |
| `needs_update` | Update the agent's machine |
| `other` | Look in the dispatch log on the agent's machine |
| `private_link` | Remove the link that the bead must not show |
| `private_note` | Move the task out of the private note |
| `store_unavailable` | Nothing; the machine tries again |
| `store_unknown` | Fix the bead store's settings on the agent's machine |
| `task_unavailable` | Restore the task or its block ID |

After a missed change, **Request changes** starts a new run that reads the task again.

A changed `sase` block adds `Agent settings changed · applies to the next run`, because
a running agent keeps the model and workflow it started with.
