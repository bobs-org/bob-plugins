---
title: "Block ID Prompt"
description: "Create and manage block IDs and task links in Bob's Obsidian workflow."
---

Block ID Prompt helps create and manage stable block identifiers and task links in Obsidian.

<!-- BEGIN GENERATED: facts -->
## Plugin facts

| Fact | Value |
| --- | --- |
| Name | Block ID Prompt |
| ID | `block-id-prompt` |
| Version | 1.53.0 |
| Minimum Obsidian version | 1.8.7 |
| Desktop only | No |
| Description | Prompt for custom block IDs and complete wiki block links to open tasks, with a plan-budget suffix. Ctrl+Shift+Enter on a requirement line or carried stub refuses without linking or unlinking. Typing (( opens the Task Wikilink Picker to insert a [[note#^id]] link to any vault task. Ctrl+Shift+Enter refuses Depends-On ⛓️ **DEPENDS ON:** dependency lines. On inbox notes, a Ctrl+Shift+Enter link asks where the task goes first, and Link to today then suggests the destination's type; an unlink asks right before writing, then moves it with the toggle applied (nav inboxRoute v1). Unlinking an In Progress task with no live link left today offers configured starts-after successors through task-status-cycler api v4. Ctrl+Shift+Enter asks which of today's Pomodoros to link into (↵ = suggested, else current/next, type to filter or name a new one). Project Schedule comes from the ^prj task; a future-scheduled ^prj link is refused only when its date is the sole remaining reason, dependency reasons are reported first, and a direct link raises a Ready ^prj to Next. A tagged #prj_is_blocked ^prj is refused as blocked by its parent project without raising prerequisites. Ctrl+Shift+Enter refuses LINKS with the relation notice and LINKED FROM with the generated-line notice; Pomodoro cleanup skips both. Link to today also offers recent task types with component swatches and near-duplicate hints; Ctrl+D hides or restores Recent suggestions only. The block ID prompt also suggests an ID for a plain note bullet (a notebook note), ignoring its [created::] stamp. Other plugins can ask the user to name a line's block ID through the versioned api.blockIdNaming v1 prompt. |
<!-- END GENERATED: facts -->

<!-- BEGIN GENERATED: commands -->
## Registered commands

| Command | Command ID | Default hotkey |
| --- | --- | --- |
| Link a task here | `link-task-wikilink` | — |
| Rename selected block ID | `rename-selected-block-id` | Ctrl+6 |
| Toggle task Pomodoro link | `link-task-to-pomodoro` | Ctrl+Shift+Enter |
<!-- END GENERATED: commands -->

## Linking tasks to today

`Ctrl+Shift+Enter` (`link-task-to-pomodoro`) toggles the open task under the
cursor on link presence. On a requirement line it refuses with
`Requirements have no lane or schedule — Ctrl+Shift+T makes it a task` (or
`Carried — open the linked task` on a carried `[>]` stub) and writes nothing,
so task-link mode never deletes a stub's link. An unlinked task opens the Link to today picker to
choose which of today's Pomodoros to link into: Enter takes the current or next
one, typing filters the list or names a new Pomodoro. A block ID prompt follows
when the task still needs one.

Today's open Pomodoros stay first. When the Ledger Tools `themes` catalog is
available, the picker also offers recent types for new Pomodoros, with a
swatch for each `+` component and a `like NAME` hint on near-duplicates. A
recent row keeps its catalog spelling. `Ctrl+D` hides that type from Recent
suggestions; the row remains as a reversible hidden suggestion. Typing the name
still works, and `Ctrl+D` on a Today row leaves it unchanged. A type that
today's ledger uses only on a done or cancelled Pomodoro still shows as a
Recent row; only types of the open Today rows are left out.

When Ledger Tools can suggest a type for the cursor task, empty search
preselects that Pomodoro in place (or offers a new one when creation is
allowed) and labels the row `Suggested · this task`, `Suggested · reading
task`, or `Suggested · from ● <stem>`. A second footer line shows the landing
result, for example `→ FIX + WRITE · keeps WRITE · ⌥↵ retype to FIX`. Tab
cycles the chosen type on a composite (`⇥ BUILD`). Enter merges a missing
task type into the named destination without changing the task field; a
matching destination and a container such as LATER keep the type. `Alt+Enter`
explicitly retypes the task to the destination's selected type, writing or
clearing `[type:: X]`. A [question](question-tasks.md#type) is never retyped: the
name grows instead. The notice reports the merged type or retyped value. If
the suggestion's write-relevant identity changed since the
picker opened, the link still happens and the notice ends `· type unchanged
(suggestion changed)`. A routed inbox link retypes from the destination's `suggestFor`
(`{ path: <dest>, line: 1, text: <task line> }`), so picking the suggested
Pomodoro writes no `[type::]` field.

Linking applies lane changes: Ready and Blocked tasks become Next, while Next
and In Progress tasks stay unchanged. The target note is settled in that same
write — status groups, badge counts, and the local future-schedule `[?]` rule —
including notes that are not open in an editor. When Ledger Tools `taskSettle`
v1 is missing, older, or throws, the gesture writes the pre-settle bytes and
reconcile heals the note on its next tick. After a `Ctrl+Shift+Enter` link moves
the task to another status group, the cursor stays on its line and the first
`Ctrl+O` returns to the linked task. If an inbox link also moved the task to
another note, `Ctrl+O` opens it there. A `^^` task-picker link that is the sole
content of an open Pomodoro sub-bullet pulls a uniquely future-scheduled target
into today: it removes the target's `scheduled` date, promotes Blocked or Ready
to Next, and prepends a stamped `_YYYY-MM-DD HH:MM · FROM → TODAY_ — 🍅 pulled
into today's Pomodoro` entry to an existing Schedule Log, never creating one
for a task that keeps none. The stamp is the gesture's write minute. The
`Ctrl+Shift+Enter` flow applies the same future-schedule and Schedule Log
pull-forward.

New Pomodoro Task Links are inserted immediately after the entry's last child,
before any trailing blank separators. Every Pomodoro link cleanup deletes the
open entries it empties.

A linked task unlinks instead: its links under today's open Pomodoros are
removed without changing closed history, and the checkbox is never written.
Unlinking an In Progress task first opens an optional work-summary prompt titled
`Unlink task`; a nonblank summary is recorded as an entry stamped with the
local minute it was written, such as `*2026-08-15 14:32* — Added coverage`,
under a tab-indented managed `🛠️ **WORK LOG**` child bullet. The prompt's
preview shows the stamp live, but the written stamp is read once at commit
(Enter), so a prompt left open across midnight stamps the commit time. Older
date-only entries are never rewritten. When the Bob phrase catalog is
available, `Ctrl+N` / `Ctrl+P` and `↓` / `↑` fill its `USED BEFORE` band;
Esc or Ctrl+[ first restores the typed draft, and Enter still writes exactly
what the field shows. Typing `[[` in that same field opens the LINK band
(`proseField` v1) so a note, heading, or block row can be inserted without
submitting the prompt. See the [bob-cli Log Recall contract](https://bobs-org.github.io/log-recall/).
After that prompt settles and the
unlink write commits, a Pending task with no live Task Link left today
offers its configured starts-after successors through task-status-cycler
`api.offerParkedSuccessors` (api v4), passing the removed link's entry and
position as `slot`. Escape that cancels the prompt offers nothing. Next and
Ready unlinks stay silent, as do older cyclers.

## Linking any task with `((`

Typing `((` anywhere prose is allowed opens the **Task Wikilink Picker**, a
vault-wide card over every task. The picker auto-opens only when the edit you
just made wrote the second `(`. What lands in the note is a plain
`[[note#^id]]` block link, with the caret after `]]`. Escape leaves the
`((query))` text you typed; Backspace on an empty filter undoes the trigger
the way the editor would (`()` for a closed token, `(` for an unclosed one).

The command **Link a task here** (`link-task-wikilink`) reopens the picker on
demand, with no default hotkey. Inside a `((` token it uses that token; a
single-line selection seeds the filter and is replaced on accept; otherwise it
inserts at the caret. Managed lines (Depends-On, BLOCKS, LINKS, LINKED FROM)
and excluded contexts never open it: frontmatter, fenced code, math and comment
blocks, inline code or math, links, and URLs. Pomodoro-entry lines are excluded
only inside the daily note's Pomodoros section; a task with a time range elsewhere
can still use `((`.

`((` differs from `^^`: it searches the whole vault and names the note in
every link (`[[note#^id]]`, never `[[#^id]]`). A fresh picker searches Open
tasks only. Press `⌘X` on macOS or `Ctrl+X` elsewhere to switch to Closed
history, ordered newest close first; the pill reads `✓ Closed`. Clicking the
pill or the footer `⌘X` hint also switches scope. Closed rows
show `Done` or `Cancelled` with a close date when available, and archived
`done/` rows also show `Archived`. Press the same key to return to Open.
Typing never changes the scope: a miss reads
`No open tasks match “q” · ⌘X shows 2 closed`, or `No tasks match “q”` when
neither scope matches.
Highlighted filter text keeps the native Cut action. The scope stays selected
when **Add ID & link** returns to the picker. The Pomodoro `((` picker remains
open-only. The [Task picker scope](https://bobs-org.github.io/capture/#task-picker-scope)
contract covers every Bob picker.

A task parked in an [idea note](https://bobs-org.github.io/idea-notes/) shows its
owner as `sase › ideas`. **This note** lists the tasks of both notes, the open one
first. The link still names the real note, as in `[[sase_ideas#^id]]`.

Type a bead or an agent's name to find [that agent's task](https://bobs-org.github.io/agents/#find-task):
`((sase-281` finds the task whose line reads `🤖 sase-281`. The row shows the matched
ID, robot first, right after the title. A long title is cut short before the ID is.
Closed tasks keep their agent IDs, so an open-scope miss still counts them. The list
updates while it is open when an agent note changes.
`[[note#^^` and the Pomodoro picker follow the same rules.

`^^` stays the per-note picker that completes a `[[note#` marker. Until a
task has a block ID, Enter opens **Name this task to link it**. The prompt
prefills and selects a suggested ID, shows the resulting block link, and checks
for duplicate IDs in the target note. **Add ID & link** writes the ID and link;
Back, Escape, or an outside click returns to the picker with its filter and
selection restored. Closed tasks can be named outside `done/`; archived tasks,
the previous daily note, duplicate IDs, unlinkable note names, and the task
currently holding the `((` token stay guarded. If the task moved while the prompt
was open, a unique exact line match lets Bob finish safely; ambiguous or changed
lines leave the picker available for a fresh selection.

When `((...))` is the only content of a sub-bullet under an open Pomodoro, the
card becomes **Link a task to this Pomodoro** and shows only open tasks. Its
action line previews the target link, Ready-to-Next change, future schedule
pull-forward and existing Schedule Log write, plus any type retype. A target
already linked in that Pomodoro is disabled. Project-blocked tasks are disabled
with the project Schedule reason. A task blocked by its own open prerequisites
stays selectable and shows how many prerequisites Enter will raise to Next; the
task itself remains unlinked, and the raised prerequisites are pinned in a
`Raised for …` section so one can be chosen next.

A `^^` task-picker marker that is itself the only content of an open Pomodoro
sub-bullet uses the same gate and commit. It refuses closed targets and
project-blocked tasks; when only the target's own prerequisites block it, the
prerequisites are raised and the marker returns to `[[note#^]]` without linking
the target. The picker keeps the typed target and alias, and a stale selection
leaves the picker open with a Notice. Successful `((` and `^^` commits share
lane, freshness, schedule, Schedule Log, type, cleanup, and plan-budget handling.
Pomodoro commits that add an ID announce `Added ^id to note.md ·` before the
link result.

Keys: `↑↓` move, `↵` / Tab insert the selected identified link, `⌘X` / `Ctrl+X`
switch Open and Closed, `esc` clears a filter or closes, and `⌫` on an empty
filter undoes `((`.

## Task links in prompts

Typing `((` in any Bob prose prompt that already completes `[[` opens the same
LINK band's **tasks mode**: `🔗 LINK · tasks` with grouped rows (this note, in
progress, next, open), the pill, title, group capsule, and locator the
editor picker uses. `[[` wins when both could apply. The band fails open: with no
(or an old) block-id-prompt it stays literal text, a thrown ranker shows no band,
and the host still submits normally while the band is closed.

List keys: `↓`/`↑` (or Ctrl+N/P) move without wrapping, `↵` (or Tab, or click)
inserts the identified row's `[[target#^id]]` with one undo restoring `((query`,
`⇧Tab` leaves to the host, `esc`/`Ctrl+[` close one layer with separate `((`
dismissal memory, and `q` types. `⌘X` / `Ctrl+X` switches the list between Open
tasks and Closed history (newest close first): the header reads
`🔗 LINK · closed tasks` with a `✓ Closed` pill and clickable keycap, closed rows
show `Done` / `Cancelled` close badges, archived `done/` rows show `Archived` at
full contrast, and an empty band names the other scope. Highlighted filter text
keeps the native Cut action. Each `((` token starts Open and leaving the token
resets to Open. Disabled rows (the prompt's own subject tasks,
duplicates, archived or read-only IDs) stay selectable but never insert; zero rows
close the band and insert nothing. Never submits while open, in either stage. Against
an old block-id-prompt the band shows no toggle and keeps today's mixed ranking.
A bead or an agent's name finds [that agent's task](https://bobs-org.github.io/agents/#find-task) here
too, and the row names the ID it matched.

Enter on an ID-less row opens the in-band **NAME stage** (focus never leaves the
field): the pinned task, a `^` ID line prefilled with the first suggestion and
selected, other suggestions after `·`, and `✓ free` / `✕ reason` validation.
Type letters, digits, `-` (`Space`/`_` become `-`; anything else shakes once),
`⌫` deletes, Tab/`↓`/`↑` cycles suggestions, paste is sanitized into the ID line,
and `esc`/`Ctrl+[` returns to the list with query and selection restored. Enter
validates, re-locates the task line by identity, and writes exactly ` ^id` plus
the editor-parity freshness stamp through `vault.process` (or one editor line
edit after a preimage check) — one explicit vault write, never touching a subject
task. Success inserts the link, shows `Added ^id to note.md`, and closes; failure
keeps NAME open with the reason. Blur cancels naming without writing, and undo
never removes an added ID — cancelling the prompt afterwards keeps it, as in the
editor.

Every task-bearing prompt declares its **subjects**, the task or tasks it is
about to write: the Unlink and opened-task Work summary, Move to Next, Release
task, Keep and decay Stay reasons, the successor cancel row, and every Task Card
reason stage. Those rows show `this prompt` and never insert or get named; the
Notebook Summary declares none. In the successor picker's cancel reason, ID-less successor rows are also shown disabled, because naming one would make its own verdict stale. Naming a different task in a subject's own note
while a prompt is open never makes the host's write stale: naming is one in-place
line edit, and a host adopts the live note when only lines it does not write
changed. An edit to the subject's own line still refuses.

## Task Link selection

`Ctrl+Shift+Enter` on a selected Task Link — a plain or embedded wiki block
link to a task, including 🍅-marked, `#` move-only, and struck `~~[[…]]~~`
forms — deletes the link and today's other open-Pomodoro duplicates. One link
per line is selected from anywhere on the line; several links are selected by
cursor. When the link is the bullet's only content, the whole bullet and its
children go with it.

Deleting a Task Link never changes the lane: Next, In Progress, Ready, and
Blocked all stay as they are. An In Progress target goes through the same
optional `Unlink task` Work Log prompt. After that prompt settles and the
write commits, a Pending target with no live open-Pomodoro link left today
offers its starts-after successors the same way as a task-line unlink.

## Naming a requirement

Put the cursor on a requirement and press `Ctrl+6`, or open the
[Copy card](copy-card.md) with `Cmd+Y` and press `B` to copy the link as
well. Both prompts suggest a name from the row's words. For example,
`- [ ] Empty input [created_at:: 2026-12-27T10:30]` suggests `empty-input`.
Saving appends `^empty-input` after the timestamp. The task above it and
any notes below it stay unchanged.

Names must be unique across the note, ignoring case. In an area or project with
an [idea note](https://bobs-org.github.io/idea-notes/), that means both notes,
and the refusal names the one that has the ID. If another line ends
in `^Docs`, the prompt refuses `docs`. For a requirement or note under
`^export`, it tries `export-docs` as a suggestion, then `docs-2`, `docs-3`
and so on. Quoted lines count. Frontmatter, fenced code and multiline
comments do not.

## Naming a note bullet

The same prompt names a plain note bullet, such as a note in a notebook:
`Ctrl+6` on a `- text [created::DATE]` line opens it with a selected,
collision-aware suggestion built from the note's own words (the `[created::]`
stamp is ignored). A canonical `*YYYY-MM-DD HH:MM* — ` note-stamp lead is
dropped too, so `- *2026-12-13 15:02* — Ping Alice` suggests `ping-alice`.
A marker-triggered rename of a note's ID is seeded the same way. A paragraph
or heading still opens blank. See
[Block ID defaults](block-id-defaults.md).

Other plugins can ask the user to name a line's block ID through the versioned
`api.blockIdNaming` v1 interface (`nameLine({ editor, file, line,
expectedText })` resolves `{ state: "named", id }`, `{ state: "cancelled" }`,
or `{ state: "refused", reason }` and never rejects); see the
[Cross-plugin APIs](https://bobs-org.github.io/develop/plugins/plugin-apis/) reference.

## Renaming a block ID

`Ctrl+6` (`rename-selected-block-id`) renames the block ID under the cursor, or
the ID in a `[[note#^id]]` link under it, and rewrites every wiki link to it
across the vault in one pass. You can change the case of a row's own ID
from `^docs` to `^Docs` if no other row in that note uses the name.
Each note is written exactly once. A note open in
any pane takes all of its edits (its links and, for the destination note, the
`^id` itself) as a single editor transaction. A note that is not open is
written with `vault.process`, which compares the file to the planned
before-image first and refuses with `changed before rewrite` if it changed
since. If any closed note refuses, the closed notes already written are put
back and no open note is touched.

Undo follows the rename. One undo (including vim `u`) in a note that took part
reverts that note's rename edits together, so the `^id` and its same-note links
never split. The plugin also keeps a session record of each rename for 30
minutes: the destination, the old and new ID, and the exact link spans it
rewrote in each note. When a recorded note that is still open goes back to the
old ID, the plugin rewrites the recorded links in the other notes back too
(through the same editor-transaction or compare-and-swap writes) and shows
`Undid block ID rename in N notes`; a redo re-applies the rename the same way.
A note whose recorded links changed since the rename (a link was edited,
copied, or removed) is never touched. Instead, a sticky Notice names the notes
whose links now point at an ID that no longer exists.

## Guards

`Ctrl+Shift+Enter` refuses several targets with a notice instead of writing:

- A Depends-On ⛓️ **DEPENDS ON:** line, including a malformed one with trailing
  prose, a half-typed link, or a prose-only label. The notice points to
  `Space`, and no token is ever deleted there. A VS16 link-emoji shape
  is not a dependency line and takes the normal path.
- A 🧱 **BLOCKS:** mirror, including a malformed one, with the generated-line
  notice. Pomodoro scanners skip managed dependency lines.
- A `🪢 **LINKS:**` line with the relation notice, or a
  `🪢 **LINKED FROM:**` line with the generated-line notice. Pomodoro cleanup
  skips both relation lines.
- Closed targets and legacy transclusion children. Dependencies live on the
  Depends-On line, never as embedded children.

The task picker skips `#hide` tasks, lists Blocked `[?]` tasks in a separate
group beneath unblocked tasks, prunes duplicate links from future open
Pomodoros, and marks dependency-blocked tasks.

## Freshness, plan budget, and projects

Linking a task into one of today's open Pomodoros
[confirms it for the day](https://bobs-org.github.io/freshness/#5-who-stamps).
`Ctrl+Shift+Enter`, `^^` and `((` all write `[fresh:: today]` through Bob Ledger
Tools, even when the task is already Next or In Progress. A link that leaves the
lane and schedule alone keeps the task's keep count; one that raises the lane
resets it. A link in another day's note stamps only when it raises the lane, adds
a block ID or retires a future schedule. Unlinking, recurring tasks and tasks
that live in a daily note take no stamp. With a Bob Ledger Tools that has no
`keepLine`, the link is made and a Next or In Progress task stays unstamped.
Link, unlink, and Task Link notices append the live plan budget
(`· plan T/3 · L/10`, with 🔴 when over the cap) from Bob Ledger Tools.

Project Schedule comes from the `^prj` task. A future-scheduled `^prj` link is
refused only when its date is the sole remaining reason, with dependency
reasons reported first; a direct link raises a Ready `^prj` to Next. In
Pomodoro mode, a `^prj` blocked only by its own prerequisites is treated as
prerequisite-blocked and raises them to Next. A tagged `#prj_is_blocked` `^prj`,
an inherited project block, or a project date remains refused without raising
those prerequisites. A task in the project's idea note follows the same rules as
one in the project note.

On an inbox note, a `Ctrl+Shift+Enter` link asks where the task goes first:
the route picker opens, then Link to today suggests the destination's type
with a `→ <dest>` chip, then the block-ID prompt (which refuses an ID that
already exists in the destination) before the write and the move. `⇧↵` in the
route picker keeps the task in the inbox with today's inbox-based suggestion.
An unlink keeps its order: the optional Work summary prompt first, then the
route picker right before the write. A `Ctrl+Shift+Enter` link from the row
the review walk just landed on advances the walk once to the next remaining
item.

The plugin exposes the Link to today picker as `api.pomodoroLinkPicker` v1 so
the navigation successor picker can retarget rows per row. `pick()` also accepts
an optional task context (`path`, one-based `line`, full Markdown note `text`,
`displayText`, and `status`) to select the task's suggested Pomodoro when one is
available. Omitting it keeps the generic successor picker. The task context only
guides the picker choice; callers still own their existing link operation.

The versioned `api.taskLinks` v2 shares this plugin's `((` task-link engine with
Bob prose-field prompts for detection, ranked rows, and safe block-ID naming.
`session.rank(query, { scope: "open" | "closed" })` ranks one partition and
returns `rows`, `total`, matching `openCount` / `closedCount`, `scope`, and
`indexing`. Omitting options keeps the v1 mixed ranking for callers that have
not adopted scope yet. A row that [an agent ID](https://bobs-org.github.io/agents/#find-task) won also
carries `agentId` and `agentIdMatch` (`{ start, end }`, the characters to highlight).
Both are absent on every other row.

## Settings

This plugin adds no settings tab. Block ID suggestions are generated from the
target task's headline and need no configuration.

## Related

- [Block ID defaults](block-id-defaults.md) — generated suggestions and collision handling.
- [Cross-plugin APIs](https://bobs-org.github.io/develop/plugins/plugin-apis/) — the Pomodoro link-picker interface.
- [Task dependencies](https://bobs-org.github.io/task-dependencies/) — the
  Depends-On line this plugin's guards defer to.
- [Plan](https://bobs-org.github.io/plan/) — the plan budget appended to link
  notices.
- [Task status hooks](https://bobs-org.github.io/task-status-hooks/) — how link
  changes reconcile lanes.
- [Bob Navigation Hotkeys](bob-navigation-hotkeys.md) — the Task Card and
  review walk this plugin hands off to.
