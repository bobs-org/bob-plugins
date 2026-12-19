---
title: "Agent chips"
description: "The display-only agent chip, the robot glyph on task-line agent links, and the Agent Card in Bob Ledger Tools."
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
| `claimed`, `queued` | `◌ Queued`, outlined |
| `held` | `◌ Held · <reason>`, or `◌ Held` without a reason, outlined |
| `needs_you` | `? Needs you`, in the accent tint |
| `dropped` | `⊘ dropped` |
| `accepted` (reserved) | `✓ accepted` |

Only the `#agent` dispatch loop writes `claimed`, `queued`, `held`,
`needs_you`, and `dropped`, and only it writes the sparse dispatch keys
(`reason`, `observed_at`, and the host-attested counts) that the bob-cli
[agent note](https://bobs-org.github.io/agents/) keeps after `content`. So a
manual bind's chip reads exactly as the table's first rows, and a missing
dispatch key is unknown, never a damaged note.

**Reasons.** A dispatch `reason` joins the chip for `held`, `failed`,
`declined`, and `dropped`: `✕ Failed · launch failed`, `⊘ Declined · out of
scope`, `⊘ Dropped · task closed`. Without one, `failed` and `declined` keep
`✕ failed` and `⊘ declined`. Chip text holds at most six words, not counting
the shape or the `·`; a longer reason ends in `…`. The tooltip and the
`aria-label` always carry the whole reason, for every state (`Needs you ·
launch`, for one).

**Checking and progress.** A `running` note that carries `observed_at`, the
instant a host last saw the run alive, reads `● Running · 12m` while that
sighting is at most 3 minutes old, or `● <progress>` (capped cleanly at six
words) when sparse `progress` is present; the tooltip keeps the elapsed duration
and the full `progress`. After 3 minutes it reads `◌ Checking · seen 4m ago`,
dashed (keeping elapsed time and `progress` in the tooltip), until the next
sighting lands. An unreadable or far-future `observed_at` reads `◌ Checking`
with no time. A `running` note without `observed_at` (every manual bind) shows
`● 12m` as before.

A missing or not-yet-indexed note, a note without `agent`, `run`, `state`, or
`evidence`, or a state this release does not know shows a faint outlined
`⋯ no status` instead of a guess. The chip disappears once its task line is
closed (`[x]` or `[-]`); the link stays. Agent-note edits repaint at once, and
the running and Checking times advance on the shared minute tick, which runs
only while a running chip is on screen.

In Live Preview the alias's `🤖` hides behind a monochrome stroke robot
(`--bob-anatomy-glyph-agent`) and comes back on the caret line. Reading view
always shows the robot. Source mode and plugins-off Markdown show the plain
link.

An agent link names who works a task, not what the task is. So, like bob-cli,
every task title the plugins derive drops it. That covers Task Link pickers
and modals, the Task Card, relation and dependency chips, block, keep-moving,
frees, and unblocked marks, Task Link marks, Pomodoro clock labels and the
`pomodoro_clock_mixed` notice (in Bob Ledger Tools and Task Status Cycler),
successor offer and verdict rows, block-ID suggestions, project-promotion
digests, and the review and lane walk `text`.
Each non-embed `[[agents/…]]` link goes, with the one space before it. Embeds,
links in inline code, and other wikilinks stay. Only the chips read the raw
line, so binding an agent never changes a task's title or identity.

The shape and the state word carry each state; color only tints. The tooltip
names the agent, the state, any reason, the evidence count, and the return
summary. Forced colors draw the chip in system colors, with Checking still
dashed, and chips never animate or pulse, whatever the motion setting. **Toggle agent
chips** hides the chips and the robot glyph for the session.

## Agent Card {#agent-card}

A dispatch run's chip (its agent note has `origin: dispatch`) opens the
**Agent Card**: click the chip, or focus it and press Enter or Space.
**Open agent card** opens the card for the agent link under the caret, or
the line's first one, and works for a manual bind too. A manual bind's chip
stays a plain label, exactly as before.

The card is a 20-second read of one run, top to bottom:

1. The bead ID (the agent name for a manual bind) and a state pill in the
   chip's words. Under it is what the pill cuts short: the whole reason, full
   `progress`, when a running run was last seen, or why there is no status.
2. The task title, with agent links, tags, fields, and the block ID dropped.
   Then the project display name (never a `gh_*` key), visibility (`🔒` or
   `🌐`), non-direct `mode` (`Plan` or `Research`, omitting `direct` and
   manual binds), size, host, and duration: launch to end, or launch to now
   while it runs. Missing values are omitted.
3. The outcome, the agent's one-line `summary` (at most 160 characters), and
   one **Check it** line from `verify` (at most 240).
4. **Host-attested** facts in a solid box: `host_outcome`, `host_commits`,
   `host_artifacts`, immutable `report_artifact` (`report file:explicit:…` as
   inert plain text, never a link), and, on a dispatch note, `ended_at`.
   **Agent says**, the agent's `outcome` and evidence count, sits apart in a
   dashed box. The two never mix: an agent that writes "completed" in its
   summary still shows only as its own words.
5. **Open note** (`o`) opens the agent note. **Close** (`Esc`, `q`, or
   Ctrl+[) closes the card. Dispatch actions are off by default; set
   `agent_card.actions: true` in `~/.config/bob/config.yml` to enable them.
   **Accept & close** (`↵`) settles Review runs; **Request changes** (`r`)
   shows the project and visibility before sending feedback; **Drop** (`d`)
   drops eligible runs. Each appears only in its allowed state. Manual binds
   stay view-only. Without a visibility key, the modal says **Checking
   visibility** and keeps Send disabled.
   Nothing an agent wrote is ever a link or an action.
6. **History** (`h`), collapsed: the managed region's timeline, oldest
   first, up to the newest 30 events.

The card reads the metadata cache plus one `vault.cachedRead` per open, for
History. Actions call only the corresponding `bob agents` verb; the card
waits for the metadata cache before repainting, with no polling. A missing
or damaged note opens a card that says so instead of guessing. Forced colors
keep the pill outlined and Agent says dashed, reduced motion stays off, and
actions stack on narrow screens.

### Inline gateway gate answers {#agent-card-gateway}

Off by default. Set `agent_card.gateway_answers: true` (and optionally
`agent_card.gateway_url`, defaulting to the paired device's gateway) in
`~/.config/bob/config.yml` to answer a `Needs you` dispatch run from its
Agent Card through the authenticated SASE gateway.

When a dispatch note carries the sparse `gate_id` key and the switch is on,
the card fetches the live pending gate once
(`GET /api/v1/notifications/{gate_id}`) with the device-local bearer token
and offers the gate's original option buttons. Answering posts the chosen
branch (`POST /api/v1/actions/gate/{id}` or
`POST /api/v1/actions/question/{id}/answer`) with the original gate ID,
canonical gate version, and a per-attempt idempotency key.

Pairing is per device: run `sase mobile gateway pair` on Athena, then run
**Pair SASE gateway** in Obsidian and enter the pairing ID and code. The
bearer token lives only in Obsidian device-local storage
(`bob-ledger-tools:sase-gateway-auth:v1`) — never in vault notes,
`data.json`, `~/.config/bob/config.yml`, the ledger, or audit logs.
**Clear SASE gateway pairing** removes it from the device.

All five safety cases render before any answer button is enabled:

- stale or edited gate (`410 gone_stale`) — "Gate changed or expired"
- already answered elsewhere (`409 conflict_already_handled`) —
  "Already answered · waiting for harvest"
- disconnected or timed out — "Gateway disconnected · answer in SASE or
  Telegram", plus Retry
- unpaired or expired session (`401`/`403`) — "Gateway not paired" or
  "Gateway session expired — pair again", plus Pair
- double-tap — the first tap locks every answer button until the request
  settles; a retried tap reuses its idempotency key server-side

Gates that need a terminal (`requires_tty`), structured option inputs, or
multi-question forms fail closed to "Answer in SASE or Telegram" — never a
dead button. On mobile the card always shows the calm fallback (`Needs you ·
<reason>`, "Answer in Telegram or SASE on desktop") with zero network
requests. Answering never writes any vault file; the card locks to
"Answered · waiting for harvest" until harvest updates the note.

## Agents Dash {#agents-dash}

One quiet `bob-agents` page (`dash_agents`, opened via **Open Agents Dash**)
reads cached Agent Note frontmatter only — zero polling, zero subprocesses —
showing active delegations in exact attention order: **Needs you**,
**Failed**, **Ready to review**, **Held**, **Running**. Grouped by delegation
(folding superseded `next:` redo chains; never listing individual turns or swarm
workers), with a calm real zero state (`No active delegations`) and no badge
when empty.

Gated behind `agents_dash.enabled: true` in `~/.config/bob/config.yml`
(default `false`). When off, `bob-agents` renders a quiet disabled placeholder
and exposes no badge.

Keyboard-first: `↑`/`↓` or `j`/`k` move focus across rows, `Enter` opens the
Agent Card, `t` opens the bound task note, `o` opens the Agent Note. When
opened to a filtered queue, a compact `Queue: <Section>` header with a
`Show all (a)` button appears; `a` or `Escape` (and **Open Agents Dash**)
clears the filter, and an emptied queue shows a calm filtered zero state
(`No <section> delegations · Show all`). Display names only, never `gh_*`
keys; monochrome-first with shape plus words, forced colors and reduced motion
safe, stacks cleanly on narrow screens.

### Desktop status bar {#agents-status-bar}

On desktop, `bob-ledger-tools` mounts a quiet status-bar item gated behind both
`agents_dash.enabled: true` and `agents_dash.status_bar: true` in
`~/.config/bob/config.yml` (both default `false`). It computes counts from cached
Agent Note frontmatter only (zero polling, zero subprocesses; refreshed on
layout ready and debounced vault/metadata events) in exact order:

- Running (`🤖`)
- Needs you (`?`)
- Failed (`✕`, omitted when `0`)
- Ready to review (`✓`)

Zero segments are omitted (for example, `🤖 2 · ? 1 · ✓ 3`), and when all
displayed counts are `0` — or on mobile or when disabled — the status-bar item
hides completely. Each non-zero count renders as its own accessible button that
opens Agents Dash filtered directly to that queue.
