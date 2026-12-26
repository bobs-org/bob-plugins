---
title: "Task agents on the Task Card"
description: "See how a task's agent is doing from the Task Card, open its Agent Card, and run it again."
---

On a task with a 🤖 link, press `a` on the [Task Card](task-card.md#agent) to see how its
agent is doing. The Agent row must be on (`agent_card.delegate: true`).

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

## Several agents

A task with more than one 🤖 link lists them all, the most urgent first. Pick one with its
digit or the arrows, and `Enter` opens that one.

## Closed tasks

A closed task still shows its agents, but you can't edit the recipe or run it again.
Reopen the task first.

## Without Bob Ledger Tools

The states come from [Bob Ledger Tools](bob-ledger-tools.md). Without a current version,
the stage lists the links by name, `Enter` opens the agent's note, and Run again is off.
