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
machine, how long it has waited, and why. The last line shows the key bound to
**Open agent card**, and offers the chip when a click on it opens the card. The
cursor lands where that command opens the agent the toast names, even on a line
with several.

`Agents clear` means every linked agent was read and none is waiting. While
Tasks or agent notes are still indexing, or Bob refuses the `agents:` config,
the toast says so instead.

## Footer

The `a` in `[[ s t w a n b ]]` shows how many tasks are waiting, in the color of
the most urgent group: `a5`, up to `a99+`. Hover for the exact count. With `a`
selected, the walker footer names the task's agent and its place in the walk.

## Compatibility

The walk needs Bob Ledger Tools'
[`api.agentWalk`](https://bobs-org.github.io/develop/plugins/plugin-apis/) v1.
The count needs nav `api.walkMode` v10. An older Bob Navigation Hotkeys shows no
`a` at all.

## Related

- [Agent chips](agent-chips.md) — agent states and the Agent Card.
- [Bob Navigation Hotkeys](bob-navigation-hotkeys.md) — the other walks.
