---
title: "Canceling a task with an agent"
description: "See which agents stop before you cancel a task, and the ◌ stopping chip while they do."
---

Canceling a task (`[-]`) also stops the agent that works on it. SASE stops it only
after a vault sync has confirmed the cancel, so it can take a few minutes. Marking a
task done (`[x]`) stops nothing: its agent may finish.

## Before you cancel {#previews}

These previews name the agents that would stop:

| Preview | Wording |
| --- | --- |
| [Cancel step](task-card.md) | `Also stops 🤖 sase-249 · running 12m` |
| Cancel step for several tasks | `Also stops 2 agents · 🤖 sase-249 · 🤖 sase-250` |
| Cancel project | `🤖 Stops 2 agents`, with their names and states |
| [Send task to…](send-task.md#filing), when the task becomes a note | `Enter again to file: stops 🤖 sase-249 · running 12m` |
| [Merge and cancel labels](task-relations.md) | `stops 🤖 sase-249 · running 12m` after the other effects |

At most three agents are named; the rest read `+2 more`.

### Agents that wait for the task {#waiting}

Other agents may [wait for this task to land](agent-waits.md). Canceling it starts none of
them, so the Cancel step, the project preview and cancel labels also warn, in amber:
`1 agent waits for this task and won't start`. To let them go on, link the canceled task to
its replacement, or remove their link to it.

The warning is left out when the cancel names a replacement, because they then wait for
that one: a cancel label with `dependents: move`, a merge label, or a task that already
links its replacement. Waiting tasks that are canceled together don't count.

## While they stop {#stopping}

A run that was filed in the [Agent Log](agent-log.md) shows the same chip
there until it is settled.

The canceled line shows `◌ stopping` where its [agent chip](agent-chips.md) was, or
`◌ Stopping on apollo` with `agents.machines` set. The chip appears as soon as the line
reads `[-]` and goes away when the agent note reads Dropped. Opening the task again
brings the normal chip back. The [Agent Card](agent-chips.md#agent-card) shows the same
pill. Once the agent has stopped, the card reads `⊘ Dropped · task canceled`, or
`⊘ Dropped · 1 commit landed` when work landed first.

## Which agents count

The chip and the previews read the task line and the agent note, and nothing else:

| Agent note | Stops |
| --- | --- |
| A dispatch run in `claimed`, `queued`, `held`, `running`, or `needs_you` | yes |
| A finished run, or one that a `next` run replaced | no |
| A manual bind | no |
| Missing, not indexed yet, damaged, or in an unknown state | not shown |
