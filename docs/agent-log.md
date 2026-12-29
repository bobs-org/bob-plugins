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

## Log run {#log-run}

On the [Agent Card](agent-chips.md#agent-card), `d` files a run that is over in its task's
Agent Log: the 🤖 link and the recipe leave the task, and nothing is lost. It needs
`agents.run_log: true` beside `agent_card.actions: true` in `~/.config/bob/config.yml`.
Without it `d` is **Drop**. [Running the task again](task-card-agent-runs.md#run-again-log)
files its runs too.

| The run | `d` | Asks first |
| --- | --- | --- |
| Returned or declined | **Log run** | No |
| Failed | **Log run**. It also stops anything still running, and the card says so | No |
| Waiting for your answer after it started, or unknown | **Stop and log** | Yes |
| Already dropped, still on the task line | **Log run**, if it ever started | No |
| Queued, held or waiting for launch approval | **Drop** | No |
| Claimed, running or accepted, or on a closed task | Not offered | – |

The question names the run and its machine: `Stop sase-lk.4 on apollo and log it?` `Enter`
stops and logs, and `Esc` goes back to the card. A second `d` never confirms.

First every open editor of the note is saved. If that fails, nothing happens and a notice
says so. Afterwards the notice tells where the recipe is: `The recipe moved to the Agent
Log`, or `Your new recipe is unchanged` when you had edited it. The log is folded unless it
was open, and the cursor stays on the task. When the task already carries `#agent` again,
its recipe stays for that next run.

The card of a logged run shows its real result and `Logged` with the time, plus
`◌ stopping on apollo` until that machine has settled it. It offers only **Open note** and
**Close**.

When bob was interrupted, or took too long, press `d` again: a run is never filed twice.

## Related

- [Agent chips](agent-chips.md) — the live state of an agent on its task.
- [Agent runs on the Task Card](task-card-agent-runs.md) — run a task again.
- [Run another agent on the same task](https://bobs-org.github.io/guides/run-another-agent-on-the-same-task/) — guide to Log run, Run again, and waiting tags.
- [Canceling a task with an agent](agent-stops.md) — which agents stop, and when.
