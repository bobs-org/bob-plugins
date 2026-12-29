---
title: "Agent Log"
description: "How Bob Ledger Tools shows the finished agent runs of a task."
---

A task's finished runs live in its
[`🤖 **AGENT LOG**`](https://bobs-org.github.io/task-anatomy/#agent-log), the last of its
logs. Ledger Tools draws it like the other logs, in Live Preview and Reading view:

| Part | Look |
| --- | --- |
| Header | The small log header with the line-drawn robot. Folded, it adds the number of runs. A line you typed there is no run and is not counted |
| Entry | A muted row with the log tick. Only the result is tinted: `✓ Done` green, `◐ Partial` orange, `✕ Failed` red. `⊘ Declined` and `⊘ Stopped` stay muted |
| `Check`, `Evidence`, `Run`, `Missed` | Smaller rows, one step below their entry |
| Links | Plain links in the ink of their row |
| Logged `sase` block | A quiet `< >` mark. It is history, so it has no machine pill, no completion and nothing to launch, and it never joins the task's recipe |

An agent link in the log has no live [chip](agent-chips.md), because the entry already says how the run
ended. The one exception is `◌ stopping`, or `◌ Stopping on apollo`: it stays until the
machine that ran the agent has settled the run (`log_settled_at` in the agent note).

The log folds like any other list. In Reading view the log of a closed task is not struck
through. The marks come with **Toggle task anatomy marks** and the chip with **Toggle
agent chips**. With the plugins off, and on a phone without them, the log is plain
Markdown.

A plugin that starts a new Schedule, Work or Rotten Log puts it above the Agent Log.

## Related

- [Agent chips](agent-chips.md) — the live state of an agent on its task.
- [Canceling a task with an agent](agent-stops.md) — which agents stop, and when.
