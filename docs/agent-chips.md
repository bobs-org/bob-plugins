---
title: "Agent chips"
description: "The display-only agent chip and robot glyph on task-line agent links in Bob Ledger Tools."
---

## Agent chips

An agent link on a task line, `[[agents/<YYYY>/<stem>|🤖 <name>]]` (written
when an agent is bound to the task), gets a display-only chip right after the
link. The chip reads the [agent note](https://bobs-org.github.io/agents/)'s
frontmatter through Obsidian's metadata cache only: it runs no `bob` command
and writes nothing.

| State | Chip |
| --- | --- |
| `running` | `● 12m`, the time since `state_since` |
| `review` | `✓ review · <n>`, with `<n>` the evidence count |
| `review_thin` | `✓ review · no evidence`, in amber |
| `declined` | `⊘ declined` |
| `failed` | `✕ failed` |
| `unknown` | `? unknown` |
| `claimed`, `queued`, `held` (reserved) | `◌ <state>` |
| `needs_you` (reserved) | `? asks you` |
| `accepted`, `dropped` (reserved) | `✓ accepted`, `⊘ dropped` |

A missing or not-yet-indexed note, a note without `agent`, `run`, `state`, or
`evidence`, or a state this release does not know shows a faint outlined
`⋯ no status` instead of a guess. The chip disappears once its task line is
closed (`[x]` or `[-]`); the link stays. Agent-note edits repaint at once, and
the running time advances on the shared minute tick, which runs only while a
running chip is on screen.

In Live Preview the alias's `🤖` hides behind a monochrome stroke robot
(`--bob-anatomy-glyph-agent`) and comes back on the caret line. Reading view
always shows the robot. Source mode and plugins-off Markdown show the plain
link.

An agent link names who works a task, not what the task is. So, like bob-cli,
every task title the plugins derive drops it. That covers Task Link pickers
and modals, the Task Card, relation and dependency chips, block, keep-moving,
frees, and unblocked marks, Task Link marks, Pomodoro clock labels, block-ID
suggestions, project-promotion digests, and the review and lane walk `text`.
Each non-embed `[[agents/…]]` link goes, with the one space before it. Embeds,
links in inline code, and other wikilinks stay. Only the chips read the raw
line, so binding an agent never changes a task's title or identity.

The shape and the state word carry each state; color only tints. The tooltip
names the agent, the state, the evidence count, and the return summary. Forced
colors draw the chip in system colors, and chips never animate. **Toggle agent
chips** hides the chips and the robot glyph for the session.
