---
title: "Bob Ledger Tools"
description: "Inspect task lanes, Pomodoros, freshness, planning marks, and calendar Events."
---

Renders Bob's task, Pomodoro, freshness, and planning marks.

Cards: [Album cards](albums.md), [Record Card](record-card.md),
[Day and Period Cards](intention-card.md), [Area and Project Cards](area-and-project-cards.md),
[Notebook Card](notebook-card.md), [Prose Card](prose-card.md), [Ref Card](ref-card.md),
[Root Card](root-card.md),
[Cabinets](cabinets.md),
[Bank](https://bobs-org.github.io/bank/); [Property Editor](property-editor.md).

<!-- BEGIN GENERATED: facts -->
## Plugin facts

| Fact | Value |
| --- | --- |
| Name | Bob Ledger Tools |
| ID | `bob-ledger-tools` |
| Version | 1.233.0 |
| Minimum Obsidian version | 1.8.7 |
| Desktop only | No |
| Description | Render Bob’s task and Pomodoro information in Obsidian: planning and freshness marks, task-link agent marks, dependencies, relations, calendar events, task types, Today Walk (`api.todayWalk` v1 and the `t` walker footer), Agent Walk (`api.agentWalk` v1 and the `a` walker footer), ledger navigation, a status-bar count of Gmail tasks that need a look, and free agent room. Report-driven cards cover bank subscriptions, Stats, Reading Board, albums, projects, and areas. Snippets, session toggles, and versioned APIs connect these views to Bob and other Bob plugins. |
<!-- END GENERATED: facts -->

<!-- BEGIN GENERATED: commands -->
## Registered commands

| Command | Command ID | Default hotkey |
| --- | --- | --- |
| Align outline | `align-outline` | — |
| Bank: acknowledge this day | `bank-ack-day` | — |
| Bank: clear marked rows | `bank-clear-marked-rows` | — |
| Bank: flag rows | `bank-flag-rows` | — |
| Bank: mark row for flagging | `bank-mark-row-for-flagging` | — |
| Bank: note this row | `bank-note-row` | — |
| Bank: open today | `bank-open-today` | — |
| Bank: set category | `bank-set-category` | — |
| Check Google Keep now | `check-google-keep-now` | — |
| Clear SASE gateway pairing | `clear-sase-gateway` | — |
| Cycle Day stats bars | `cycle-day-stats-bars` | — |
| Cycle period stats charts | `cycle-period-stats-charts` | — |
| Edit album schema | `edit-album-schema` | — |
| Edit bank setup | `edit-bank-setup` | — |
| Edit intentions | `edit-intentions` | — |
| Edit note properties | `edit-note-properties` | — |
| Edit record | `edit-record` | — |
| Expand Bob snippet | `expand-ledger-time-range-snippet` | — |
| Gap Notes: note a gap | `note-gap` | Alt+G |
| Go to next Gmail task to review | `go-to-next-gmail-task` | — |
| Go to the Snoozed row | `go-to-snoozed-row` | — |
| Go to today's Task Link | `go-to-today-task-link` | — |
| Jump to current Pomodoro line | `jump-to-current-pomodoro` | Ctrl+9 |
| Open Agents Dash | `open-agents-dash` | — |
| Open Reading Board | `open-reading-board` | — |
| Open Stats | `open-stats` | — |
| Open agent card | `open-agent-card` | — |
| Open beats | `open-beats` | — |
| Open this week's note | `open-this-weeks-note` | — |
| Open today's daily note | `open-today-daily-note` | — |
| Open track record at this section | `open-track-record` | — |
| Pair SASE gateway | `pair-sase-gateway` | — |
| Pick card cabinet | `toggle-card-details` | — |
| Reflect on yesterday | `reflect-on-yesterday` | — |
| Show machine capacity | `show-machine-capacity` | — |
| Snapshot this note | `open-prose-snapshot` | — |
| Step card cabinets | `step-card-cabinets` | — |
| Toggle Day ribbon | `toggle-day-ribbon` | — |
| Toggle Day stats | `toggle-day-stats` | — |
| Toggle Gmail sync on daily-note creation | `toggle-gmail-sync-on-create` | — |
| Toggle Gmail task indicator | `toggle-gmail-task-indicator` | — |
| Toggle Google Calendar sync on daily-note creation | `toggle-gcal-sync-on-create` | — |
| Toggle Keep inbox indicator | `toggle-keep-inbox-indicator` | — |
| Toggle Pomodoro home chips | `toggle-pomodoro-home-chips` | — |
| Toggle Task Link In Progress marks | `toggle-progress-marks` | — |
| Toggle Task Link event times | `toggle-event-link-times` | — |
| Toggle Task Link frees marks | `toggle-frees-marks` | — |
| Toggle Task Link keep-moving marks | `toggle-keep-moving-marks` | — |
| Toggle Task Link off-clock chips | `toggle-off-clock-link-chips` | — |
| Toggle Today marks | `toggle-today-marks` | — |
| Toggle agent chips | `toggle-agent-chips` | — |
| Toggle bank marks | `toggle-bank-marks` | — |
| Toggle blocked-reason marks | `toggle-block-marks` | — |
| Toggle calendar event painting | `toggle-calendar-event-painting` | — |
| Toggle card properties | `toggle-card-properties` | — |
| Toggle dependency chips | `toggle-dependency-chips` | — |
| Toggle inherited task types | `toggle-inherited-task-types` | — |
| Toggle mail link marks | `toggle-mail-link-marks` | — |
| Toggle root marks | `toggle-root-marks` | — |
| Toggle snooze marks | `toggle-snooze-marks` | — |
| Toggle task TODO marks | `toggle-task-todo-marks` | — |
| Toggle task anatomy marks | `toggle-task-anatomy-marks` | — |
| Toggle task date marks | `toggle-date-marks` | — |
| Toggle task drawer marks | `toggle-task-drawer-marks` | — |
| Toggle task freshness marks | `toggle-freshness-marks` | — |
| Toggle task link marks | `toggle-task-link-marks` | — |
| Toggle task priority marks | `toggle-priority-marks` | — |
| Toggle task tag marks | `toggle-task-tag-marks` | — |
| Toggle task type colors | `toggle-pomodoro-theme-colors` | — |
| Toggle task type marks | `toggle-task-theme-marks` | — |
| Toggle unblocked hand-off glyph | `toggle-unblocked-glyph` | — |
<!-- END GENERATED: commands -->

## Property-card cabinets

Child catalogs render as [cabinets](cabinets.md) above the Properties
cabinet. `-` arms the pick on every card, previewing `--`; `-0`
toggles Properties; `--` takes one ladder step. `=` edits the species, and
`+` opens the Property Editor.

## Bank cards and the bank badge

`bob-bank` fences render queue, month, or subscriptions. Frontmatter matches
the filename; only existing headings navigate, empty months teach, a missing
subscriptions album points to `bob albums create`, and unknown views stay quiet.
Queue rows are oldest-first with drawn-ID day buttons and live flag chips
beside subscription chips; Month Card's `N flagged` pill jumps to the oldest
actively flagged row (`navigation.flagged`) and disables at zero. Subscriptions are
read-only; totals estimate commitments, not spend. Record headers/indexes show
charge timelines, findings, categories, amounts, next dates, and yearly monthly
equivalents. **Bank: open today** jumps to the next row; **Bank: acknowledge
this day** acks it. ID-less rows tick once verified; bulk ack reports leftovers
and never uses `ack -D`. Month-note Enter continues rows and clears stubs;
`[cat:: ` inserts ordered keys.

Badges follow `bob-plan` Day strips, `bob-day-stats`, and `bob-stats-strip`
(not `bob-period-parts`); they hide without counted money or waiting rows, use
neutral/green/amber tones, and open their rows. Quarter/year/all-time use
`bank report -p`. `stats.bank_badge` (default on; `stats.bank_chip` is legacy)
gates badges; `toggle-bank-marks` and `stats.bank_marks` (default on) gate
decorations. `$` never renders as math; every row surface shows notes as muted
italic `— note` captions.

🔁 chips on bank rows in Live Preview, Reading, and queue show subscription,
price drift, usage, still-charging, or after-cancel state. Click Manage or
modifier-click the record; ghost 🔁 inserts `[[subscriptions/<stem>|🔁]]` in
one transaction, and `⟳ subscription?` opens Category. Tooltips use the latest
charge (formerly `charged <row date>`); a focus ring appears, and
plugin-off still shows 🔁.

Live Preview (off the cursor line), Reading view, and Queue Cards also paint
flag chips for `[[<home>#^<id>|⚑]]`: amber `⚑ <title>` for open
inquiries, muted `⚑ ✓` / `⚑ ✕` when closed, dashed `⚑ missing?` when
unresolved, and bare `⚑` tooltips for manual marks. Click opens the task
(`⌘`-click in a new tab; mobile uses `metadataCache`); while bank marks are
on, `task-link-marks` skips `|⚑` links on bank rows.

In `bank/YYYY-MM.md`, `Alt+M` (`KeyM`, avoiding macOS `µ`) marks the cursor line,
Visual selection, or `N<Alt+M>` rows; `Alt+Shift+M` clears. Marks keep an amber
rail, ordinals, and a staging pill across months and edits. `Alt+F` (`api.bank`
v3 `claimRowFlag`) opens the **Bank Flag Card** over marked rows or the cursor
row: `+ New task` / `↳ Add to existing · N` (`Ctrl+Tab`), `cash`/`kelly`/recent
homes/`Other…`, `[[` completion, overlap warnings, `Enter` (stay) /
`Shift+Enter` (jump; `<C-o>` returns), `Esc`/`Ctrl+[`/`q`, verified `[Undo]`. The title starts focused; late replies and failures keep focus and
typing; writes ignore input. New `#agent` requests with TODOs
[ask first](https://bobs-org.github.io/task-todos/#asks).

In Category Card, `!` marks, `Alt+F` flags, and `Enter` at walk end hands off
marked rows. `⚑ flagged` means a bare mark or an open or missing inquiry. After a
flag or Undo it awaits the note's reload, warning and closing after 1.5 s.

The **bank card** owns `bank.md`'s top (`[🏦] BANK · Cash` kicker, `Bank` title,
`summary` subtitle) and hides `# 🏦 Bank`. Setup stays closed; its header shows attention. `--` or `-1` toggles the Setup [cabinet](cabinets.md). Expanded foot shows `parent`,
`summary`, `bank`, and `created`; fences, categories, and modals have none.
**⊞ Setup**, **Edit bank setup**, Vim `=`, and Command Mode open the editor;
`↗ YAML` handles invalid, missing, unsupported, or mobile states. It uses the
parent hue. On `bank.md`, source/cache parity and confirmed routing hide
Properties; uncertainty restores native Properties and the per-row `bank`
fallback.

Categories: Enter edits, `+` adds, Ctrl+J/K jumps, Alt+J/K reorders (Shift+Alt
to edge), ⌥M hints, Ctrl+H hides, Ctrl+D removes; hotkeys are lowercase-only.
Accounts: Enter relabels, `+` adds, Ctrl+D removes unused, edits are stale-checked.
Rules: Enter edits, `+` adds, Alt+J/K reorders loudly, Ctrl+D removes. Quiet
Enter saves; loud Enter confirms `G→H`; lock-busy Enter retries for ≤10m.
`Esc`/`q`/`Ctrl+[` backs out, then closes with editor focus. Ctrl+Z steps back;
closing during save writes. `↗ YAML` / Ctrl+E uses the excursion; Done needs a
valid report and verifies the pane left Source. Painting is read-only,
including mobile.

On a waiting bank row, Task Status Cycler routes Ctrl+Enter to
`api.bank` v2 `claimRowClose` in Category. Enter accepts; hotkeys choose
another; `-` files without one (Delete too in set mode); Space notes; `+`
opens Emoji Slot; Escape backs out. Completion uses live row notes: this
payee's notes lead; others fill empty fields and match from character one.
Tab completes the ⇥ row; → takes end ghost text; Ctrl+N/P or ↓/↑ selects; Enter
saves exactly. `/` searches subscriptions by title/needle; arrows or Ctrl+N/P
move, Enter links, Escape returns. Resolution ranks record, needle, amount
proximity, and live status; the context strip shows status, amount, and price
difference. Picking adds 🔁 and fills `[cat::]` on uncategorized rows in one
undo. **+ New subscription…** pre-fills from row/candidate, creates via
`bob records new subscription`, then links. Card-held keys stay in the card;
repeats file once. Filing ticks and categorizes in one undo, advances, and
records `recordJump` for Ctrl+O. **Bank: set category** corrects rows. Hidden
categories stay on rows, not the card or suggestions. Older APIs retain
`[ ]`↔`[x]`.

## Bank Period Charts

Bank Period Charts is third in week, quarter, ISO-year, and all-time
`bob-stats-strip` fences; it skips Day strips, `bob-day-stats`,
`bob-period-parts`, embeds, popovers, mobile, and future periods. A separate
`bank report -p <id> -s -c` cache isolates old-bob and bad-`charts` failures;
one warning/session; only failed refreshes mark values old.

`BANK CHARTS` collapses the panel, cycles Both → In / Out → Categories (when
available), and reads the hovered/focused bucket. Resting `BALANCE` shows the
close amount, coverage date, or muted import status; quiet weeks show only the
header. View and collapse persist per device
(`bob-ledger-tools-bank-period-view`). Cashflow and balance use roving focus:
arrows move; hover/focus dims siblings; Escape clears;
Enter/Space/click activates. Hidden table twins accompany charts. Buckets open
a day heading or child note; balance opens the as-of day when a month note
exists. Activation creates no note. Exact cents; negative balances warn.
`stats.bank_period` (default on) gates period hosts independently of
`stats.bank_badge`.

## Snippets and the plan block

The **Expand Bob snippet** command (or Tab) expands editor snippets. Dates
use local calendar days: `d[-]<N>` expands to the bare ISO date, while `D[-]<N>`
expands to the emphasized local date, an em dash, and trailing space, cursor
after it. One isolated `-` before the cursor expands to an em dash plus
trailing space; suffix whitespace is left alone, and `--`, `---`, and longer
runs keep normal Tab behavior.

### Calendar-aware starts

`se<X>` + Tab inside a Pomodoro `()` mirrors `bob capture`'s `=<X>`, pinned by
`meet_event_run`. Empty `se` fits before next event; `se5` keeps 25m.

On a `MEET` session, empty `se` follows the **event run**: the earliest open,
unended Event Task linked as a plain same-note `[[#^id]]` child, plus every
touching or overlapping follower on its clock. The occupied span adds
`[buffer::]` lead-in and lead-out for candidates, sort, clustering, written
range, early start, and far-run warning. `+15` after Standup 1000-1030 bridges
to a 1045 1:1; `se` at 11:25 for lunch with `-30 +15` writes `(**1130-1315**)`.
A run never bridges clocks; a late join starts where the latest closed session
ended. A run starting more than 25 minutes away still writes its future start;
a `pomodoro_event_run_later` Notice names the `se5` escape hatch and any
first-event buffer.
In `<X>`, `+` starts later like `-` starts earlier (bare sign: one unit); `se+0` and two signs never expand, counted spans stay explicit, and fit drafts keep the sign.

#### Which clock a session is on

A timed row has one key: `[t:: Nm]` is worked, `[off:: Nm]` off-clock; legacy
bare spans read as off-clock and count by span. `se<X>` stamps the key using
bob-cli's shared `pomodoro_clock` / `meet_event_run` rules. A session is
**off-clock** only with Task Links that all resolve off-clock. Resolution order
is `#on`, then standalone case-insensitive `#off` (`#offclock`, `#off-clock`,
`#untracked` aliases), then nearest area/project root-walk policy. A nonempty
`offclock_types` list overrides same-note `offclock:` and matches effective
type; an invalid list stays worked. Without a list, `offclock: true|false`
inherits. Effective type order is task field, reading rule, nearest note
default, then `plan.default_type`; no matching type means worked. Writers never
add inherited `#off`; `se<X>` falls back to tags without metadata. Other
plugins can call `api.pomodoroClock` v1 `taskEffectiveOffClock(path, line)` →
`{ offClock, source, notePath }`.

An unlinked/unresolved session or any on-clock link keeps the whole session
worked; mixed sessions never split. Count only direct-child Task Link bullets
(plain, struck, 🍅-marked, or embedded), not deferred `[[…]]#` bodies, notes, or
Depends-On lines. Same-note links read the open note (Event Tasks first);
other-note links read the linked task line from the home-chip source cache, so
an unread note is unresolved. A MEET with a nonempty event run uses the run's
clock (future lineup events are queue, not participation); MEET without a run
and every other session use their lineup. If an off-clock link remains worked,
a `pomodoro_clock_mixed` Notice says so.

Starting, extending, or shifting a non-MEET session warns if its span newly
overlaps an open Event Task outside its lineup; e.g. `⚠ BOB 1150-1215 runs 15m
into Standup (1200-1230) · se2 ends at 1200`. A wholly buffered overlap names
the wing, otherwise the event's buffer label; a fit draft ends at the buffered
start. Starting mid-meeting stays quiet. Warnings cover `se<X>` + Tab,
`N\p`, `N\o`, and `N\O`, never `N\P` or closes, and never block writes.
`N\p` / `N\P` keep the key and update minutes (`[t::]` stays `[t::]`,
`[off::]` stays `[off::]`, bare spans become `[off::]`, both keys resolve to
`[t::]`); `N\o` / `N\O` shift time and preserve keys byte-for-byte.
`Ctrl+Enter` restamps a closed row from retained links (see Task Status Cycler).
Timed close classifies Event Task links by meeting span, so lunch closes with
its MEET session even if the `+15` buffer continues.

The live `bob-plan` block shows on-clock `TODAY 7/10` links (off-clock
uncapped; tooltip lists per-type and off-clock counts),
[`REVIEW n/8`](agent-walk.md#the-review-lane), `WIP n/10` (PENDING), `NEXT n/15`, and
`READY n/100` badges opening their sections, the dash's `CROWDED n` chip only
while red, a `★ GOALS · DECKS · BOB` type line, a hue-ringed root-parent line,
and muted lint lines. The snoozed meter is on the
[day card](intention-card.md#title-block), else here. Roots open their notes;
faint counts are their open Today tasks; `unfiled` is dashed and inert. The root
line, never a budget, needs Tasks and Today.
READY is the live backlog excluding Today, never changes PLAN status, and adds
`ready_cap_exceeded` over cap. REVIEW/PENDING/NEXT count live dashboard sections
excluding Today; only strict excess turns them red and reports
`next_cap_exceeded`, `pending_cap_exceeded`, or `review_cap_exceeded`; tooltips
show whole-lane pressure. Older daily notes follow today's lanes but keep their
own TODAY-link budget.

Today means open tasks with a dedicated Task Link under today's open Pomodoros.
A synchronous cache rebuilds on layout ready, daily-note change, create,
delete, rename, and local midnight; changed Today keys reload open Tasks queries
through `reload-open-search-results`. Caps come from shared `plan:` settings
(`max_next`, `max_pending`, `max_review`, `max_ready`, `max_ready_per_note`; legacy
`max_now` still works), with built-in defaults.
The block rerenders on daily-note/Tasks-cache changes; missing or unready data shows `–`.

The walker footer follows `s/t/w/a/n/b` (`a`: [agent walk](agent-walk.md)). Review `s`
attention means `]s` has rows (including ROTTEN/POST); its hue is the first due
group (PRE/POST cyan, ROTTEN orange). Its label gives walk/commitment counts
or `commitments done`; the gated panel lists remaining groups (TICK splits
ROTTEN), details, `]] next`, and meter, and clears as `Review clear`. It
projects nav `reviewWalk` v3 `answers()` so the first paint after a landing is
final. TICK rows show tinted `Alt+P` (red on cancel). Today `t` uses
`api.todayWalk` v1 / `walkMode` v8. Task rows show `Today r/N`,
Pomodoro name/rank, wrap-ordered groups, priority detail, and blocked/done hints.
Daily `## Pomodoros` links and headers show `]] open task` / `]] enter`; off-task
shows `]] next` plus the `Alt+P` preview. `data-theme-hue` colors context and
group tokens in eight contrast-normalized hues; exempt/unnamed stay neutral.
Meter: over-cap links, snoozed count, or `1 session` / `M sessions`. Empty
states show `No plan yet` / `Today clear` with wake/unresolved details; a red
TODAY keeps its meter and says `No walkable tasks`. It hides while unready; budget/detail/theme changes repaint
without Tasks reload. Groups shed end-first; clicks run
`repeat-next-bracket-walk`. `t` attention (`walkMode` v9) shows exactly while
the TODAY badge is red, labeled `Today: 12/10 links · 2 over limit`.

Lane `w` uses `api.laneWalk` v2 counts, position, `Lanes clear` / `NEW/ROTTEN n` /
`No Pending…`, and red `n/cap` tokens that stay visible. `Lanes` acts like `]]`;
counts never filter. Any over-limit lane sends red attention (v5). The `n`
compass (`walkMode.links()` v7) paints skip-mark arms, context, and `]}`/`]n`
hints, shedding end-first; on tree notes the arms name parents. The rail docks
as the card's floor. The `b` panel shows `api.bankWalk` v1 snapshot scope
(`WAITING` amber while any row waits, otherwise calm `ALL`), planner day arms
(`[B` / `]B`), money only for the cursor row, and an account meter: `✓ balanced`
only when cached `bob bank list` balances every account, otherwise the worst
account's status. It hides when unset, indexing, loading, or mobile. When
`stagedFlagSummary().count > 0`, its hint slot shows `⚑ N marked · Alt+F flag`;
the `b` dot still follows `waiting > 0` alone.

[Attention](https://bobs-org.github.io/walks/) is a dot off its family and
letter ink on it (v6); Mac Capture mirrors it.

## Vim `gg` reveals the note header

Vim `gg` that lands on the note's first line also runs `zb`: the editor
scroller goes to `max(0, lineBottom - clientHeight)` so the header above line
1 (Bob card, inline title, or Properties) is visible. Bare `gg` and `1gg`
reveal; a counted `Ngg` that lands below line 1 keeps today's scroll. Visual
`Vgg` reveals with the selection intact; operator `dgg` / `ygg` / `cgg` keep
the stock landing, selection, register contents, and one jump-list entry.
Area/Project home cards and Ref Cards keep their body-start landing and request
the same reveal; `k`, Up, `G`, and Ctrl+O / Ctrl+I are unchanged. The mapping
is plugin-owned (`normal` and `visual` contexts), never in the vault vimrc.

## Marks and rendered blocks

Marks are display-only; session toggles restore source rendering:

- The freshness mark renders each canonical `[fresh:: YYYY-MM-DD]` stamp as a
  compact mark (`✓ today`, a draining lease ring with its age, `⟳ Nd` when due)
  in Live Preview and rendered views. An exact
  memo match or unanimous consensus drives the tone; otherwise the mark shows
  only the neutral lease, never a guessed due. In source-note Live Preview
  and Reading view, the freshness mark tooltip adds a per-rung tally line
  (`🥀 WIP 2 · Next 1 · last Nov 28 14:32 — <reason>`) from the task's Rotten
  Log; entries written before stamps show the date alone (`last Oct 16`).
  Tasks and Dataview query rows never show it.
- The blocked-reason mark paints canonical Blocked `[?]` `#task` checkboxes with
  the proven reason (`&`, project chevron, reply plane, P1–P4 digit, recurrence
  loop, hand-date `?`, or stale dashed `?`) across Live Preview, Reading view,
  embeds, hovers, and Dataview `TASK` rows (nested children stay independent).
  Mapping uses section text and `data-line` (or an own-text fallback without
  guessing); cached canonical text reuses only matching origin, status, and
  `data-line`. Query rows require a proven origin path (`code`/`pre` and Tasks
  rows stay excluded); Dataview recovers inline fields from Tasks cache, Live
  Preview attaches tooltips in `requestMeasure`, `prj`/`awaiting` fold exact
  pills, priority bars always show, and cursor/click or session toggles reveal
  source.
- The priority mark renders each canonical `[priority:: …]` field as one
  signal-bar glyph (4/3/2/1 filled bars for P1–P4, a solid `!` square for
  off-ladder `highest`) in Live Preview and rendered views. The glyph follows
  the stored Tasks value, never the ladder position; an unknown ladder omits
  P-labels instead of guessing. The bars always show, including on digit
  block-mark rows.
- The date mark renders each canonical `created`/`scheduled`/`completion`/
  `cancelled` field as a monochrome glyph plus a calendar label (`today`,
  `Fri`, `Oct 22`, or today's
  [minute](https://bobs-org.github.io/date-marks/#minutes) `19:15`) in Live
  Preview and rendered views, including Tasks results, and each canonical
  `[repeat:: …]` rule as a loop mark (`daily`, `monthly · 1st`). A
  requirement's
  [birth minute](https://bobs-org.github.io/date-marks/#requirement-marks)
  gets the `+` mark too. Malformed fields get a dashed repair flag; labels
  roll over at midnight.
- The stamp shorthand shows each dated note or log lead as its time
  today (`16:39`) or its day (`Dec 8`), with the datetime on
  hover ([contract](https://bobs-org.github.io/date-marks/#stamps)).
- On task lines, exact `#task` shows a teal hash. Adjacent `#task #ref`
  and `#task #prj` show a single teal book or target. Exact
  `#hide` shows a grey eye-off. Tasks query results hide `#task`.
- An exact `#agent` on a `#task` row shows a violet robot capsule labeled
  **agent** for [SASE dispatch](https://bobs-org.github.io/task-tag-marks/#agent-dispatch).
  It names the agent's machine (`@apollo`), as do
  [links to the task](agent-chips.md#task-link-agent-marks), and
  [what it waits for](agent-waits.md).
  Closed rows fade it. The Live Preview cursor reveals the raw tag;
  a Reading view click searches for `#agent`. **Toggle task
  tag marks** restores native tags. Retired `#agent_plan` and
  `#agent_research` are plain text.
- Requirements wear constant-width, owner-colored diamonds: hollow pending,
  filled met, faded moot/excluded, slashed dropped, arrow carried. Clicks teach;
  toggle restores checkboxes.
- Drawer trays: **Toggle task drawer marks** (default on) is display-only
  ([contract](https://bobs-org.github.io/task-drawers/)).
- **Toggle task anatomy marks** defaults on. Only notes keep dots.
  The answer, [warnings](https://bobs-org.github.io/task-anatomy/#warnings),
  logs, links and wires wear glyphs. Logs are quieter than
  drawers. A direct `sase` fence under a task gets one `< >` mark on its
  opener, bare or bulleted. The caret reveals the source.
  With [Bob SASE](bob-sase.md), its recipe card supplies the
  mark and reveals the block for editing. Ledger Tools marks
  duplicate and unfinished openers, but only a valid one names a machine:
  `sase @apollo` wears an `@apollo` pill in its hue, an unnamed armed task
  a dim `@athena`, and unknown names warn dashed. Nested examples stay
  ordinary code. See the [Agent Log](agent-log.md).
  Fenced content never creates
  [task rows](https://bobs-org.github.io/task-anatomy/).
- Explicit `[type:: NAME]` and legacy `[theme:: NAME]` fields show
  [`#TYPE`](#task-type-identity) in Live Preview, Reading view and Tasks
  or Dataview rows, even on closed tasks. The pill uses canonical spelling,
  normal text ink and 16% light or 24% dark tint. Unknown names get
  a neutral underline, duplicates and invalid fields a dashed repair mark.
  Only explicit task-line fields replace Dataview `type | NAME` chips.
  Page defaults, surrounding formatting, nested lists, source mode, code
  and prose stay intact. The Live Preview caret reveals the field. Click
  to edit it. Hover or focus looks up the reason in the original note
  (`Task type FIX · sase_blog suggests WRITE · Space t to change`).
  **Toggle task type marks** restores raw fields. **Toggle Pomodoro
  theme colors** controls color independently. Both default on.
- The root mark renders each explicit `[root:: NOTE]` / `(root:: NOTE)` task
  field as a hue-dot place mark in Live Preview, Reading view, and
  Tasks/Dataview rows. A root linked in the task text collapses
  to its dot; child notes that roll up show a dotted label, and invalid,
  missing, or duplicate fields keep a hollow repair mark. Clicking reveals
  the source field, Mod-click opens the named note, and **Toggle root marks**
  (default on) restores the raw field.
- [Task link marks](https://bobs-org.github.io/task-link-marks/) add a
  status ring to links to `#task` lines, and a diamond to links to
  [requirements](https://bobs-org.github.io/task-requirements/), in Live
  Preview and rendered views. Links to notes stay plain, as do links in code,
  `%%` comments and managed rows. **Toggle task link marks** hides both marks.
- [Task TODO marks](task-todo-marks.md) count unfinished TODOs;
  [answered questions](question-tasks.md) wear a pill.
- [Task link agent marks](agent-chips.md#task-link-agent-marks) add a
  robot with a state pip after links to tasks with an active agent: green
  when finished, red when failed. Click opens the Agent Card; **Toggle agent
  chips** hides them.
- The ledger echoes the In Progress half-ring and unblocked `🔓` glyphs with
  a compact `🔑 N` after today's eligible Task Links when closing the linked
  task would free N open tasks; its tooltip lists them and their waiting
  dependents. Contract: [Frees marks](https://bobs-org.github.io/frees-marks/).
- A quiet `⏭ N` after today's last planned Task Link in a sub-project counts
  the tasks its close would offer
  ([Keep-moving marks](https://bobs-org.github.io/keep-moving-marks/)).
- The off-clock link chip renders the shared dashed `timer-off` `off` chip
  after ledger Task Links whose task resolves off-clock, tagged or inherited,
  in Live Preview and Reading view. Closed ledger entries and past daily notes
  keep the task's current clock; prose links keep their status ring. Contract: [Off-clock link chips](https://bobs-org.github.io/off-clock-link-chips/).
- A Task Link that points at one of the same daily note's Event Tasks wears
  that event's time pill beside the link in Live Preview and Reading view:
  the meeting span, past/running/future state, MEET hue, off-clock dash, and
  buffer wings, display-only. Contract:
  [Event link times](https://bobs-org.github.io/event-link-times/).

The plugin renders live TODAY/REVIEW/WIP/NEXT/READY badges, CROWDED, the
`bob-ready-notes` ranked-bar block, and `## Tasks` heading chips.
Pomodoro home chips name linked tasks' root parents with area hues and
tooltips, and show recorded minutes for off-clock sessions. The display-only
🍅 Today mark identifies open tasks linked under today's Pomodoros and jumps
to the Task Link.
Behavior and hues: [Task types](https://bobs-org.github.io/task-types/).

The **Day strip** is a read-only Stats receipt above `bob-plan` badges on
canonical daily notes (or `bob-day-stats` fences, optionally `day: YYYY-MM-DD`):
uppercase facts (`WORKED` green, counted `GAPS` red, `◦ N noted`), shared day
ribbon, root-parent legend/bar, and type legend/bar from Bob's Stats report. A
device-saved switch cycles both bars → root parents → types across all daily
notes. Closed reviews show ✓/✕/In Progress; roots fall back to areas on older
Bob; positive off-clock time links `◌ +<display> off-clock` to Stats (Off-clock
lens); today adds `┄ +<open> open` under GAPS.

The ribbon paints one `day_span`: session beads, dashed off-clock beads, neutral gap hairlines (`labelled` only), open-gap thread to now, running bead at now. Noted gaps wear a hollow ring (`◦`); the tooltip carries `· ◦ <text>`. No span, or older bob, means no ribbon. Hover shows Gap Time; gap clicks copy `x=~HHMM` or open the card (`n`/Alt+Click), sessions open lines, blank opens Stats. Left/Right walk, Enter acts, `◆` rows jump to lines. A 60-second clock advances the live edge. `Toggle Day ribbon` and `stats.day_ribbon` (default true) hide the ribbon while leaving GAPS available.

Period strips share those inks. Strips add When: aligned week ribbons and
clipped period spans. Week rows inherit the compact rings and append
`◦ N of M` when any gap is noted. The per-device view is separate; live weeks share its
timer. Navigation opens days/ranges;
Alt+Enter opens Stats with `gaps` focused. Older Bob falls back to
supported charts.

Week `bob-period-parts` Days Summary shows each day's `**Headline:**` instead of mostly shares. Text wraps to two lines; hover shows the full text. Planned future headlines stay faint. Day columns include headlines in their strip tooltips. Older bob keeps mostly shares and omits headline tooltip text.

`DEPENDS ON` lines render as live dependency chips plus generated `BLOCKS` rows
with live dependents, last-blocker 🔑 badges, stale-entry styling, and `frees
N` summaries. Blocked chips draw the target's miniature block mark and reason
line. Toggling blocked-reason marks off restores the plain `?` immediately
through CSS; Reading-view chip tooltips keep reason text until the view
re-renders. Chips render in Live Preview and Reading view on owned Depends-On
rows only, with a session toggle; `waiting on N` counts open prerequisites
only. Open BLOCKS rows add ＋ to open the reverse Blocks stage and hover × to
remove a dependent. The Stats `bob-stats` block renders a report-driven Worked ·
Off-clock · Total clock control above the window bars (one checked native radio
per `report.clock.options`, arrows wrap and select, `Space` activates, `c`
cycles from the dash surface, remembered per device; clockless or no-adoption
reports hide the control and stay on Worked without erasing the saved
preference), then two window time bars above the tiles splitting the selected
window's minutes by root parent and task type, then the Root parents panel with
Root parents and Types views, area groups with sub-project disclosure, bucket
fix-it copy, and session drill-down, plus task counts; the Types view wears each
type's hue on its bars, with exempt and grey-area types and `other` in gray.
Off-clock time renders as dashed outlines in the item's hue across tiles, focus
charts, window lanes, and time breakdowns; under Total, a solid worked span ends
in a dashed off-clock tail and off-clock sessions get a dashed edge. Total sums
session minutes, so overlapping sessions count twice; neither occupied nor free
time. **Gaps**/**Coverage** draws span bars and a Gap family with ranked day gaps, note text, `Add`/`Edit note`, copy fill, buckets, heatmap, and Where-the-gaps-went list. Values: [Bob Stats page](https://bobs-org.github.io/stats/). The `★` type
line of the plan block renders the same pills. The read-only
`bob-reading-board` shows Reading / Next / Ready / Snoozed lanes from
`bob ref list` JSON. `bob` supplies wake dates and waiting-on reasons. Cards offer the
Highlights PDF hand-off; meeting refs (`ref_type: meetings`) use `🤝 Meeting`.

`🪢 **LINKS:**` and `🪢 **LINKED FROM:**` rows are relation metadata. Their
wikilinks are excluded from the live plan Task Link count. Both rows render as
live relation chips in Live Preview and Reading view from the relation index,
never the stored mirror: label pills with arrows, inverse phrases on
LINKED FROM, dashed stale and broken chips, `✓×N` collapse for three or more
closed chips, and ＋ / hover × through nav `api.relations` v1 when present.
The shared `toggle-dependency-chips` command covers both rows. See
[Task relations](task-relations.md).

## Freshness, review, and readiness

Freshness comes from `[fresh:: YYYY-MM-DD]` / `[refresh:: N]` /
`[keeps:: N]` stamps: a review walk (PRE, GMAIL, NEW, PROJECTS, REVIEW, REF,
PENDING, NEXT, RECURRING, TICKLER, ROTTEN, POST), daily lane review,
checklist tiers, project reminders, freshness-gated READY, NEW/ROTTEN review
models and chips, queue, counts, lints, and status bar. `freshness.decay`
carries per-rung allowances (`pending_keeps` for WIP, `next_keeps` for Next,
`ready_keeps` for Ready and every P-level, each 0–999 or `false`, else `keeps`).
`decide` is true on due Ready rows and on due PENDING and NEXT rows at their rung
limit. Keep pips always render; the leaf and `Alt+F to decide` need decay
on and navigation's decay card, and due lane rows its rung-aware version (3+).
READY counts gate on the read-time bucket, keeping NEW and ROTTEN review out.

PRE/POST sort by stage; other groups keep a note's rows together, in place for
the day. Staged POST says `Ctrl+Enter done · ]s skip`; unstaged,
`Ctrl+Enter done · closes the review`.

GMAIL, REVIEW, and REF only regroup due rows. GMAIL takes email tasks, WIP and
Next ones only for a newer reply. REVIEW takes WIP tasks whose
[agent](agent-walk.md) waits on you, and REF the other reading tasks (`#ref` or
`^ref`). The footer says why: `bob-cli-16i · failed · 2h`, `in WIP · confirmed
yesterday`. Keys, marks and `decide` follow each row's own group, where it stays
while mail or agent cannot be read. News regroups mid-walk, also on mobile.

Other plugins write `fresh` and `keeps` only through the [shared
stampers](../../develop/plugins/plugin-apis.md).

`noteReady` backs the read-only per-note Ready cap: each
area/project note's Ready lane against `plan.max_ready_per_note` (default 5),
with per-note `ready_cap` overrides and crowded/full/room states.

## Keep inbox indicator

The desktop status bar shows a `bob-keep-inbox` item beside the review
footer: a gold bulb pill counting what a default `bob gkeep pull` would take,
a chevron connector, and an inbox-tray count of open top-level tasks in the
inbox tree (`inbox.md` and every area note below it via `parent`, e.g.
`mac_inbox.md` and `gkeep_inbox.md`; project and untyped notes do not count).
The Keep segment follows bob's Keep indicator rule, pinned to the K1–K14
vectors in bob-cli `docs/gkeep.md`.
Segments, and the item itself, appear only while above zero.
The bulb is gold when fresh, dashed when last-known; it hides when its count
is unknown or Keep is unverified. After sign-in expires, a dashed
`lightbulb-off` pill still shows; the item also hides while unconfigured or
before the first read.

Keep counts come from `bob gkeep status`; inbox counts recompute from the
Tasks cache on `cache-update`, waiting for Tasks readiness without touching
vault files or credentials. Background `bob gkeep status -r` runs after layout
load, on focus/visibility/online, and at `next_check_at` only while Obsidian is
visible, focused, and active within 10 minutes (idle re-reads cache every 10s,
or 10m when unconfigured).

Clicking a fresh bulb previews `gkeep pull` in Command Mode; stale bulbs check
now, and expired auth opens `gkeep doctor`. **Check Google Keep now** works
even when hidden; right-click offers check, preview, open `gkeep_inbox.md`,
setup check, or hide until restart (**Toggle Keep inbox indicator**). Unattended
checks cap at 30-minute intervals and 48/day (`gkeep.check_interval: off`
disables auto-checks).

Hovering the inbox lists each note's open count. Clicking the inbox opens the
note with the most open tasks (then earliest path) at its first open top-level
task; a missing note shows a Notice and never creates the file. Turning off
the session toggle stops automatic and manual `-r` requests until next Obsidian
restart.

## Gmail task indicator

`bob-gmail-tasks` sits before the Keep item: a sealed envelope counts new or
replied email tasks, an opened one those due again. Click to step through them.
Rules and actions: "Gmail task indicator" in the [mail link marks
contract](../../mail-link-marks.md).

## Machine capacity

Free agent room, far right: [Machine capacity](machine-capacity.md).

## Session toggles

Every `Toggle …` command above is session-only (default on), restoring
unmarked rendering. The jump and open commands (`Jump to
current Pomodoro line` on `Ctrl+9`, `Go to today's Task Link`, `Open today's
daily note`, `Open Stats`, `Open Reading Board`) are the only ones with
lasting effects.

`Toggle Day stats` hides or restores the automatic Day strip, never an explicit
`bob-day-stats` fence.

`Toggle Day ribbon` hides or restores the shared day ribbon, leaving GAPS
available. See `stats.day_ribbon` in bob-cli
`docs/reference/configuration.md` (default on).

`Toggle Task Link frees marks` and `Toggle Task Link keep-moving marks` hide
or restore today's `🔑 N` and `⏭ N` ledger echoes, vault-untouched.

`Toggle Task Link off-clock chips` hides or restores the dashed `off` chip after
ledger Task Links whose task resolves off-clock, independent of calendar
event painting; it marks closed rows and past daily notes too.

`Toggle Task Link event times` hides or restores the Event time pill beside
ledger Task Links pointing at one of the note's Event Tasks, in Live
Preview and Reading view. The pill reuses calendar Event painting, so that
toggle must also be on.

`Toggle blocked-reason marks` controls the display-only marks on canonical
Blocked `#task` rows. Live Preview reads the editor's current text, keeps
checkboxes native, and attaches the reason tooltip on hover. Reading view,
embeds, hover previews, and Dataview `TASK` rows reuse the same classifier in
place, with the reason tooltip on each row's checkbox; nested children stay
independent, and turning the toggle off restores prior `aria-label` /
`data-tooltip-position` values. Cache updates, ladder changes, local midnight,
and returning to the app refresh visible marks both ways; off restores the
ordinary `?` box.

`Cycle Day stats bars` cycles the Day strip bars (both bars → root parents only
→ types only) on every Day strip, with a Notice naming the new
view. Period strips keep their own chart view; it works with no Day strip on
screen.

## Calendar Events

For auto-sync, event painting, and clock behavior, see
[Calendar Events](calendar-events.md).

## Period Notes

Inert until period notes exist (`all_time.md` beside `vault.root_file`, default
`root.md`); without them, nothing spawns and **Open this week's note** names
`bob periods migrate`. Once adopted, Ledger Tools runs `bob periods ensure -q
-f json` (15 s timeout) on daily-note creation, once per local day after
layout loads, and on the first tick after local midnight, so the week →
quarter → year → all_time tree exists. Bob remains the only writer.

An older bob without `periods` warns once per session. A `lock_busy` run
retries once after 60 seconds; any other failure shows at most one Notice per
local day: `Period notes could not be created — <message>`.

**Open this week's note** opens `GGGG/GGGG-Www.md` for the current week,
ensuring first when missing.

A clicked dangling period link is filled by `bob periods ensure -d <first
day>`; `api.periodNotes` v2 lets bob-navigation-hotkeys do the same.

Agent instruction callouts (`> [!agent]- ...`) render as one folded line
with a small muted title.

## Command-mode run refresh

When Bob Command Mode is enabled, this plugin listens for its
`bob-command-mode:run-finished` workspace event and refreshes the caches a
finished run invalidates: type catalog, relation labels and relation index,
stats data, Reading Board, and plan, freshness, and Today views. Tags this
plugin does not own are ignored.

## Task type identity

Explicit `[type:: NAME]` (and legacy `[theme:: NAME]`) fields render as a
colored `#TYPE` in the `#task` slot, folded with no trailing pill on the
task line. Inherited types stay a plain hash whose tooltip names the type,
until **Toggle inherited task types** is on. A live Task Link disagreeing with
its task's effective type (explicit or inherited) gets a dashed `#TYPE` prefix
in today's ledger. Day strip and Stats say **Time by type** / **Types**; JSON
still uses the `theme` dimension. Exempt types such as PLAN, and grey-area
types, have no hue: their `#TYPE` uses muted ink (`--bob-type-ink-muted`).

## Task settle provider

See [`taskSettle` v1](https://bobs-org.github.io/develop/plugins/task-settle/) for the settle, apply, and pending API. Closed notes that a consumer writes through `vault.modify` or `vault.process` call `settleNote`, storing the returned contents in that same write. Block ID Prompt's `Ctrl+Shift+Enter` target updates do this. Ledger Tools itself has no target-task status writers; Pomodoro close lives in Task Status Cycler.

## Catalog cabinets

Area and Project cards host Areas, Projects, Notebooks, and Albums
[cabinets](cabinets.md) above the Properties cabinet. Each paints Bob's live
report — state markers, task and Today chips, empty and blocked-reason rows —
with **↻ sync** repairing a missing or damaged catalog and **＋ project**
copying the `@<host>^` capture starter. Sync writes through Bob; the starter
is clipboard-only. A failed refresh keeps the last good rows; row
links open the note. Unexpected workspace scroll resets to zero and logs a
diagnostic. The stored callouts stay in the note, showing in Source mode and
every fail-open context.

## Gmail open hint

`⌘↵ Gmail` (`M-↵` elsewhere) marks the line's Gmail target — a `[[mail/…]]`
link, Gmail Task child, or one link-only Task Link hop — needing the
mail-link-marks toggle and bob-mail's live open API in Live Preview. Embeds,
struck links, and unresolved hops stay quiet.

## Gap Note card

`api.gapNotes` v3 opens an offered gap or explicit date and pin, filling the
shared ribbon and prompt from bob. Entry points include daily-note rows, Alt+G,
Day Strip, Stats Dash, and gap ghosts; Esc backs out. [Gap Notes](https://bobs-org.github.io/gap-notes/).
Card APIs: [Took](../../develop/plugins/plugin-apis.md#took-card-v1), [Answer](../../develop/plugins/plugin-apis.md#answer-card-v2).

`api.projectLifecycle` delegates to bob.

## Gap Note prompts

After a Ctrl+Enter close, task-status-cycler asks `offerForLine` for the closed row; a late-close tail opens the card. A range-writing start expansion does the same for the started row, returning the caret on skip. Desktop, today's note only; silent on older bob. Skips remember `{key: minutes}` per session; re-prompt after a full threshold of growth.

## Gaps section paint

Live Preview/Reading paint `## Gaps` with ring bullets, quiet pins, Bob's extents, and minute-advanced open-tail pills. Needs-note rows get warning tone; stale rows show muted reasons. Bob supplies heading and Day Strip counts. Pin mismatches hide pills/ghosts/summary. Unnoted settled threshold gaps get card ghosts; today's live tail shows unflagged `open`. Paint never writes; refresh debounces off keystrokes. Older Bob or disabled tracking keeps ghosts.

## Gmail archive receipts

Closed Gmail tasks may show `⤓ archived <day>` chips when linked mail notes
have active Bob receipts; the cached offline snapshot keeps row rendering
local, and **Toggle mail link marks** hides these chips with reply badges. Daily
Gmail sync can report `recent_archive`. Identity, placement, cache,
and notice contracts live in [bob-cli's mail link marks
guide](../../mail-link-marks.md).

## Settings

Both default on:

**Notebook chips** controls catalog counts, age, summary/sync, and
child chips in fallback headers; ancestry links, catalogs, and automatic sync
stay on.

[**Sync agent tasks after edits**](agent-task-changes.md#early-sync).

## Related

- [Plan](https://bobs-org.github.io/plan/)
- [Agent chips](agent-chips.md)
- [Freshness](https://bobs-org.github.io/freshness/)
- [Walk attention](https://bobs-org.github.io/walks/)
- [Task dependencies](https://bobs-org.github.io/task-dependencies/)
- [Task tag marks](https://bobs-org.github.io/task-tag-marks/)
- [Date marks](https://bobs-org.github.io/date-marks/)
- [Today marks](https://bobs-org.github.io/today-marks/)
- [Dashboard](https://bobs-org.github.io/dashboard/)
- [Stats](https://bobs-org.github.io/stats/)
- [Pomodoro homes](https://bobs-org.github.io/pomodoro-homes/)
- [Bob Navigation Hotkeys](bob-navigation-hotkeys.md)
- [Cross-plugin APIs](https://bobs-org.github.io/develop/plugins/plugin-apis/)
