---
title: "Task Card"
description: "Reference for the Task Card's property controls, previews, and scheduling input."
---

The Task Card is the property-editing surface opened by
`Space` in Vim normal mode (command
`bob-navigation-hotkeys:set-bullet-property`, with no default hotkey). It has no plugin
setting or activation date. It opens for the task under the cursor, a
dedicated Task Link's target, or a counted batch. On a requirement line it
opens the owning task's card, including a carried `[>]` stub.

`Alt+P` (command `bob-navigation-hotkeys:roll-by-recommendation`) applies the
Task Card's recommended roll, decay, or confirmed cancel in one key,
or sets P1 on a task with no priority.

`Ctrl+Shift+B` (command
`bob-navigation-hotkeys:task-card-depends-on`) opens the Depends-On
stage. `Ctrl+Shift+Alt+B` (command
`bob-navigation-hotkeys:task-card-blocks`) opens the reverse Blocks
stage. Both support counted targets. When either gesture would append a
`^block-id` to an existing task, the New block ID stage opens pre-filled
with that mint; ↵ writes it in the same transaction and Esc cancels
with nothing written. On a Depends-On or BLOCKS line, these
chords open the owning task's stage directly; `Space` on a
BLOCKS line does the same. In the reverse stage, Enter toggles whether the
selected dependent waits on the source task.

`Ctrl+Shift+L` (command
`bob-navigation-hotkeys:task-card-links`) opens Links to for the task
under the cursor or a dedicated Task Link's linked task, opening its note
first. `Ctrl+Shift+Alt+L` (command
`bob-navigation-hotkeys:task-card-linked-from`) opens Linked from. Appending a
missing `^block-id` for the LINKED FROM mirror opens the same New block ID
stage. See
[Task relations](task-relations.md). On either relation line,
`Space`, `Ctrl+Shift+L`, and `Ctrl+Shift+Alt+L` open that task's
matching stage directly. On a Depends-On or BLOCKS line, the L chords open
the owning task's Links or Linked-from stage.

[`Ctrl+Shift+A`](task-card-agent-runs.md#agent-key) opens the task's agent.

Each of the four stages shows the other relationship on eligible rows with
trailing tie pills. On an empty filter, cross-tied rows move into a named band
between CURRENT and RESULTS. A `⇄` row badge marks an Enter action that will
convert the existing tie; Depends on also shows the selected row's status and
Pomodoro consequences below the list. Depends-on copy follows the owner's
status, open prerequisites, lane, and live Today link. Guarded cycle rows show
a reversing chord only when the reverse plan is valid; footer chord hints omit
guarded and stale changes and refresh as the selection moves. See
[Task relations](task-relations.md) for the pill, band, subtitle, and
consequence copy.

## Card gestures

| Gesture | Outcome |
| --- | --- |
| `1`–`4` | Set that configured priority level and its frozen displayed date; extra configured levels receive unique digits through `9`. |
| `0` | Clear priority to implicit P0 and keep the scheduled date. |
| `Ctrl+Enter` | Apply the cached recommendation (with a `Cmd+Enter` alias). |
| `Alt+P` | Apply the cached recommendation; it aliases Ctrl+Enter. On a task with no priority it sets P1. |
| `Ctrl+R` | Regenerate the recommendation and priority previews without writing; in the relation-label stage, open rename mode for the selected existing label. |
| `Enter` | Open the selected action; Schedule is the default. The Schedule stage preselects Tomorrow (or the pinned priority roll when the task has a priority), so `Enter Enter` picks Tomorrow before the usual reason review. |
| `b` | Open Blocked by (Depends on). |
| `⇧B` | Open Blocks (reverse Depends on). |
| `l` | Open Links to (task relations); in its filter, `~` flips direction. |
| `⇧L` | Open Linked from (task relations); in its filter, `~` flips direction. |
| `⌃B` / `⌃⇧B` / `⌃L` / `⌃⇧L` | In any of the four relationship stages, set the highlighted pair's tie: wait on it, make it wait, plain link out, or plain link in. Chords are desired-state commands through `applyTieChange`; a second press never flips the state back. Ctrl only, never Meta; repeat and IME events are ignored. |
| `f` | Open Review every (Refresh). |
| `t` | Open Type; `Enter` on the Type row opens the same stage. Live typing expands claimed accelerators (`c` → CHORE, `l` → CLEAN) and unique configured-type prefixes, rewriting the filter to the canonical name with a one-key Backspace peel. `#l` is the same as `l`. Underlined pill letters mark shortcuts. Use default stays first on an empty filter (`Use default · BUILD from dev`, `Use default · CHORE default type`), then Today, Recent, and a validated New type when the vault has no configured `types:` vocabulary. Configured vaults never offer an unconfigured New type. Any configured type is choosable, including PLAN and other exempt types. Type rows use Bob's reported hue in a tinted pill with a swatch; uncolored types (exempt or unconfigured), such as PLAN, are grey. The inherited type's row is marked Default. Paste and mid-caret edits rank literally without expanding. A consequence line under the selected row states the live-link outcome before Enter (`link moves FIX → BUILD`, `running FIX becomes BUILD`, `FIX placeholder becomes BUILD`, `new BUILD Pomodoro below FIX`, `no live link · ledger unchanged`, `already under BUILD`, or, for a counted/Task Link batch, `2 live links relocate` / `all live links already match`). Enter, Ctrl+Enter, and Cmd+Enter commit; typing never writes. `q` types in the Type filter; Escape and `Ctrl+[` close without writing. |
| `g` | Open Tags; `Enter` on the Tags row opens the same stage. The stage toggles the `%o:` catalog on the card's tasks with one `Enter` commit. See Tags. |
| `a` | Open [Agent](#agent) to pick a recipe and launch an agent on the task, change or take back a request, or see how its agent is doing. Requires `agent_card.delegate: true`. |
| `z` | Open the Snooze Card for the card's task, or for every target of a counted or Task Link batch. Ineligible targets are skipped. Schedule stays the default selected row. |
| `r` | Open Repeat for one open task: presets (daily, weekdays, weekly on today's weekday, monthly on today's date, yearly) plus free shorthand or full Tasks English with a live next-three preview. A `when done` row flips the toggle for preset rows; `Enter` writes `[repeat:: …]` (and `[scheduled::]` as the first run on an undated task). `Ctrl+D` stops repeating: the rule goes, the task stays a one-off, and a Schedule Log entry records it. An overdue fixed-cadence row offers Skip missed runs, which shifts the dates with `firstOnOrAfter(today)` and logs the skipped dates without cancelled rows. `q` types in the rule field; Escape and `Ctrl+[` keep the rule. Counted and Task Link batches stay disabled. |
| `x` | Open the cancel-reason stage; the key alone never cancels. On a single open recurring task, `x` opens **Skip or stop**: Skip this occurrence is the default (Enter) and Stop repeating is an explicit choice; both take an optional reason and go through `commitClose`. `q` types in the reason field; Escape and `Ctrl+[` keep repeating. A counted or Task Link batch that includes a recurring row stays disabled and names `Space x`. The written Cancel Log entry uses the local write stamp (`YYYY-MM-DD HH:MM`); `[cancelled::]` stays a date. When an agent still works on the task, a line under the title says [which one stops](agent-stops.md): `Also stops 🤖 sase-249 · running 12m`. On a lone `^prj`, the stage is **Cancel project**: it shows bob's cascade preview and how many agents stop with it, needs a second ↵ when the cascade crosses sub-project notes or takes more than 15 open tasks, applies through `bob projects cancel`, and the notice offers guarded Undo. Other nav `^prj` cancels keep their JS write then settle; without bob, today's JS path runs and open tasks follow on the next projects sync. |
| `Alt+N` | Commit to Next or release to Ready. |
| `Ctrl+D` | Delete the selected property; Schedule is selected by default. On Type, clear to Use default through the same relocate path (field clearing only, never Recent hide; type need not be in the configured property list). On Tags, stage removal of every present editable tag. On Links to, clear all outgoing relations (a cleared source that still mentions the target keeps a `(💬 mentions)` entry); Linked from is generated and refuses clearing. In the relation-label stage, hide or unhide the selected label; row zero toggles one-off instead. While a new label is being named, use it once without a description. |
| `Ctrl+H` | In the relation-label stage, show or hide the Hidden section. |
| Backspace on an empty field or Back | Return to the card without writing. |
| Escape, `q`, `Q` | Close and discard uncommitted state. `q` does not close while a text field is focused. In a reason field, Escape first closes an open LINK band, then restores a recalled draft. |
| `Ctrl+[` | Close the card or a stage it opened, including a focused date, reason, or Work summary field. In a reason field, it first backs out like Escape. |

A resolving edit on a row just landed on by the review walk advances that
walk once. Every card gesture that writes closes the card. For a Next or
Pending task, choosing a priority level or recommendation first opens the
Schedule task Work summary stage.

## One-key roll

| Situation | Alt+P behavior |
| --- | --- |
| A roll or decay is available | Writes through the Ctrl+Enter path without showing the card, then shows the usual priority notice. |
| A Next or Pending task needs a Work summary | Shows the summary stage; Enter, blank Enter, or a second Alt+P submits. |
| The recommendation is cancel | Shows the danger banner without writing. A second Alt+P or Ctrl+Enter cancels; Escape keeps the task. |
| The task has no priority (implicit P0) | Sets the first configured level (P1) and a date in its window through the Ctrl+Enter path, as if `1` were pressed. The Schedule Log reads `P0 → P1`. |
| Pressed while the review walk is still settling after an answer | Shows _Review walk still settling — press Alt+P again_ and writes nothing. |
| No recommendation is available | Shows the card and a notice without writing. |
| The task is in an inbox | Opens the route prompt before writing; backing out returns to the visible card. |
| A counted batch or Task Link batch includes a cancel | Waits on the card for confirmation before changing any target. |
| The cursor is on a Depends-On, BLOCKS, LINKS, or LINKED FROM line | Applies the recommendation to the owning task. |
| The cursor is on a requirement line | Refuses with the lane copy and writes nothing. |

## Scope and previews

The header shows the cleaned task text, note, lane, priority, schedule,
dependency counts, and review interval, plus a Type line (`Type [X] this
task`, `Type [X] from note`, `Type none · t to set`) with catalog spelling,
declaring-note hue dot, and unknown/repair/mixed signals with tooltips; color
is never the only signal. Below it, a Tags line shows the present catalog
tags as hue pills (`Tags #agent #off`, `Tags none · g to add`) with the
same pill treatment. Batch cards name their scope and mixed values and
never imply a value or default applies to all targets when it differs.
Counted sessions identify their N+1-item scope and mixed values. Task Links
show `via Task Link` and name their target notes. Each priority level shows
its exact ISO date; batches show a date span and per-target details.

The task lists here also find a task by [its agent](https://bobs-org.github.io/agents/#find-task).

The lane chip reads READY, NEXT, PENDING, or BLOCKED. An In Progress task whose
agent waits on you reads REVIEW, in the blue of its
[badge](agent-walk.md#the-review-lane). Without a Bob Ledger Tools that has that
lane, it reads PENDING.

For a single Blocked target, the header's BLOCKED lane chip carries the
shared blocked-reason miniature (through the bob-ledger-tools
`api.blockMarks` v1 namespace) with the tooltip words on hover, and a
compact reason list below the chips names every reason, winner first, in
`after <text>` (one line per open prerequisite, up to 3, then `+N more`),
`via project <stem>`, `awaiting reply from <who> · nudge <short date> ·
<relative>` (the hollow paper plane of a `bob gmail sync` hold), and
`until <short date> · <relative>` words. Each
P1–P4 level also shows a decorative hollow digit box beside its signal
bars, teaching which checkbox digit that priority earns. Counted batches
with mixed marks keep today's plain BLOCKED chip. Without the ledger api
the card looks exactly as it does today. This card is the touch and mobile
path, where hover tooltips do not exist.

A type edit writes the `[type:: ...]` field through the Ledger Tools setters
with guarded identity and a revalidated default, then relocates the task's
live Task Link (D8, `running_retype = absorb`) as a checked ledger step that
reuses the Pomodoro bullet-move subtree primitive and the existing
placeholder-cleanup rule. Live filter expansion is a preview: the vault and
editor stay unchanged until Enter (or Ctrl+D to Use default). Selecting Use
default always clears (including invalid, duplicate, and none defaults),
selecting the inherited type also clears, and any single configured type —
including PLAN and other exempt types — is choosable with catalog spelling.
On a task with no override, choosing its inherited type writes nothing; the
notice names the type and its declaring area or project note (for example,
`WRITE is already inherited from area note job; nothing was written`). Closed
tasks keep their history. Type edits leave status, ID, route, freshness,
schedule, Work Log, and the review walk untouched. Backlog tasks without a live
link gain no Today membership, and uncapped types never block the update. A
partial ledger failure after a durable field write shows
`Type BUILD set · link not moved — Ctrl+Shift+M to move it` and leaves the
`type_mismatch` lint and ledger mark to show the drift.
`Back`, `Escape`, and `Ctrl+[` write nothing. `q` types in the Type filter.

Choosing the same priority level again is deliberate: selecting `2`
on a P2 task resets its roll streak. Unbound letters, `/`, and
digits that do not map to a configured priority level do nothing. Custom
list properties stay in More; choosing one opens its value stage.

## Scheduling input

The Schedule stage's presets start at Tomorrow, which is preselected, and
there is no Today preset. Today is still reachable by typing `0` or its ISO
date. The date field accepts a bare day count (`0` means today and
`1` means tomorrow), unsigned relative values with `d`,
`w`, or `m`, weekday names `mon` through
`sun` for the next occurrence strictly after today, ISO dates,
`M/D`, `M-D`, `+Nd`, `+Nw`,
`+Nm`, and the existing presets.

The preview shows the weekday, ISO date, relative distance, and year when a
date crosses a year boundary. Text after a complete date token becomes an
inline reason, such as `3 waiting on API`. `Shift+Enter`
skips the reason by using the blank-reason rule, but does not skip an
applicable Work summary. Otherwise, one combined Reason and Work summary
review appears. Invalid, negative, overflowing, or ambiguous input never
writes. Other date properties opened from More use the strict parser: ISO,
`M/D`, `M-D`, `+Nd/w/m`, and presets, and those properties keep the Today preset.

A blank reason records `🤷 no reason given` only when the target
already has a Schedule Log. A blank Work summary writes no Work Log. Priority
picks keep their deterministic 🎲 reason and offer a Work summary only for
an eligible Next or Pending target. Schedule Log entries put the local write
stamp (`YYYY-MM-DD HH:MM`) before the date transition.

## Links in reasons

Typing `[[` opens the **LINK** band in the Cancel reason, Release summary,
Work summary, and schedule review Reason and Work summary fields. In the
Schedule stage, it opens only in the inline reason after a complete date
token, as in `3 waiting on [[api`. The date token and preset filters stay
literal. The band uses the keys in
[Wikilink completion in prompts](bob-navigation-hotkeys.md#wikilink-completion-in-prompts).
While it is open, Enter, Tab, Shift+Enter, and Ctrl+Enter insert the
selected link and never commit. Same-note `[[#…` links resolve against the
task's note. For a Task Link, that is the linked task's note, or no note
when the targets span notes. With the band closed, every key keeps its
usual stage behavior.

`((` works in the same fields and opens the tasks mode (see
[Task links in prompts](block-id-prompt.md#task-links-in-prompts)). The
card's own task shows there but is disabled (`this prompt`), so a reason never
links to, or names, the task it is about to change.

## Links stage and closing labels

The `l` Links to and `⇧L` Linked from stages list configured cancel labels with
`⊘ cancels` and complete labels with `✓ completes`, including typed rows and
labels with no previous use. Cancel previews dim the source as `⊘ {S}`; complete
previews dim it as `✓ {S}`, with the note stem when the source is remote. The
consequence strip names the source and its close effects (`unblocks dependents ·
offers successors` on a complete, plus `takes its N open tasks with it` on a
cancelled `^prj` source; complete-label copy still says the open tasks stay open).
A cancel also names the [agents it stops](agent-stops.md). Return reads `↵ link & cancel`, `↵ link & complete`, or `↵ link & close`
when the selection mixes both. Recurring sources and an old Task Status Cycler
(`api.version` below 3) disable complete rows. A counted commit that would close
two or more sources first shows `⊘ Cancels {N} tasks — ↵ again to confirm`,
`✓ Completes {N} tasks — ↵ again to confirm`, or
`Closes {N} tasks · ✓ {a} · ⊘ {b} — ↵ again to confirm`; a second Return
commits, while Escape or changing the query or selection disarms it. On a ⇄ row, ↵ releases the dependency in two presses: the first press arms an amber `⚠ Removes the dependency · "X" becomes Ready — ↵ again · esc keeps it` banner with an `↵ again to confirm` footer, and the second press commits; moving the selection, editing the query, pressing Esc, or entering a stage disarms it. While a dependency ties the pair, the relation-label stage disables the "Plain link (no relation)" row and any relabel-to-empty with `A dependency ties them · ⌃L makes it a plain link`.

Every label row shows its meaning on a second line, and Return on a new label
first asks what it means, before any confirmation (see
[Naming a new label](task-relations.md#naming-a-new-label)).

A cancel or complete mapping may set `dependents: move`. Those rows add
`⛓ moves dependents`, estimate incoming dependents, and — when someone would
move — commit through `bob task relate` on desktop with re-confirmation,
explicit successor picks, and guarded Undo relate. Verified-zero candidates
keep the ordinary JS close. While a moving close runs, the consequence strip says
`⛓ checking with bob…` during preview and `⛓ moving dependents…` during apply; the
Return hint reads `working…`. Inverse labels explain that they never cancel or complete and point to `⇧L` or
`l` with the closing label. A hand edit of a closing label into LINKS does not
close its source. Unlinking or relabelling a cancel edge away does not reopen
the source (`⊘ Stays Cancelled · reopen with Alt+]`); the same for a complete
edge says `stays Done · reopen with Alt+[`. See
[Task relations](task-relations.md) for the complete contract.

## Snooze

`z` opens the same Snooze Card as `Alt+Z` for the card's task, or for every
target of a counted or Task Link batch. Ineligible targets are skipped and
listed on the card; when none remain eligible the first refusal is shown.
The card needs the navigation runtime and the
ledger facts provider; without a compatible provider it refuses with a
meaningful reason. Successful snooze, retime, and unsnooze compose into the
runtime's guarded transactions: the daily note's whole snooze undoes with
one `Ctrl+Z`; cross-note task and daily edits undo per editor. A counted or
Task Link batch is one gesture, so it advances the review walk at most once.
Cancellation
writes nothing and never advances the review walk. The `z` row remains
available when Alt+Z conflicts with a configured hotkey, plugin default, or
vimrc mapping. On a dedicated Task Link (live, woken, or struck
history), `z` resolves the link exactly as `Alt+Z` does; a live link and its
notes move into today's Snoozed row, and the footer names the Pomodoro entry
it leaves. Re-snoozing a woken task replaces its struck Snoozed row with a
new active row. Snoozing from a closed ledger history link leaves that closed
Pomodoro's link untouched.

## Tags

`g` stages tag toggles from the same closed catalog `%o:` writes, then one
`Enter` commits them as one guarded write per note with one undo and one
notice (`🏷 #agent added · #hide removed`; batches name their
skips). Rows stay in catalog order with state wells (`☐`/`☑` ungrouped,
`○`/`◉` grouped, `◐` mixed, `⊘` disabled with its reason), hue pills that
always show their `#` text, muted descriptions, and annotations (`+ add`,
`− remove`, `↔ replaces #off`, `+ on 3 of 5`). The off row shows the
ghost clock (`◌ inherited · love`) when the clock is inherited rather than
tagged. Only catalog tags are editable and bob-owned tags are never rows;
foreign tags appear in a read-only strip. Group rows behave like radio
buttons: a swap replaces the old member and never writes both, and
re-toggling a swapped-in row clears the group instead of bringing the old
member back.

A toggle stages the removal of the other present members, and `Ctrl+D`
stages removal of every present editable tag. Typing a row's accelerator
toggles it and clears the query; continuation keys of the toggled name are
absorbed as overtype. `Space` or a click toggles the highlighted row;
`↑`/`↓` and `Ctrl+P`/`Ctrl+N` move the highlight. With nothing staged and a
highlighted row, `Enter` toggles that row and applies; with nothing staged
and no highlight it reports `nothing to apply`. Adding an agent tag to two
or more targets needs a second `Enter`, unless Bob already asked about
[their TODOs](#todo-card). `Backspace` on an empty query, or
Back, returns to the card and discards the draft; `Esc`, `q`, and `Ctrl+[`
clear a non-empty query first, then back out one layer. Nothing is
highlighted on open. Rows use the listbox pattern with
`aria-multiselectable`, and mixed rows announce `mixed, 3 of 5`.

`#agent` also [links the task in today's note](task-card-agent-runs.md#today).
In an inbox its row is dimmed: the task needs a home first.

`#hide` cannot be toggled on an open `^prj` (bob projects sync owns it
there). On ordinary tasks in a dated project, adding `#hide` is refused and
removing it is allowed. Closed tasks are skipped and listed. On a resolving
`]s` landing, adding newly effective `#hide` advances the walk once, and so
does an `#agent` that pulls the task into today. Everything else stays, and
stamps no freshness. Without bob, the
footer reads `bob unavailable · showing built-in tags`, and writes still
work because the twin is pure JS.

Added tags land after the intact freshness and minute run
(`fresh`, `refresh`, `keeps`, `unblocked`, `closed_at`, `created_at`, absent
fields omitted) and any tags already clustered there, before the Tasks
suffix. That keeps the compact freshness mark with its keep dots and the
`created_at` minute beside `created`, instead of splitting them into repair
pills.

<a id="delegate"></a>

## Agent

`a` opens the Agent stage to pick a recipe, preview writes, and launch with
`#agent`. With an agent linked, `a` shows [how it's going](task-card-agent-runs.md);
for repeat runs, see
[Run another agent on the same task](https://bobs-org.github.io/guides/run-another-agent-on-the-same-task/).

The stage is off until you set `agent_card.delegate: true` in
`~/.config/bob/config.yml`. While it is off, the Task Card has no Agent row and `a`
does nothing.

The row works on one task at a time, also [through a Task Link](task-card-agent-runs.md#task-link).
On several tasks, or a closed task that never had an agent, it is dimmed and says why. Its detail says what the task has:

| Detail | Meaning |
| --- | --- |
| `Launch an agent` | No recipe yet |
| `Recipe ready · #beau #plan` | A recipe is saved, but `#agent` is not on the task |
| `◌ Waiting · @apollo` | `#agent` is on the task, and [no agent has picked it up](task-card-agent-runs.md#waiting) |
| `⧗ after “Fix the parser”` | It [waits for that task](task-card-agent-runs.md#waits-for-a-task) |
| `⚠ Refused · …` | Dispatch refused the task, with its reason |
| `● Running · Epic 3/6 · @apollo` | [How its agent is doing](task-card-agent-runs.md) |

### Compose and launch

```text
Agent                                                       Back
Fix login redirect

   1  Do                Work on the task as written
 ❯ 2  Plan              Plan first, then build
   3  Research          Research swarm, then a plan

   b  Beautiful  ✓      g  Grill
   m  Model  default    @  Machine  default @athena · 1 free

   Writes
   #agent    #beau #plan
   🍅 FIX · today    Ready → Next    ^fix-login-redirect

   🔒 dev · private · large · estimate                    ✓ Ready

   ⏎ Launch     e Edit in note     Esc Back
```

| Key | What it does |
| --- | --- |
| A row's digit, `↑` / `↓`, `Ctrl+P` / `Ctrl+N` | Select a workflow. Selecting never launches |
| An extra's own letter | Add or remove that extra |
| `m` | Cycle through the default model and the configured ones |
| `@` | Cycle through the default machine and each configured one, showing its [free agent room](https://bobs-org.github.io/agents/#capacity) (`@apollo · 1 free`, `0 free`, or `blocked`) live from Bob Ledger Tools without moving cursor or selection; unknown readings stay blank and a full machine never blocks a launch. A saved [`@auto`](agent-waits.md#auto) stays a choice |
| `Enter` | **Launch**, or **Update** when `#agent` is already on the task |
| `e` | **Edit in note**: save this recipe without launching, with the caret in it |
| `x` | **Take back** the request, when `#agent` is on the task |
| `r` | Check again, when a check failed or refused |
| `Esc`, `q`, `Ctrl+[`, **Back** | Return to the card without writing |

**Writes** is the exact tag and recipe. Against a saved recipe, removed text is struck
through and added text is underlined. The last line is
[what else a launch does](task-card-agent-runs.md#today). One undo takes it all back.

The stage starts from the task, never your last choices. A new task starts on the
default workflow. A saved recipe that is more than your configured parts gets a first
row, `0` **As written**, which keeps it word for word. Changing the workflow replaces
its macro and arguments. Your prose, text after `::`, `+project`, and other macros stay.

A recipe that can't be changed safely, such as one with two workflows, dims the other
rows and says why. Launch it **As written** or press `e`.

The retired tags `#agent_plan` and `#agent_research` are never offered. If the task
line still has one, press `e` to remove it, then launch.

If the task has [TODOs](https://bobs-org.github.io/task-todos/), the stage says so, for
example `⚠ 2 TODOs in this task`. Launching then opens the [TODO card](#todo-card).

### What the check says {#agent-check}

The stage opens at once and checks the task behind it. It saves the note, then runs
`sase bob preview` once, on your saved recipe. Unsaved choices get a separate macro
check through Bob SASE.

Press `Enter` early and the stage says
`Launches when the check passes · Esc cancels`. Changing a choice, editing, or going
back cancels that launch.

| Shown | Meaning |
| --- | --- |
| `◌ Checking…` | The check is still running |
| `✓ Ready` | `Enter` launches |
| `✓ Checked` | The request is already on the task, and nothing has changed |
| `◇ Macros unchecked` | Bob SASE could not check the macros. You can launch, and dispatch still checks them |
| `⚠ Blocked` | It can't launch. The line below gives the reason and the fix |
| `✕ Not checked` | The check failed. `r` tries again, and `e` and `x` still work |

The line also names the project, whether its plans and beads are private (`🔒`) or
public (`🌐`), and the size. `estimate` means the choices are not saved yet, so the
size and destination come from the workflow's configured `mode`. Dispatch has the last
word.

`#for` adds a line about [its bead](agent-for-bead.md).

Any computer can launch a task, even one that another machine dispatches. When a launch
is blocked, the reason is usually dispatch's own. The stage adds these:

| Reason | What to do |
| --- | --- |
| `… Press e to save this change, then launch` | The check read only the saved recipe. Save the new one, then launch it |
| `SASE doesn't know #name` | Fix or remove the macro |
| `@name isn't a configured machine` | Press `@` to pick another |
| `This task runs on apollo. Update sase-bob to launch it from here` | Update sase-bob on this computer, or launch from apollo |

If the note changes while the stage is open, nothing is written. The stage shows the
new text, and you press `Enter` again.

Launching needs the desktop app. On mobile, add `#agent` with [Tags](#tags) instead.

### Configure recipes {#agent-recipes}

Set the choices in `~/.config/bob/config.yml`:

```yaml
agent_card:
  delegate: true
  recipes:
    - { id: do, name: Do, hint: Work on the task as written, mode: direct }
    - { id: plan, name: Plan, hint: "Plan first, then build", text: "#plan", mode: plan, default: true }
    - { id: research, name: Research, text: "#research_swarm(plan=true)", mode: research, requires_plan: true }
  extras:
    - { key: b, name: Beautiful, text: "#beau" }
  models: [opus]
```

| Key | Default | Meaning |
| --- | --- | --- |
| `agent_card.recipes` | Do, Plan (`#plan`) and Research (`#research_swarm`) | The workflows, in digit order. At most 9 |
| `agent_card.extras` | None | Macros that toggle on their own letter: any letter except `a e m n q r x`. At most 6 |
| `agent_card.models` | None | Models that `m` cycles through, written as `%m:opus` |

Each recipe has an `id`, a `name`, and a `mode`: `direct`, `plan` or `research`. `mode`
tells the check which rules apply, and `requires_plan: true` adds the plan rules for a
swarm that also plans. The first macro in `text` identifies the recipe, so each needs
its own. `hint` and `default` are optional. A row that can't be used is skipped and
named at the bottom of the stage.

## Arming a task that has TODOs {#todo-card}

Tags and Agent ask before they add `#agent` to an open task that still has
a TODO. The card names each task, how many TODOs it has, and what they say:

```text
⚠  Arm #agent with 2 TODOs?
   dev.md · Fix login redirect

   TODO: Check why it fails on staging.
   TODO(bryan): Choose the timeout.

   Arming keeps the TODOs in the task.

   [ Keep untagged ]   [ Arm anyway ]
```

| Key | What happens |
| --- | --- |
| `y`, or a click on **Arm anyway** | The tag is written |
| `↑` / `↓`, `PgUp` / `PgDn` | Scroll a long card |
| `Tab` | Move between the two buttons |
| `Enter`, `Esc`, `q`, `Ctrl+[`, any other key, or a click outside | Nothing is written, and you are back in the stage with your draft |

**Keep untagged** has the focus, and `Enter` always keeps the task untagged. Keys
that repeat or that you still hold from opening the card don't count.

- **Tags** says it will ask before you press `Enter`: the footer reads `⚠ 2 TODOs
  in this task · Bob asks before arming`. A batch gets one card for all its tasks,
  and your `y` replaces the second `Enter`.
- **Agent** checks the task as the launch would leave it, recipe included. **Writes**
  already shows the recipe, so the card lists only the TODOs. If a launch then waits
  for its check, Bob doesn't ask again.
- A task that is already armed never asks. Neither does removing the tag.

Bob checks again at the moment it writes. If a TODO or anything else you were
asked about changed while the card was open, Bob skips that note and tells you to
reopen the card. Other notes in the batch are still written, and the notice names
what was skipped. The Agent stage stays open instead and shows the task as it is
now.

Without Bob Ledger Tools, Bob can't count TODOs. It then looks for the word
`TODO` in capitals and says `possible TODOs`, without a number.

### Text that is already tagged {#tagged-text}

A bullet or requirement that says `#agent` becomes a live request once it is a
task. These gestures open the same card when a task they make is tagged and has a
TODO, on its own line or below it:

| Gesture | Any key but `y` |
| --- | --- |
| `Ctrl+Shift+T` on a bullet: one, counted, visual, or from [its picker](bob-navigation-hotkeys.md#task-splitting) | **Don't split** |
| `Ctrl+Shift+T` on a requirement | **Don't carry** |
| **Carry** on the [requirement close card](task-status-cycler.md#requirement-close-card) | **Don't carry** |
| `Ctrl+Shift+]` on a bullet, also counted | **Don't promote** |
| `Ctrl+]` on a `#task` bullet, which adds its checkbox | **Don't promote** |
| **Create project note from task**, when requirements become project tasks | **Don't promote** |

A gesture asks once, however many tasks it makes, and a no writes nothing. The
section picker stays open under the card, and no project note is created. If the
note changes while the card is open, nothing is written and a notice says so.

On the requirement close card, the task is closed before Bob asks and stays closed.
A no skips every carry, still applies the drops, and the receipt lists each
requirement that `was not carried`. If a requirement's TODOs change before its
carry is written, only that carry stops, and the receipt says why.

`Ctrl+Shift+]` and `Ctrl+]` belong to Task Status Cycler and need Bob Navigation
Hotkeys for the card. Without it, a tagged bullet that may have a TODO stays a
bullet, and the notice offers **Try again**.

Moving a task that is already tagged, turning a task back into a bullet, and typing
the tag or `#task` yourself never ask.

### Reopening a tagged task {#reopening}

A closed task shows no TODOs, but reopening it sends its `#agent` request again.
[Task Status Cycler](task-status-cycler.md) opens the same card, with **Keep closed**
and **Reopen anyway**, before a tagged task with a TODO leaves Done or Cancelled:

| Gesture | What the card covers |
| --- | --- |
| `Alt+]` or `Alt+[`, also on a linked or embedded task | The task |
| The same keys with a count | Every task the count reopens |
| `Ctrl+Enter` on a task or its link | The task, and an embedded task that reopens with it |
| `Ctrl+Enter` on a Done Pomodoro | Every closed task it reopens |

Each gesture asks once. A no leaves every task closed, and so does a note that
changes while the card is open. A linked task in another note is checked on its
own: if only its TODOs changed, that task stays closed and the others reopen.

A repeating task takes its steps back from the next occurrence when it reopens, so
the card counts the TODOs in those steps too.

Bob itself reopens [archived tasks](https://bobs-org.github.io/task-archive/#restore)
and [cancelled projects](https://bobs-org.github.io/projects/#commands), so the card
shows what Bob found. An archived task in a Pomodoro therefore gets its own card. If
the task changes before Bob writes, the card comes back with the new TODOs. The other
tasks that return with a project don't ask.

Closing a task, moving it between open states, undo, and clicking a checkbox never
ask. Without Bob Navigation Hotkeys, a tagged task that may have a TODO stays closed.

[When Bob asks before arming](https://bobs-org.github.io/task-todos/#asks)
has the full rules.

## Undo and direct stages

One local or counted edit is undoable as a unit. A cross-note Task Link edit
cannot be undone from the daily note with one `Ctrl+Z`.

Direct Depends-On or BLOCKS-line entries, dependency chips, the dependency
palette command, and decay-card **Less often** entries open their stage
without first showing the Task Card. The decay card accepts `x` as
an alias for `d` (Drop). Freshness-decay cards are a separate surface: Enter
steps one rung, Alt+F opens the in-card Stay reason stage, and Step, Stay, and
Drop write rung-qualified Rotten Log events with the task change in one undo.
The header shows the logged keeps; Stay stamps and clears the keep count.

## Related

- [Bob Navigation Hotkeys](bob-navigation-hotkeys.md) — navigation, task properties, and review gestures.
- [Bob Ledger Tools](bob-ledger-tools.md) — the shared plan budget, marks, and freshness views.
- [Task dependencies](https://bobs-org.github.io/task-dependencies/) — dependency edits and their guards.
- [Task relations](task-relations.md) — relation labels, including closing labels.
- [Freshness](https://bobs-org.github.io/freshness/) — review intervals and freshness decisions.
- [Projects](https://bobs-org.github.io/projects/) — project schedules and blocking.
