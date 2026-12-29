---
title: "Machine capacity"
description: "The free agent room of each machine in the Obsidian status bar."
---

The far right of the desktop status bar shows how many more default agents each
machine in `agents.machines` can start now: `athena 1 · apollo 0 · mac 2 free`.
Names wear the machine's hue. In a window up to 1000 pixels wide each name
becomes a dot in that hue.

## What it shows

| Shown | Meaning |
| --- | --- |
| A number | That many default agents fit now |
| Dim `0` | None fits. A part of a unit may still be free |
| `!` | New agents are blocked on that machine |
| `–` | No answer, or none for three minutes. It never means zero |

Hover to see use, queued work, and what a machine needs. Click for the same rows
with gauges; `Esc`, `q`, or a click outside closes them. **Show machine capacity**
opens them without the mouse. An agent you just sent is not counted until a
dispatcher claims it, usually within a minute.

## When it asks

The numbers come from [`bob agents
capacity`](https://bobs-org.github.io/agents/#capacity), which also writes every
word shown. The item asks once a minute while the window is visible, and at once
when the window shows or gets focus. A click or the command also skips bob's
20-second cache. If a request fails, the last answer stays until it is three
minutes old. The item hides when `agents.machines` is empty or malformed, and when
bob is too old for the command. Other plugins read the rows through
[`api.machineCapacity`](../../develop/plugins/plugin-apis.md#machinecapacity-v1).
