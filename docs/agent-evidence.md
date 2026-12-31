---
title: "Agent evidence"
description: "Open or copy what an agent returned as evidence, right from its Agent Card, and see which addresses may be opened."
---

The **Evidence** section of the [Agent Card](agent-chips.md#agent-card) lists what an
agent returned to show its work. It sits under the summary.

Each item has a row: its number, what it is, a short title, and where it lives. Hover
over a row for the full text and address. A click, or its digit `1`–`9`, acts on it:

- **`↗` opens it in the browser.** Commits, plans, research, beads, agents, pull
  requests and issues get here when Bob found their address.
- **`⧉` copies it.** This is any other text. A file that SASE keeps has no web address,
  so its row copies the command that opens it, and names the machine to run it on when
  the note says so. The card never runs a command.

`latest version` means that the link shows the file as it is now, not as the agent left
it. `not checked` and `not found` are what Bob could say about the reference.

An agent that returned nothing to look at shows **None**, with its reason. When some
items can't be read, the card says how many it shows, and `o` opens the note.

## Which addresses open {#addresses}

Only `https://` addresses on a host in `agents.evidence_link_hosts` (default
`github.com`), without a port or a user name. The agent can write any text, so
everything else stays text that you can copy.
