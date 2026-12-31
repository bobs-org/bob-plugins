---
title: "Agent walk"
description: "Step through the open tasks whose agent needs you, failed, or has work to review, and read how many are waiting in the footer."
---

`]a` / `[a` step through the open tasks whose [agent](agent-chips.md) is
waiting on you. `]A` / `[A` jump to the first task of the next / previous
group. The walk only moves the cursor: it never writes a note, answers an
agent, or moves on by itself.

| Group | Agents in it | Selector color |
| --- | --- | --- |
| `? NEEDS YOU` | asked a question | accent |
| `✕ FAILED` | stopped without finishing | red |
| `✓ REVIEW` | finished; includes runs with no evidence | green |

Groups come in that order, newest change first in each. A task with several
agent links appears once, under its most urgent one. Closed tasks and agents
that were already followed up stay out.

## Keys and commands

The four Vim keys are built in, so there is nothing to add to the vault's
Vimrc; a Vimrc mapping of the same keys wins. The commands start with **Agent
walk:** and have no default hotkeys. `3]a` takes three steps and `2]A` two
groups, and every jump wraps.

After any of them, `]]` / `[[` repeat the step and `]}` / `[{` the group jump
([bracket repeat](bob-navigation-hotkeys.md#bracket-repeat)).

## Where a step starts

1. The waiting task under the cursor.
2. Your last landing today.
3. If that task is no longer waiting, its nearest neighbor still in the walk,
   even when another task has slid under the cursor.
4. Otherwise the first task, or the last one going backward.

`<C-o>` returns to where you were.

## Landing

```text
✕ FAILED 1/1 · 2 of 5
Fix the stale widget cache
bob-cli-11z · athena · 3h ago — finalizer failed
Open agent card
```

The toast names the group and both positions, the task, then the agent, its
machine, how long it has waited, and why. The last line shows the key of
[**Task card: Agent**](task-card-agent-runs.md#agent-key), `Ctrl+Shift+A` unless you changed it,
and offers the chip when a click on it opens the card. On a task with several
agents, that key opens the most urgent one.

`Agents clear` means every linked agent was read and none is waiting. While
Tasks or agent notes are still indexing, or Bob refuses the `agents:` config,
the toast says so instead.

## Footer

The `a` in `[[ s t w a n b ]]` shows how many tasks are waiting, in the color of
the most urgent group: `a5`, up to `a99+`. Hover for the exact count. With `a`
selected, the walker footer names the task's agent and its place in the walk.

## The REVIEW lane

A `[/]` task in this walk is in the REVIEW lane instead of PENDING. Bob reads
the lane from the agent note and writes nothing: the task stays `[/]`, and a
return, a redo, or an accept moves it by itself. Every `[/]` task a lane shows is
in exactly one of the two.

- The `REVIEW n/8` badge sits between TODAY and WIP, the PENDING lane's badge, on
  the daily note and on the dash. It opens `REVIEW Tasks` in `dash.md`, or
  `PENDING Tasks` when that section is missing. Its tooltip counts each kind: `39 waiting on you: 38 to review · 1 failed. 2 more in TODAY.`
- It leaves out tasks in TODAY, snoozed tasks, and waiting tasks that are not
  `[/]`, so it can be lower than the count on `a`.
- A waiting `[/]` row is blue with an eye in its checkbox, where other `[/]` rows
  are yellow. It looks the same in Live Preview, in Reading view, and in Tasks
  lists, and with agent chips off. Waiting rows in TODAY get the look too.
  Subtasks keep their own color.
- `]w` skips REVIEW tasks, so no two walks stop at the same one.
- At startup, the REVIEW and WIP badges show `–` until every agent note linked from a
  `[/]` task is indexed. After that, a note still being indexed leaves its task
  in PENDING for the moment.
- When Bob refuses the `agents:` config, the badge shows `REVIEW –`, its tooltip
  says why, and every `[/]` task counts as PENDING.
- Release, start, and pause notices count these tasks in REVIEW instead of
  PENDING, and name REVIEW only when one of them moved. Starting one puts it
  straight back in REVIEW. The Task Card's lane chip says REVIEW too.
- Open Tasks lists reload when an agent's answer changes which tasks wait. Other
  saves reload no list.

Bob's [plan page](https://bobs-org.github.io/plan/#the-review-lane) has the full
rule, which `bob plan` shares. `plan.max_review` sets the limit.

## Compatibility

The walk needs Bob Ledger Tools'
[`api.agentWalk`](https://bobs-org.github.io/develop/plugins/plugin-apis/) v1.
The count needs nav `api.walkMode` v10. An older Bob Navigation Hotkeys shows no
`a` at all.

## Related

- [Agent chips](agent-chips.md) — agent states and the Agent Card.
- [Task agents on the Task Card](task-card-agent-runs.md) — open one task's agent with `a`.
- [Bob Navigation Hotkeys](bob-navigation-hotkeys.md) — the other walks.
