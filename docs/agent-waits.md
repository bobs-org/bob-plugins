---
title: "Agents that wait for another task"
description: "The ⧗ chip on a task whose agent waits for another task's work, and the ↳ count on the task it waits for."
---

A task tagged `#agent` can wait for the work of another task: link it with a label from
`relations.agent_wait_labels`, such as **starts after**. Its agent then starts once that
work has landed. [Agent wait labels](https://bobs-org.github.io/task-relations/#24-agent-wait-labels)
has the rule. Both tasks show the wait, in Live Preview and Reading view.

## On the waiting task {#waiting}

The waiting task gets an outlined chip with an hourglass after its `#agent` capsule:

| Chip | Meaning |
| --- | --- |
| `⧗ after “Fix the parser”` | An agent is on it, or is about to be |
| `⧗ after “Fix the parser” · not started` | Nobody works on it yet |
| `⧗ after “Fix the parser” · needs you`, in amber | Its agent asks something, or stopped short of the goal |
| `⧗ after “Fix the parser” · can't start`, in amber | The link can never be satisfied: the task was canceled, is gone, or waits for this one too |
| `⧗ after “Fix the parser” +1` | One more task is unfinished. The chip names the most urgent one |

The tooltip gives the full title, the reason (such as `Its agent failed`, or
`Its last run was logged` when that task has only finished runs in its
[Agent Log](agent-log.md)), and a line saying what will start this agent:

| Situation | Tooltip line |
| --- | --- |
| Waiting, asking a question, or its own request refused | `Starts when its agent is done, or when you check it off` |
| Not started, dropped, or logged | `Starts when you check it off, or when an agent finishes it` |
| Failed, partial, declined, or unknown | `Check it off to start this agent anyway` |
| Several unfinished tasks (none refused) | `Starts once each is done or checked off` |
| Refused (canceled, missing, ambiguous, not a task, or loop) | None — the link has to be fixed first |

The
[capsule's tooltip](https://bobs-org.github.io/task-tag-marks/#agent-dispatch) says it in
one sentence: `Will run on apollo after “Fix the parser” lands`.

### No machine yet {#auto}

A block that says `sase @auto` has no machine yet: Bob picks one when the agent can
start. Until then the task shows a muted, dashed `@auto` instead of a machine in its
color, and the sentence says what Bob waits for:

| The task | Sentence |
| --- | --- |
| Waits | `Bob will pick a machine after “Fix the parser” lands` |
| Is Blocked | `Bob will pick a machine once unblocked` |
| Is Blocked and waits | `Bob will pick a machine once unblocked and “Fix the parser” lands` |
| Is held by nothing | `Bob is picking a machine` |

[Links to the task](agent-chips.md#task-link-agent-requests), its
[recipe card](bob-sase.md) and the [Task Card](task-card.md) show the same `@auto`. It is
not a mistake to fix: a name that no machine has keeps its warning color.

## On the task it waits for {#next}

That task gets a quiet count after its [agent chip](agent-chips.md), or after its title when
it has none:

| Count | Meaning |
| --- | --- |
| `↳ 1 agent next` | One agent starts when this lands |
| `↳ 1 agent waits`, in amber | The same, but this task needs you first |

## On the link between them {#rows}

Each task's row for the link shows the other task's robot and machine, so you can open
either Agent Card from either task:

```text
Write the docs     links to      starts after → ◐ Fix the parser [robot•] @athena
Fix the parser     linked from   starts before  ◻ Write the docs @apollo
```

It is the [same mark as on any link to a task](agent-chips.md#task-link-agent-marks),
right after the task's chip, or after the link while the row shows as text. A LINKED FROM
row stores the same label and only displays its inverse, so one setting covers both. Links
under other labels, mentions, and dependencies get no robot.

## Asking for changes {#redo}

An agent that has started doesn't see what the other one does later. So when you choose
**Request changes** in the [Agent Card](agent-chips.md#agent-card), the card says first who
won't: `1 agent already started from this work · it won't see the redo`. It counts the
tasks, open or closed, whose agent started after this work first ended. A run that is
still queued, or that you dropped, doesn't count.

## What you can do

- **Click** the chip to open the task it names. Click the count to open the waiting task,
  or, when there are several, the LINKED FROM row that lists them. `Enter` and `Space`
  work too, and `Cmd` (`Ctrl`) opens a new tab.
- **To start the agent now,** remove the link. **To accept unfinished work,** check the
  other task off. **To cancel the agent,** remove its tag.

## Before you commit {#before}

- The [link picker](task-relations.md) marks such a label `⧗ holds agents` and says what the
  new link does, such as `⧗ Starts after “Fix the parser” lands · running 12m`.
- The Task Card's [Agent stage](task-card-agent-runs.md#waits-for-a-task) says it before you
  launch.
- Completing the other task adds `· starts 1 agent` to its [notice](task-status-cycler.md)
  when nothing else holds the waiting agent (an open TODO doesn't), including through a
  [complete label](task-relations.md) that moves dependent tasks. Bob launches it; the
  notice only says so.
- [Canceling it](agent-stops.md#waiting) warns `1 agent waits for this task and won't start`.
- A task that an agent has is no longer offered to you: it is tagged, or it links a run
  that is not over.

## When the marks show

- **A waiting task never needs you.** Only the task it waits for counts in the
  [agent walk](agent-walk.md), REVIEW and Agents Dash.
- **Toggle agent chips** hides all of these marks. They are display-only: copying a line
  never copies them.
- **They stay current.** Editing either task, the link or an agent note repaints both ends
  at once, and an edit of the setting shows within a minute.
- **Nothing extra is drawn** while no label is listed, or without a readable
  `~/.config/bob/config.yml`, as on mobile.

Shape and words carry the meaning; amber only tints. Both marks keep 4.5:1 contrast on
plain and lane-tinted rows, never make a line taller and never animate.
`scripts/preview-agent-waits.cjs` draws and measures them, and
`npm run test:e2e:agent-waits` drives them in a real Obsidian.

## Limits

- Asking for changes after the waiting agent has started doesn't reach that agent. The
  Agent Card [tells you](#redo) when that is so.
- Between machines, the vault sync sets the pace.
- In a project that lands work by pull request, "landed" can mean that the pull request
  is open. Use `Depends On` to wait for the merge.
- An agent that you bound by hand often ends as `unknown`. The other one then waits until
  you check the task off.

## Related

- [Agent chips](agent-chips.md)
- [Agent walk](agent-walk.md)
- [`agentWaits` v2](https://bobs-org.github.io/develop/plugins/plugin-apis/#agentwaits-v2) for other plugins
