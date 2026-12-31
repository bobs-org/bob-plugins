---
title: "Task agents on the Task Card"
description: "See how a task's agent is doing from the Task Card, what a launch does to today's note, how to take back a request, and how to run it again."
---

On a task with a 🤖 link, press `a` on the [Task Card](task-card.md#agent) to see how its
agent is doing. The Agent row must be on (`agent_card.delegate: true`).
[`Ctrl+Shift+A`](#agent-key) does it in one press.

The row itself already says the most: `● Running · Epic 3/6 · @apollo`. With several
agents it shows the most urgent one, and `+1` counts the others.

```text
Agent                                                       Back
Fix login redirect

   ● Running  abc-12                              @apollo  2h 5m
   Epic  ▰▰▰▰▱▱  4 of 6                            Plan · large

 ❯ ⏎  Open agent card      Progress, history and notes
   e  Edit recipe          For the next run
   n  Run again            After this run ends
```

The bar counts an epic's finished phases or a swarm's finished agents. The stage follows
the agent while it is open.

## Straight to the agent {#agent-key}

`Ctrl+Shift+A` works from any line of a task: the headline, a note, a requirement, or
a line of its recipe. It opens the view you need next:

| The task's most urgent agent | `Ctrl+Shift+A` opens |
| --- | --- |
| Needs you, failed, declined, or is ready to review or accepted | Its [Agent Card](agent-chips.md#agent-card) |
| Is queued, held, running or stopping, was dropped, or has your request for changes | The Agent stage |
| There is none, or its note can't be read | The Agent stage |

With `agent_card.delegate` off there is no stage, so any run that can be read opens its
card. The key itself never writes to a note or launches anything.

Some lines stand for something else than the task around them:

- **A run in the [Agent Log](agent-log.md)**, or anything under it, opens the card of
  that run.
- **A Task Link** stands for the task it leads to. Outside a task, so do the notes under
  it, as in today's note.
- **A subtask** and its notes stand for the subtask.
- **An agent link outside any task** opens that agent's card.

For the stage, the cursor moves to the task's headline or the Task Link. `Esc` puts it
back where it was.

## Keys

| Key | What it does |
| --- | --- |
| `Enter` | Open the [Agent Card](agent-chips.md#agent-card), where you answer, accept or request changes. The row is named for what the agent needs, such as **Answer** or **Review** |
| `e` | Edit the saved recipe for the next run |
| `n` | [Run again](#run-again) |
| `x` | **Take back** a new run that no agent has picked up |
| `Esc`, `q`, `Ctrl+[`, **Back** | Return to the Task Card |

Closing the Agent Card brings you back here. If you closed the task there, the Task Card
closes too.

## Run again {#run-again}

`n` opens the [recipe](task-card.md#agent) for a new run, and `Enter` launches it. To send
feedback with the next run, use **Request changes** in the Agent Card instead.

Run again works once every agent on the task has ended. Until then, or when an agent's
note can't be read, it is dimmed and says why.

The old 🤖 links stay until a new agent picks up the task. Its link then replaces them
all. In between, the stage says `◌ Armed again · @apollo`, or shows why dispatch refused
the task. Pressing `e` then takes the request back first, so nothing starts while you
type.

### With the Agent Log on {#run-again-log}

With `agents.run_log: true`, launching first files each linked run in the task's
[Agent Log](agent-log.md), as [**Log run**](agent-log.md#log-run) does, and then writes
the recipe and the tag. The recipe stays on the task. `Esc` in the recipe changes nothing.
See [Run another agent on the same task](https://bobs-org.github.io/guides/run-another-agent-on-the-same-task/)
for the full workflow.

- If a run can't be filed, nothing is launched, and the stage says why. Your choices stay.
- `Logged, but not launched` means that the note on screen was behind the file. Press
  `Enter` again.
- An accepted run is not filed. Its link is replaced by the next one, as above.
- A run that waits for your answer has to be stopped first: press `d` in its Agent Card,
  then `a` on the task opens the recipe.

## Waiting for an agent {#waiting}

When `#agent` is on the task and no agent has picked it up, the stage shows the
[recipe](task-card.md#agent) with a line on top, such as `◌ Waiting for @apollo`.
**Update** stays dimmed until you change a choice.

- **Take back** (`x`) removes `#agent` and keeps the recipe. A link in
  [today's note](#today) stays too.
- **Take back and edit** (`e`) does the same and puts the caret in the recipe, so
  dispatch can't pick it up while you type.

An agent that already picked up the task keeps running, even if its 🤖 link hasn't
appeared yet. When the link arrives, the stage switches to the agent. When dispatch
refused the task, its reason and fix replace the waiting line.

### When a logged run still has to stop {#waits-for-a-stop}

The next run starts only when nothing of the logged one is left. Until its machine has
confirmed that, the line on top reads `◌ Waiting for sase-lk.4 to stop on apollo`, and the
tooltip of `#agent` says `Waits for sase-lk.4 to stop on apollo`. If that machine is
offline, the request waits until it is back.

An entry that you deleted from the log can't be named here. Bob still waits for its run.

### When another task comes first {#waits-for-a-task}

A task can [wait for the work of another task](agent-waits.md). The stage says so before
you launch, under the destination:

- `Starts after “Fix the parser” lands · running 12m`
- `“Fix the parser” has landed · starts right away`
- `⚠ “Fix the parser” was canceled · “Write the docs” would not start`, in amber

Once `#agent` is on the task, the line on top reads `⧗ after “Fix the parser” · @apollo`
instead of `◌ Waiting for @apollo`, with the same sentence under it. It turns amber when
that task needs you or can never land. The stage follows the other task while it is open.

## In today's note {#today}

Handing a task to an agent puts it in today's plan. When you add `#agent` from the Task
Card, with [Agent](task-card.md#agent) or [Tags](task-card.md#tags), three more things
happen:

- **A link.** Bob adds the task to today's note, under the first open Pomodoro of its
  type that hasn't started, or under a new one. The
  [rules](https://bobs-org.github.io/agents/#today) are the same for every launch.
- **The Next lane.** A Ready task becomes Next and is
  [confirmed for today](https://bobs-org.github.io/freshness/#today-links). A task that
  was already Next or In Progress keeps its lane.
- **A block ID.** A task without one gets one made from its words, such as
  `^fix-login-redirect`, so the link can find it.

**Writes** shows all three before you press `Enter`, and the notice names the Pomodoro:
`Armed for @athena · Plan · 🍅 FIX`.

| Shown | Meaning |
| --- | --- |
| `🍅 FIX · today` | The link goes under **FIX** |
| `🍅 already under FIX` | Today's note has the link, so nothing is added |
| `⏰ later today · 15:30` | The task is snoozed until then, and stays snoozed |
| `🍅 links in when the agent starts` | The task is Blocked, scheduled for a later day, or has an open prerequisite. It keeps its lane, and the link comes when an agent picks it up |
| `🍅 links in once today's note is ready` | Today's note doesn't exist yet, or has no `## Pomodoros` |
| No 🍅 | The task was in today's note before and you took it out. It stays out |

If the notice says `🍅 links in when the agent starts` after a normal launch, Bob could
not add the link right away. This is always so on mobile. The request still stands, and
the link comes when an agent picks up the task.

An inbox task can't take `#agent`: the tag is dimmed, and `Enter` only repeats
`Give it a home first · Ctrl+Shift+M`. Move the task, then launch it from its new note.

**Take back** (`x`) leaves the link where it is and says so: `still linked under FIX`.
Updating a waiting request changes only its recipe.

## Several agents

A task with more than one 🤖 link lists them all, the most urgent first. Pick one with its
digit or the arrows, and `Enter` opens that one.

## On a Task Link {#task-link}

On a Task Link, the Agent stage works on the linked task. It shows the name of that task's
note under the title. The line with the link never changes.

- If the note is open in a tab, the change lands there, and one undo in that tab takes it
  back.
- Either way, the task is also [linked in today's note](#today).
- If the note isn't open, Bob writes its file. Undo can't take that back, but **Take back**
  (`x`) removes `#agent` again.
- `e` opens the note, with the caret in the recipe.

If the note changes while the stage is open, nothing is written, and the stage shows the
task as it is now. If the task moved to another note or its note is gone, the stage says
so. Open the card again.

## Closed tasks

A closed task still shows its agents, but you can't edit the recipe or run it again.
Reopen the task first.

## Without Bob Ledger Tools

The states come from [Bob Ledger Tools](bob-ledger-tools.md). Without a current version,
the stage lists the links by name, `Enter` opens the agent's note, and Run again is off.
