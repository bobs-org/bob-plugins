---
title: "Agent chips"
description: "The display-only agent chip, task-link agent marks, the robot glyph on task-line agent links, and the Agent Card in Bob Ledger Tools."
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
manual bind's chip keeps to the table's first rows, and a missing
dispatch key is unknown, never a damaged note.

**Reasons.** A dispatch `reason` joins the chip for `held`, `failed`,
`declined`, and `dropped`: `✕ Failed · launch failed`, `⊘ Declined · out of
scope`, `⊘ Dropped · task closed`. Without one, `failed` and `declined` keep
`✕ failed` and `⊘ declined`. Chip text holds at most six words, not counting
the shape, the `✎`, or the `·`; a longer reason ends in `…`. The tooltip and the
`aria-label` always carry the whole reason, for every state (`Needs you ·
launch`, for one).

**Checking and progress.** A `running` note that carries `observed_at`, the
instant a host last saw the run alive, reads `● Running · 12m` while that
sighting is at most 25 minutes old, or `● <progress>` (capped cleanly at six
words) when sparse `progress` is present; the tooltip keeps the elapsed duration
and the full `progress`. After that it reads `◌ Checking · seen 26m ago`,
dashed (keeping elapsed time and `progress` in the tooltip), until the next
sighting lands. An unreadable or far-future `observed_at` reads `◌ Checking`
with no time. A `running` note without `observed_at` (every manual bind) shows
`● 12m`.

**Machines.** With `agents.machines` set in `~/.config/bob/config.yml`, a chip
names its run's machine, in that machine's color, right after the state word:

| State | Chip |
| --- | --- |
| `claimed`, `queued` | `◌ Queued for apollo` |
| `running` | `● Running on apollo · 12m`, or `● apollo · <progress>` |
| `running`, not seen for 25 minutes | `◌ Checking apollo · seen 26m ago` |
| `review` | `✓ Review · apollo · <n>`; `✓ Review · apollo` with no count |
| `review_thin` | `✓ Review · apollo · no evidence` |
| `held`, `failed`, `declined`, `dropped` | `✕ Failed · apollo · <reason>` |
| `needs_you` and the rest | `? Needs you · apollo` |

A dispatch note's name comes from sparse `dispatch_host`, which Bob stamps when a
machine claims the task; `host` stays the machine that was seen running it. Without
`dispatch_host` it belongs to the default machine (`agents.writer`). A machine's old
name in `hosts` shows its current one. An unknown name wears the warning color and a
dotted underline, as the tooltip says. A manual bind names its `host` only if that is
configured. The six-word limit includes the name. Without a valid machines list, or
on mobile, every chip reads as in the first table. The Agent Card and Agents Dash use
the same words.

A missing or not-yet-indexed note, a note without `agent`, `run`, `state`, or
`evidence`, or a state this release does not know shows a faint outlined
`⋯ no status` instead of a guess. The chip disappears once its task line is
closed (`[x]` or `[-]`), except while a canceled task's agent is
[stopping](agent-stops.md); the link stays. Agent-note edits repaint at once,
and running and Checking times update every minute.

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
chips** hides chips, robot glyphs, task-link agent marks, and
[waiting marks](agent-waits.md) for the session.

**Task changes.** `● Running · 12m ✎` means that the agent has not read your last change
yet, `✎ not sent` that the change could not reach it, and `✓ Review · 1 change missed`
that it came too late ([Changing a task while its agent works](agent-task-changes.md)).

## Task link agent marks {#task-link-agent-marks}

Two things can follow a link to a task:

- **A robot with a state pip** means the task line links an active agent.
- **`@apollo`**, in the machine's color, is where that agent runs. Without a robot, it
  is where the agent *will* run: the task carries `#agent` and is waiting for
  [dispatch](https://bobs-org.github.io/task-tag-marks/#agent-dispatch).

The task link's status ring remains before the link. In a daily note's dedicated
Pomodoro Task Link row, the same mark appears before the trailing ` #` move-only
marker.

```text
stored:   Waiting on [[dev#^fix]] before the release.
armed:    Waiting on ◻ dev > ^fix @apollo before the release.
running:  Waiting on ◐ dev > ^fix [robot•] @apollo before the release.
```

### Principles

- **Shared state meanings.** Marks use the Agents Dash's state buckets and attention
  order. They follow agent links on the task, including manual binds. Dash membership,
  counts, and its enable switch do not gate marks. The mark disappears after acceptance
  or task closure.
- **Truthful or neutral.** An unresolved target, closed task, missing or unindexed note,
  damaged note, or unknown state shows no robot and no warning glyph.
- **A fact beats a plan.** While an agent is active, the tag is that agent's machine,
  even if the task is armed again for another.
- **The robot says whether the run is over; the pip says how it went.** A green robot
  means the agent has finished, even with an amber check; a red one means it failed.
  The green is the [agent walk](agent-walk.md) footer's, one step brighter for thin
  lines.
- **Shape carries state.** Pip families read in grayscale and forced colors. The tooltip
  and accessible label distinguish states that share a shape.
- **Quiet, stable, display-only.** The robot and pip use the same box in every state, so
  state changes do not reflow the line. Only the tag adds width. Marks never animate,
  write, navigate the task link, or take document positions.

### Which links get a mark

A link gets a mark only when all of these hold:

1. It is a block link eligible for a task-link ring under the
   [task link mark contract](https://bobs-org.github.io/task-link-marks/),
   or it is the one link on a dedicated Pomodoro ledger Task Link row, or a LINKS or
   LINKED FROM entry [whose label holds an agent](agent-waits.md#rows). The ring's
   eligibility rules still apply: no embeds, code, comments, frontmatter, other managed
   edge rows, or skipped bank flag links. The agent mark ignores **Toggle task link
   marks**.
2. The target resolves through the ring's resolver to exactly one open `#task` line with
   Ready, Next, In Progress, or Blocked state.
3. The target has an active agent (items 4 and 5) or, without one, a
   [request that names a machine](#task-link-agent-requests).
4. An agent comes from a non-embed `[[agents/<YYYY>/<stem>]]` link on that target line,
   outside inline code. Each link resolves relative to the target note. The resolver
   checks the live line first, then the Tasks memo's raw `originalMarkdown`. When
   raw text is unavailable, only a complete wikilink in `cache.links[].original`
   on the block's first line counts. The card receives an empty `lineText` in this case.
5. An agent is active when its note resolves and is indexed, is not damaged, has an
   empty `next`, and has an `agentChipModel` tone of `live`, `checking`, `pending`,
   `asks`, `review`, `thin`, or `failed`. A link with a successor in `next` is skipped
   even if the successor is missing; marks never follow a run that is absent from the
   task line.
6. **Toggle agent chips** is on (`body.bob-agent-chips` and the JavaScript enabled
   check).

### Which machine a request names {#task-link-agent-requests}

A request is an open `#task` whose own line carries a live `#agent` tag, in any letter
case, outside code. Subtasks do not inherit it. Its machine and tooltip sentence follow
the rules of the task's own capsule in
[Agent dispatch](https://bobs-org.github.io/task-tag-marks/#agent-dispatch): the machine
its `sase` block names, else the default, and none for an invalid block.

### Which agent the mark shows

When several active agent links are on the target line, the mark shows the most urgent
one in Agents Dash order: Needs you, Failed, Ready to review, Held, then Running
(including Checking, claimed, and queued). When links tie, the later link on the line
wins.

### State → pip

Pips come from `agentChipModel`, so the task-line chip and task-link mark share one
state model.

| Agent state | Chip tone | Pip (`data-bob-agent-pip`) | Reads as | Quiet tint |
| --- | --- | --- | --- | --- |
| `running` without `observed_at`, or sighted within 25 minutes | `live` | `dot` | Working | robot ink |
| `running` sighted over 25 minutes ago, unreadable, or far in the future | `checking` | `dashed` | Checking | robot ink |
| `claimed`, `queued`, `held` | `pending` | `ring` | Queued or held | robot ink |
| `needs_you` | `asks` | `ask` | Needs you | accent robot, pip, and capsule |
| `review` | `review` | `check` | Ready to review | green robot and pip |
| `review_thin`, or a review that missed a change | `thin` | `check` | Review · no evidence | green robot, warning pip |
| `failed` | `failed` | `cross` | Failed | error robot and pip |
| `accepted`, `dropped`, `declined`, `unknown`, neutral | `settled` or neutral | none | no robot | — |
| `requested`: no active agent | `requested` | none | Armed for dispatch | only the machine tag |

Only Needs you gets a capsule, with a 14% accent fill. Theme hooks set every tint.

### Glyph and host

The host is a text-free `span.bob-task-link-agent` with `data-bob-agent-state`,
`data-bob-agent-tone`, and `data-bob-agent-pip`. The robot and pip fill a `1.25em × 1em`
box at its start; `requested` drops the pip attribute, masks, and box. It has
`vertical-align: -0.14em`, `margin-inline: 0.2em 0.06em`, `line-height: 1`,
`user-select: none`, and exact print color adjustment. Copying text never copies it.

The machine tag is the host's only child, so robot and name share one tooltip and click
target. It is an empty `span.bob-agent-machine-tag` with `data-bob-agent-machine`,
`data-bob-agent-machine-kind` (`named`, `default`, or `unknown`), and
`data-bob-agent-machine-color`. CSS draws `@name` in the interface font at `0.8em`,
weight 600, with no border or fill. `contain: layout` on the host keeps the robot in the
same place with or without it.

Two mask layers draw the robot and pip. The robot uses the existing
`--bob-anatomy-glyph-agent` path in a 20×16 viewBox. A transparent circular notch at
`cx 16 cy 12`, `r ≈ 5.2` cuts its lower right without touching the eyes. The pip sits at
the same center: a solid dot with `r ≈ 3.2`; a hollow ring or dashed ring with `1.5`
stroke; or a disc with a knocked-out `?`, `✓`, or `✕` with round caps. Each mask is
defined once on `body` as `--bob-task-link-agent-glyph` or
`--bob-task-link-agent-pip-<pip>`.

Robot ink starts with
`var(--bob-task-link-agent-ink, color-mix(in srgb, var(--text-muted) 70%, var(--text-normal)))`.
A `check` pip re-inks the whole mark with `--bob-task-link-agent-review-ink`, made from
the theme's `--color-green`; a `cross` pip uses `--text-error`. Pip tints start with
`--bob-task-link-agent-<tone>-color`; the `review` and `failed` hooks also tint the
robot. Hover uses full opacity and a 12% robot-ink capsule with a 120ms transition and
no layout change. Armed marks use a visible focus outline. In forced colors, robot and
pip use `CanvasText`; Needs you uses a 1px `CanvasText` outline; dashed remains dashed.
Reduced motion turns transitions off. The gate is
`body:not(.bob-agent-chips) .bob-task-link-agent { display: none; }`.

Tag ink mixes the machine's hue into `--text-normal` until it reaches 4.5:1 on plain and
lane-tinted rows. Green and red robots reach 3:1 there;
`scripts/preview-task-link-agent-marks.cjs` measures both. Forced colors use
`CanvasText`, and an unknown name keeps its underline.

### Placement

- **Live Preview:** a zero-width widget at the link's end: after `]]` or `)`, and after
  the closing `~~` of a struck link. On a ledger row, it sits before trailing ` #`. It
  uses `side: -1`, before an immediately adjacent link's ring (`0`) and all trailing
  widgets. It covers no text and stays put when the caret reveals the raw link.
- **Reading view:** the host is the immediate next sibling of the internal link, or of
  its `del`/`s`/`strike` wrapper when that wrapper contains only the anchor. Other
  after-link hosts skip the mark so it stays first. The
  [TODO pill](task-todo-marks.md#links) comes next, then the off-clock chip.

### Tooltip

The accessible label is also the tooltip (`data-tooltip-position="top"`), with no
`title` text. Runs of two or more colons collapse to one for Dataview.

- Line 1 is `agentChipModel(...).tooltip`.
- `+1 more agent on this task` or `+2 more agents on this task` follows only when other
  active agents exist.
- `Armed again · will run on athena` follows when the task also has a request.
- The last line appears only on clickable marks: `Click to open the Agent Card`.

A `requested` mark has one line, such as `Armed for SASE dispatch · will run on apollo`.

### Interaction

A `requested` mark opens nothing: `role="img"`, no `tabindex`.

On a robot, plain primary click opens the Agent Card for the shown agent with
`openAgentCard({pathPart, stem, sourcePath: targetPath, lineText})`. The mark is armed
with `armAgentChipCard`, so it has `role="button"`, `tabindex="0"`, and opens on Enter
or Space. Its mousedown does not move the caret. Mod+click (Cmd on macOS, Ctrl
elsewhere) opens only the agent note with
`workspace.openLinkText(pathPart, targetPath, "tab")`. Other modifiers and non-primary
buttons do nothing.

When the caret line has no agent link of its own, **Open agent card** falls back to an
armed mark under the caret or the first armed mark on that line. The command's
availability check opens nothing.

### Liveness

One coalesced refresh (about 120ms) rebuilds Live Preview and reconciles Reading hosts.
It runs on the Tasks `cache-update` fan-out, metadata-cache `changed` for agent notes
and task notes, `resolved` while target or agent notes are missing or unindexed, vault
rename and delete, and the agent-chips toggle. Waiters are recorded before neutral
results are dropped, including when another agent wins.

Requests come from the index behind the [TODO pills](task-todo-marks.md#links): an open
editor's unsaved text first, then the saved note. A changed request refreshes these marks
even with TODO marks off, and never repaints a TODO pill. A note not read yet shows no
request and never delays a robot.

Live Preview also rebuilds on document or viewport changes, Live Preview/source switch,
and file switch, never on selection alone. A same-note target edit appears on the same
frame through the live-document source. While a live or checking mark was painted in
the last two minutes, the shared minute tick refreshes it so Running becomes Checking
on time and tooltip ages advance. Restored windows and returning sections refresh
immediately. Detached Reading sections reconcile quietly and don't renew this
eligibility.

### Surfaces

Marks appear in Live Preview (including canvas Markdown cards), Reading view, block and
note embeds, hover popovers (resolved against the embedded file), and Tasks and
Dataview query rows wherever a source path is proven. Late query rows still receive
marks when **Toggle task link marks** is off. They never appear in source mode, inside
excluded `bob-*` cards and pickers, on the embeds themselves, or on other managed edge
rows.
View-scope classes on the Reading preview or editor (`bob-property-card-owns-title`,
`bob-daily-note-view`) are the note surface, not wrapping cards, so dedicated Pomodoro
ledger rows still get a robot.

### Performance

Reuse `taskLinkMarkDocModelFor(doc, filePath)` for the once-per-version document context
and block index. Scan candidate spans only on visible lines behind the ring's `#^` /
`#%5E` prefilter. Per build or Reading sweep, memoize task results including misses by
`(sourcePath, linkpath, blockId)` and agent facts by `(pathPart, targetPath)`. Rendering
never reads from disk or changes line height; the TODO index reads each cold target note
once. The node performance tests cap lookups and time: a 61-line viewport paints in
under 100ms cold, and in under 25ms on a scroll or keystroke.

### Deferred

- Managed Depends-On and BLOCKS chips, and link chips whose label holds no agent.
- Task Card and nav picker (no source-path-aware link renderer yet); Mac Capture draws
  [capture panel marks](https://bobs-org.github.io/task-link-marks/#capture-panel).
- A state-change swap animation, while agent visuals remain non-animated.

### Conformance vectors

Fixture: area note `bob.md` holds `- [/] #task Fix the parser
[[agents/2026/agent-example|🤖 agent-example]] ^fix`. Unless noted, the agent note is a valid
`running` manual bind with `agent: agent-example`, `run: run-7`, `evidence: 0`, and
`state_since` 12 minutes before a fixed clock, without optional detail text. Offsets are
UTF-16 code units from the line start. The ledger fixture is `2026/20261221.md` with
`## Pomodoros` then `- [ ] ()`. `\t` means one tab; table escapes before pipes are not
part of the input. No machines are configured, except in TM, where `athena` (the
`agents.writer` default) and `apollo` are.

**TA — placement and eligibility**

| # | line | result |
| --- | --- | --- |
| TA1 | `See [[bob#^fix]] now` | one mark at 16 |
| TA2 | `[[bob#^fix\|the fix]]` | one mark at 20 |
| TA3 | `~~[[bob#^fix]]~~` | one mark at 16 (after closing `~~`) |
| TA4 | `[the fix](bob.md#^fix)` | one mark at 22 |
| TA5 | `[[bob#^fix]] and [[bob#^fix]]` | two marks at 12 and 29 |
| TA6 | daily-note ledger row `\t- 🍅 [[bob#^fix]] #` under an open Pomodoro | one mark at 18, before ` #` (`ledger_rows = show`) |
| TA7 | TA6 when the task is off-clock | DOM order: link, agent mark, off-clock chip |
| TA8 | `![[bob#^fix]]` | none |
| TA9 | `` `[[bob#^fix]]` ``, `%%[[bob#^fix]]%%`, inside a fence, in frontmatter | none |
| TA10 | `⛓️ **DEPENDS ON:** [[bob#^fix]]`, and the same for BLOCKS, MOVED, and legacy Sub-projects rows | none |
| TA10 | `🪢 **LINKS:** starts after [[bob#^fix]]`, and the same for LINKED FROM | one mark after the chip if the label [holds an agent](agent-waits.md#rows), else none |
| TA11 | TA1 with Toggle task link marks off | one mark at 16 |
| TA12 | TA1 with Toggle agent chips off | none |
| TA13 | `[[bob#^fix]][[bob#^fix]]` with rings on | first robot at 12 before the second ring; second robot at 24 |

**TR — resolution and agent choice**

| # | situation | result |
| --- | --- | --- |
| TR1 | target `[x]` or `[-]` with an agent link in `review` | none |
| TR2 | target `- [ ] Pack charger [[agents/2026/x\|🤖 x]] ^fix` (no `#task`) | none |
| TR3 | `#task` target line with no agent link | none without `#agent`; see TM for a request |
| TR4 | agent link in inline code, or embed `![[agents/2026/agent-example]]` | none |
| TR5 | agent note missing or not indexed | none; mark appears on `resolved` after indexing |
| TR6 | agent note missing `run` (damaged) or with an unknown state word | none |
| TR7 | agent note with non-empty `next` | that note is ignored |
| TR8 | Tasks memo absent; metadata cache shows `[/]`, `#task`, and an agent link on the block line | mark from `cache.links`; card `lineText` is `""` |
| TR9 | agent link is relative to target note `prj/x.md`; task link lives in `2026/20261221.md` | resolves against `prj/x.md` |
| TR10 | `a` running and `b` needs_you | `b`'s `ask`; line 2 is `+1 more agent on this task` |
| TR11 | `a` review, `b` failed | `b` (`cross`) |
| TR12 | `a` queued, `b` running (same Dash section) | `b`, the later link |
| TR13 | Live Preview same-note target edited unsaved to `[x]` | mark gone on the same frame |
| TR14 | same path, two block ids, only `^fix` has an agent | only `^fix` gets a mark in either link order |
| TR15 | cache-only agent link is on a child line, is an embed, or is a Markdown link to the agent note | none |
| TR16 | duplicate Tasks key or duplicate live id, even with a valid cache hit | none |

**TP — state, pip, tone, tooltip**

| # | shown note | pip | tone | tooltip |
| --- | --- | --- | --- | --- |
| TP1 | running, manual, `state_since` 12m ago | `dot` | `live` | `agent-example · running for 12m\nClick to open the Agent Card` |
| TP2 | running, dispatch, `observed_at` 1m ago | `dot` | `live` | line 1: `agent-example · Running for 12m · seen 1m ago` |
| TP3 | running, dispatch, `observed_at` 26m ago | `dashed` | `checking` | line 1: `agent-example · Checking · last seen running 26m ago` |
| TP4 | `claimed`, `queued` | `ring` | `pending` | contains `Queued` |
| TP5 | `held`, reason `waiting for budget` | `ring` | `pending` | contains `Held · waiting for budget` |
| TP6 | `needs_you` | `ask` | `asks` | contains `Needs you` |
| TP7 | `review`, evidence 3 | `check` | `review` | contains `3 evidence items` |
| TP8 | `review_thin` | `check` | `thin` | contains `no evidence` |
| TP9 | `failed`, reason `launch failed` | `cross` | `failed` | contains `launch failed` |
| TP10 | `accepted`, `dropped`, `declined`, `unknown` | none | — | — |
| TP11 | source text contains `::` | — | — | contains `:` instead of `::` |
| TP12 | running, dispatch, no `observed_at` | `dot` | `live` | line 1: `agent-example · running for 12m` |

**TM — machine tags**

"Armed" means the `^fix` line carries `#agent` and no agent link.

| # | `^fix` target | pip | tag | tooltip |
| --- | --- | --- | --- | --- |
| TM1 | armed, block `sase @apollo` | none | `@apollo` | `Armed for SASE dispatch · will run on apollo` |
| TM2 | armed, no block or a plain one | none | `@athena` | ends in `athena (default machine)` |
| TM3 | armed, block `sase @zeus` | none | `@zeus`, unknown | contains `unknown machine "zeus"` |
| TM4 | armed with two blocks, an unclosed block, or `sase @` | none | none | — |
| TM5 | TM1 on `[?]` | none | `@apollo` | ends in `once unblocked` |
| TM6 | dispatch note, `dispatch_host: apollo` | `dot` | `@apollo` | contains `Running on apollo` |
| TM7 | TM6 with `#agent` and a `sase @athena` block | `dot` | `@apollo` | adds `Armed again · will run on athena` |
| TM8 | manual bind, `host: apollo`; `host: laptop` | `dot` | `@apollo`; none | contains `Running on apollo`; same as TP1 |
| TM9 | TM1 without a valid machines list | none | none | — |

**TI — interaction**

| # | gesture | result |
| --- | --- | --- |
| TI1 | plain click on the TA1 mark | `openAgentCard({pathPart: "agents/2026/agent-example", stem: "agent-example", sourcePath: "bob.md", lineText: <the ^fix line>})`; caret unmoved; no write |
| TI2 | Mod+click | `openLinkText("agents/2026/agent-example", "bob.md", "tab")` |
| TI3 | focus the mark, then Enter or Space | same as TI1 |
| TI4 | **Open agent card** with the caret on the TA6 ledger row | opens `agent-example`'s card |
| TI5 | **Open agent card** on a task line holding its own agent link | unchanged behavior |
| TI6 | click, Enter, or **Open agent card** on a `requested` mark | nothing opens |

**TL — liveness**

| # | change | result |
| --- | --- | --- |
| TL1 | the agent note's `state` goes from running to needs_you | the mark repaints to `ask` within about 1 s in Live Preview and Reading view; detached Reading sections update quietly |
| TL2 | `bob agents bind` writes a first agent link on the target line | the mark appears |
| TL3 | the target task closes | the mark disappears; the link stays |
| TL4 | a dispatch note's `observed_at` crosses 25 minutes with no new sighting | `dot` becomes `dashed` on the next minute tick |
| TL5 | no connected `live` or `checking` mark painted in the last 2 minutes | no interval repaint for these marks |
| TL6 | switching between visible pip states | the robot box's width and the line height are unchanged |
| TL7 | hide or detach a fresh dispatch mark, return after 26 minutes without a sighting | `dashed` on return without an edit |
| TL8 | rebind the task to another run with the same visible state | activation opens only the current run |
| TL9 | an unsaved edit in another pane changes only the target's machine | the tag changes; no TODO pill repaints |
| TL10 | a requested task is claimed, runs, then is accepted | tag alone, robot and tag, then no mark |

## Agent Card {#agent-card}

A dispatch run's chip (its agent note has `origin: dispatch`) opens the
**Agent Card**: click the chip, or focus it and press Enter or Space.
The Task Card's [Agent stage](task-card-agent-runs.md) and
[`Ctrl+Shift+A`](task-card-agent-runs.md#agent-key) open it too.
**Open agent card** opens the card for the agent link under the caret, or
the line's first one, and works for a manual bind too. On a line without one, it
falls back to a [task-link agent mark](#task-link-agent-marks). A manual bind's chip
opens nothing.

From top to bottom:

1. The bead ID (the agent name for a manual bind) and a state pill in the
   chip's words, machine included. Under it is what the pill cuts short: the whole reason, full
   `progress`, when a running run was last seen, or why there is no status.
2. The task title, with agent links, tags, fields, and the block ID dropped.
   Then the project display name (never a `gh_*` key), visibility (`🔒` or
   `🌐`), non-direct `mode` (`Plan` or `Research`, omitting `direct` and
   manual binds), size, host, and duration: launch to end, or launch to now
   while it runs. A host other than the assigned machine reads `seen on
   <host>`. Missing values are omitted.
3. The [**Gate**](#agent-card-gateway), while one waits.
4. The outcome, the agent's one-line `summary` (at most 160 characters), and
   one **Check it** line from `verify` (at most 240).
5. [**Evidence**](agent-evidence.md).
6. **Task changes**, only when [you changed the task during the
   run](agent-task-changes.md#card): `2 sent · last 10:19 · read 10:21`, then what to do.
7. **Bead**, when the recipe [names one](agent-for-bead.md#card), such as
   `Also closed sase-lk`.
8. **Host-attested** facts in a solid box: `host_outcome`, `host_commits`,
   `host_artifacts`, `agent_count` (`7 agents`, two or more), immutable
   `report_artifact` (`report file:explicit:…` as plain text, never a link),
   and, on a dispatch note, `ended_at`. **Agent says**, the agent's `outcome`,
   sits in a dashed box. Only [evidence](agent-evidence.md#addresses) can link.
9. **Open note** (`o`) or **Close** (`Esc`, `q`, Ctrl+[). Enable eligible
   dispatch actions with `agent_card.actions: true` in `~/.config/bob/config.yml`.
   They default off. Each appears only in its allowed state. Manual binds
   stay view-only.

   **Accept & close** (`↵`) settles Review runs,
   [settling a question](question-tasks.md#closing) first. It closes
   embedded tasks too. An embedded email task blocks acceptance until you
   close it. For an [email task](https://bobs-org.github.io/agents/#accept-email)
   itself, **Accept** settles only the run. The notice reads
   "Accepted. The email task is still open."

   A grey line above **Accept & close** previews [waiting tasks](task-relations.md#finishing-a-waiting-task).
   `Accepting also closes “Some report”` names up to two and counts the rest.
   The notice reports what closed and why a task stayed open.

   **Request changes** (`r`) shows the project, visibility and
   [agents building on this work](agent-waits.md#redo) before sending feedback.
   Missing visibility keeps Send disabled with **Checking visibility**.
   **Drop** (`d`) drops the run. With the Agent Log on, it [files the run](agent-log.md#log-run).
10. Collapsed **History** (`h`) lists the latest 30 managed events, oldest first.

The card opens immediately from cached metadata and flags missing or damaged
notes. Evidence and History share one `vault.cachedRead`. Accept reads the task note once
to detect email, defaulting to **Accept & close** if unreadable. Only a
possible match or a loading index triggers `bob task close-after --dry-run`.
Email tasks skip it. Actions call their `bob agents` verb and refresh from
metadata without polling. Forced colors preserve outlines and dashes.
The card respects reduced motion and stacks actions on narrow screens.

### Inline gateway gate answers {#agent-card-gateway}

Off by default. Set `agent_card.gateway_answers: true` in
`~/.config/bob/config.yml` to answer a `Needs you` dispatch run from its
Agent Card through the authenticated SASE gateway.

A gate lives on the machine that launched the run, so the card talks only to
the gateway of the note's machine (`dispatch_host`, else the default machine):

| Machine | Gateway |
| --- | --- |
| Any machine in `agents.machines` | Its `gateway_url` |
| The default machine, with no `gateway_url` of its own | `agent_card.gateway_url`, else the gateway paired for it |
| Any other machine with no `gateway_url`, or not in the list | None. The card says what to set, sends nothing, and never tries another machine's gateway. |

A gateway URL must be `https://`, or `http://` on loopback.

When a dispatch note carries the sparse `gate_id` key and the switch is on,
the card fetches the live pending gate once
(`GET /api/v1/notifications/{gate_id}`) with the device-local bearer token
and offers the gate's original option buttons. Answering posts the chosen
branch (`POST /api/v1/actions/gate/{id}` or
`POST /api/v1/actions/question/{id}/answer`) with the original gate ID,
canonical gate version, and a per-attempt idempotency key.

A gate with a plan, or with one other Markdown file, can be
[read and answered in the same window](agent-plan-reader.md).

Pairing is per device and per gateway. Run `sase mobile gateway pair` on the
machine, then **Pair SASE gateway** in Obsidian and paste everything it
printed. A code works once and expires in five minutes. Tokens live only in
device-local storage (`bob-ledger-tools:sase-gateway-auth:v2`), never in the
vault, `data.json`, config, ledger, or logs.

Every safety case renders before any answer button is enabled:

- stale or edited gate (`410 gone_stale`) — "Gate changed or expired", or "This
  plan changed" when it was your answer that found out, plus **Reload**
- already handled elsewhere (`409 conflict_already_handled`) —
  "Already handled · Its task updates in a few minutes". A plan you have open stays readable
- disconnected — "Gateway disconnected · answer in SASE or Telegram", plus
  Retry
- any other error from the gateway — "Gateway had a problem", plus Retry, which
  checks the gate first
- unpaired or expired session (`401`/`403`) — "Gateway not paired" or
  "Gateway session expired — pair again", plus Pair
- double-tap — the first tap locks every answer button until the request
  settles; a retried tap reuses its idempotency key server-side

If SASE refuses an answer (`400`), the card shows SASE's reason and the buttons
stay active, with your decisions and feedback as you left them. An approval can
take a minute or more: after 10 seconds the card says "SASE is still working.
You can close this card.", and it waits up to three minutes. If no reply comes,
it checks the gate once: a handled gate shows "Already handled" with "SASE
didn't confirm your answer.", while an open gate brings the buttons back.
On confirmation one notice says "Answered <run>. Its task updates in a few
minutes." and the window closes. A conflict keeps the window open with
"Already handled", without claiming whose answer won. Closing the card does
not cancel the answer; a notice then says how it ended. Typed feedback stays
until its answer succeeds or you choose **Cancel**, but closing the card
before sending discards it. The reader has no **Cancel**: leaving it keeps
the text, and the card says "unsent feedback". You can reopen the card
before its note updates; it follows the note when it changes.

Messages name the machine, such as "apollo gateway disconnected". Telegram
carries only the default machine's gates, so for any other machine the card
says "Answer in SASE on apollo" instead.

Gates that need a terminal (`requires_tty`), structured option inputs, or
multi-question forms fail closed to "Answer in SASE or Telegram" — never a
dead button. On mobile the card always shows the calm fallback (`Needs you ·
<reason>`, "Answer in Telegram or SASE on desktop") with zero network
requests. Answering never writes any vault file.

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

## Related

- [Agent plan reader](agent-plan-reader.md) — read a plan and answer it on its card.
- [Agent walk](agent-walk.md) — step through tasks that need you.
- [Agent Log](agent-log.md) — finished runs; see [Run another agent on the same task](https://bobs-org.github.io/guides/run-another-agent-on-the-same-task/).
- [Canceling a task with an agent](agent-stops.md) — which agents stop, and when.
