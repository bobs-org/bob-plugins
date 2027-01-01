---
title: "Bob Navigation Hotkeys"
description: "Navigate and edit Bob notes with keyboard commands."
---

`Cmd+Y` opens the [Copy card](copy-card.md). Press `B` to name a note bullet or requirement and copy its link.

<!-- BEGIN GENERATED: facts -->
## Plugin facts

| Fact | Value |
| --- | --- |
| Name | Bob Navigation Hotkeys |
| ID | `bob-navigation-hotkeys` |
| Version | 2.158.0 |
| Minimum Obsidian version | 1.8.7 |
| Desktop only | No |
| Description | Requirement lines refuse lane gestures; Space in Vim normal mode opens the owner's Task Card. `[S` / `]S` jump to the first task of the previous / next occupied review group, cycling. Space in Vim normal mode always opens the Task Card, a focused first screen with exact P-level previews. Ctrl+Shift+B is Space then `b`: it opens the Task Card's Depends on stage for the task, a Task Link's linked task, or a counted `N<Ctrl+Shift+B>` batch; Esc, q, or Ctrl+[ close it without writing, and its More section opens a property's value stage. Ctrl+Shift+A works from any line of a task: it opens the Agent Card when the task's agent needs you or has finished, and the Agent stage otherwise. When a Depends-On, Blocks, or relation gesture would append a ^block-id to an existing task, the New block ID stage opens pre-filled with the mint; Enter writes it in the same transaction and Esc cancels with nothing written. Ctrl+Shift+Alt+B is Space then `⇧B`: it opens the Blocks stage for a task or Task Link, supports counted `N<Ctrl+Shift+Alt+B>`, and works from Depends-On and BLOCKS lines, where Space on a BLOCKS line also opens the owner’s stage directly. On an inbox task every non-closing Task Card answer, the Ctrl+Shift+Enter toggle, and Alt+N ask where the task goes before writing and move there. Open and manage related notes, tabs, and task properties, including priority levels that roll scheduled dates. Ctrl+Enter on the card takes the recommended roll, decay, or cancel from the previewed ladder, including counted and Task Link batches. Scheduling a date opens one combined Reason and Work summary review; a Pending or Next task can record an optional Work Log summary as a stamped `*YYYY-MM-DD HH:MM*` entry under a WORK LOG child. A Cancel action closes tasks as Cancelled with an optional reason kept in a first-child Cancel Log. It names the agents that stop with the task. Task Card x on a lone ^prj shows bob's cascade preview, needs a second Enter for large or multi-note trees, applies through bob, and offers guarded Undo; other nav ^prj cancels settle through projects sync. Alt+F and Ctrl+Alt+F ask due WIP and Next tasks why they stay on their rung, and ask due Ready keeps why they stay; every counted keep on every rung writes one rung-qualified Rotten Log entry in one undo (blank logs no reason given), while early, Today-linked, and REVIEW lane keeps stamp quietly with no prompt and no entry. Freshness gestures never ask for or write a Work Log summary. Counted N<Alt+F> and Task Link sessions show one Keep reason prompt; one Enter submits it. Each counted keep gets its own rung-qualified entry; Ready at-limit targets still skip unstamped and unlogged. The decay card shows the logged keeps in its header; Enter steps one rung (WIP → Next → Ready → priority, with the bottom level rolling in place), while Alt+F opens Stay and records its reason in Rotten Log. Step and Drop also log their rung event in the same undo as the task change; Ready alone offers Less often and explicit levels. On a landed RECURRING row both write nothing, show the recurring-tier notice, and stay. Ctrl+Enter on the PRE/POST row the review walk just landed on completes it and advances within the group when another live row remains; from the last PRE row onto the next group's first due row (nav api v3). Stage-ending completions append `· STAGE ✓`. `]s` / `[s` away from the current review task first return to it. The Task Card level strip and priority notices render the shared signal-bar priority mark through the bob-ledger-tools api.priorityMarks v1 namespace, falling back to the Lucide signal icons without it. The Task Card header's BLOCKED lane chip renders the shared blocked-reason miniature with its After / Until / Via reason list through the bob-ledger-tools api.blockMarks v1 namespace, and the P1-P4 strip shows a hollow teaching digit beside each level's bars, both falling back to today's look without it. Alt+[ / Alt+] on a Pomodoro Task Link toggles the linked task between Next and In Progress — asking once for an optional Work Log summary when moving back to Next — through the nav api.taskLinkLane v1 namespace. A planned-task close with offers opens an unmarked grouped picker; only marked links apply. `Tab` toggles and advances; empty-filter `Space` toggles in place; filtered `Space` types. V2 adds leaf-project keep-moving groups: why captions, `not dependents` tag, lane names, blocked/scheduled/hidden fold, last in mixed lists. V3 adds titled 🪢 relation groups with why captions, `your links · not dependents` tag, fold, lane names, and link-2 icon for all-relation pickers. nav api.notice v3 shows the pulled-in summary. Review-row closes add `successorNotice` to the walk toast. bob-ledger-tools api.stats journals each counted ]s answer and outcome. Depends-On writes now mirror open dependents into generated 🧱 BLOCKS lines, in the same-note transaction or a checked cross-note follow-up, including counted, marked, Ctrl+D, hand-edit (and undo), conversion, and Ctrl+Shift+M paths. Adding an open prerequisite from Space consumes the newly Blocked task's live links from today's open Pomodoros by resolved task identity; link-only bullets with child notes become the task's clean display text and keep those notes. It removes only entries this gesture emptied, leaves childless placeholders alone, and preserves closed timed rows. Cmd+Enter first runs the bob-chips command chip the cursor targets (an ambiguous or refused chip shows its reason and stops there); otherwise, on a reading task, Task Link, or managed embed it opens its source_pdf in Highlights without vault writes, while other targets retain Obsidian’s new-tab behavior. Turns on Templater's device-local "Trigger on file creation" when it is unset, so Cmd+N and other new notes get the vault's folder template (_templates/new_note.md). Only the BLOCKS chips in bob-ledger-tools use nav `api.blocks` v1, for ＋ and hover ×. The nav api gains an additive `openReferencePdf(path)` member (Promise of `{ok, reason?}`; the api `version` is unchanged) so the bob-ledger-tools Reading Board can hand a reference PDF to Highlights without vault writes. `Z` (mapped in the vault vimrc) or the "Zoom image on cursor line" command opens the image or video on the cursor line — a wiki reference, Markdown reference, or path-only image/video bullet imported through bob — in a full-window viewer with keyboard and mouse zoom and pan; `y` copies its recorded original path (or the vault path / URL), and `r` restores only the picked link to a present recorded original path in one undoable edit. Native image clicks are unchanged. Task relations use 🪢 LINKS and generated LINKED FROM rows; nav api.relations v1 opens either stage and removes live links. The Task Card offers Links to (l) and Linked from (⇧L), with Ctrl+Shift+L and Ctrl+Shift+Alt+L commands; on a Task Link they open the linked task's stage in its own note, and on a Depends-On line they open the owner's. CURRENT shows existing links or sources, Enter applies or removes, Ctrl+Enter edits a relation label, `~` in the filter flips direction, and Ctrl+D clears all outgoing Links to relations while refusing generated Linked from rows. Counted Ctrl+Shift+L applies one target to every selected source; reverse counted links are refused. Alt+P applies the Task Card recommendation in one key, sets P1 on a task with no priority, stays hidden for immediate rolls and decays, and waits on the visible card before cancellation. `]s` landings end their toast with the `Alt+P` roll preview from nav `api.quickRoll` v1. Pomodoro move and rename pickers offer recent task types with component swatches and near-duplicate hints; rename previews count linked task type changes; Ctrl+D hides or restores Recent suggestions only. `]w` / `[w` (mapped in the vault vimrc) walk Pending, Next, and Ready tasks off today's plan — the dash PENDING/NEXT/READY sections — with a lane-colored toast and walk rail; `]W` / `[W` jump to the first task of the next / previous lane, cycling. [n` / `]n` (mapped in the vault vimrc) open the note's previous / next labeled link; `]]` / `[[` repeat the last bracket walk — `]s` review, `]w` lanes, or `]n` links — forward / backward, remembered per device. `]}` / `[{` repeat that family's uppercase jump — `]S` / `[S` review groups or `]W` / `[W` lanes, `]N` / `[N` link groups, or `]B` / `[B` bank days. Ctrl+Shift+- changes the current note's parent: a panel pre-filled with the current parent ranks existing notes, previews the new ancestry, refuses cycles, and rewrites only the `parent:` frontmatter line as a quoted wikilink in one undo. The status bar always shows the bracket-repeat mode as `[[ s t w a n b ]]` with the active walk lit; click a letter to switch. Ctrl+S splits the selected open merged Pomodoro by type: two types split the right one at once, three or more open a picker with an All row and Tab-marked type rows, and the Bob: Split Pomodoro by type palette command does the same with no default hotkey. Ctrl+Shift+T splits the bullet under the cursor into its own task (counted `N<Ctrl+Shift+T>` takes that bullet plus the next N siblings, and a visual selection splits every touched head line), leaving a live link stub and landing the cursor on the first new task in one undo. A merge label in Ctrl+Shift+L, counted Ctrl+Shift+L, and Ctrl+Shift+Alt+L previews and commits through `bob task merge` via the Bob Ledger Tools api.taskMerge namespace, with the consequence strip, an offer pick, an Undo merge notice, and a mobile refusal. `api.quickRoll` previews carry additive `parts`. Delete current file asks for y before trashing an established, journal, bob-managed, or parent note, or any file right after another delete; fresh notes still delete at once. Disk reloads of an open note stay out of that editor's undo history, so Ctrl+R survives background writes and u undoes your own edit. `]b` / `[b` walk bank rows (waiting rows first) and `]B` / `[B` jump bank days, with `]]` / `[[` and `]}` / `[{` repeats, and per-family attention (a dot off-family, its hue as letter ink on the selected family). `Ctrl+W` arms window keys (`h`/`l` focus, `w` cycles, `H`/`L` move tab, `v` split, `1`–`9` jump to a numbered tab); see Window keys (Ctrl+W). A navigation-owned close of a Gmail Task opens the Mail Close Card; only y confirms, and any other key keeps the task open. The api.mailCloseGuard v1 namespace classifies targets and carries a confirmed-identities token into downstream close writers. Adding #agent from the Task Card's Tags or Agent stage to a task that has TODOs opens a card that lists them; only y arms the task, and any other key keeps it untagged and returns to the draft. A new #agent there also gives the task a missing block ID, makes a Ready task Next, and links the task in today's note through the bob-ledger-tools api.agentToday v1 namespace; a task in an inbox needs a home first. The api.agentTodoGuard v1 namespace shows that card for other writers and rechecks the exact text at the write. Ctrl+J / Ctrl+K section jumps show a passive Section Map of the note's headings (where you are, where you came from, and where the next press lands) that never takes focus, keys, or clicks; the Show section map command peeks it with no cursor move and no timer. Moving-close relation labels show a local dependent estimate, then preserve Bob’s named outcomes and warnings when the desktop API previews the move. The consequence strip says “⛓ checking with bob…” during preview and “⛓ moving dependents…” during apply; the Return hint says “working…” while either runs. A moving cancel or complete on open sources with dependents delegates to `bob task relate` with guarded Undo relate and one walk settle. `]t` / `[t` walk open tasks linked under today's open Pomodoros in first-occurrence ledger order and `]T` / `[T` jump occupied open Pomodoros (entering the running Pomodoro first on cold start and diving from `## Pomodoros` links or headers), with Pomodoro-hue landing toasts, `]]` / `[[` and `]}` / `[{` repeats, and a `t` slot in `[[ s t w a n b ]]` that turns red while the TODAY badge is over its link limit, through nav `api.walkMode` v10. `]a` / `[a` walk the open tasks whose agent needs you, failed, or has work to review, and `]A` / `[A` jump between those groups, with a toast that names the agent and why it stopped, the same repeats, and an `a` slot that shows how many are waiting. These four Vim keys are built in: there is nothing to add to the vault vimrc. |
<!-- END GENERATED: facts -->

<!-- BEGIN GENERATED: commands -->
## Registered commands

| Command | Command ID | Default hotkey |
| --- | --- | --- |
| Agent walk: Jump to first task of next group | `jump-to-next-agent-group` | — |
| Agent walk: Jump to first task of previous group | `jump-to-prev-agent-group` | — |
| Agent walk: Jump to next task whose agent needs you | `jump-to-next-agent-task` | — |
| Agent walk: Jump to previous task whose agent needs you | `jump-to-prev-agent-task` | — |
| Bob: Relation labels | `open-relation-labels-manager` | — |
| Change parent note | `change-parent-note` | Ctrl+Shift+- |
| Close other tabs | `close-other-tabs` | — |
| Close tabs to the left | `close-tabs-left` | — |
| Close tabs to the right | `close-tabs-right` | — |
| Commit to Next / release to Ready | `toggle-task-lane` | Alt+N |
| Copy card: path, link, block ID, bullet link, template | `copy-active-file-path` | Mod+Y |
| Create notebook here | `create-notebook-here` | — |
| Create project note | `create-project-note` | — |
| Create project note from task | `create-project-note-from-task` | — |
| Delete current file | `delete-current-file` | — |
| Duplicate current tab | `duplicate-current-tab` | — |
| Edit task dependencies | `edit-task-dependencies` | — |
| Focus next split | `window-focus-next` | — |
| Focus split left | `window-focus-left` | — |
| Focus split right | `window-focus-right` | — |
| Insert blank line above | `insert-blank-line-above` | — |
| Insert blank line below | `insert-blank-line-below` | — |
| Jump to next Pending, Next, or Ready task off today's plan | `jump-to-next-lane-task` | — |
| Jump to next bank row (waiting rows first) | `jump-to-next-bank-row` | — |
| Jump to next open task or move a Pomodoro down | `jump-to-next-open-task` | — |
| Jump to next section header | `jump-to-next-section-header` | — |
| Jump to next task due for freshness review | `jump-to-next-due-task` | Ctrl+Alt+J |
| Jump to previous Pending, Next, or Ready task off today's plan | `jump-to-prev-lane-task` | — |
| Jump to previous bank row (waiting rows first) | `jump-to-prev-bank-row` | — |
| Jump to previous open task or move a Pomodoro up | `jump-to-prev-open-task` | — |
| Jump to previous section header | `jump-to-prev-section-header` | — |
| Jump to previous task due for freshness review | `jump-to-prev-due-task` | Ctrl+Alt+K |
| Jump to tab 1 | `window-jump-tab-1` | — |
| Jump to tab 2 | `window-jump-tab-2` | — |
| Jump to tab 3 | `window-jump-tab-3` | — |
| Jump to tab 4 | `window-jump-tab-4` | — |
| Jump to tab 5 | `window-jump-tab-5` | — |
| Jump to tab 6 | `window-jump-tab-6` | — |
| Jump to tab 7 | `window-jump-tab-7` | — |
| Jump to tab 8 | `window-jump-tab-8` | — |
| Jump to tab 9 | `window-jump-tab-9` | — |
| Jump to the first row of the next bank day | `jump-to-next-bank-day` | — |
| Jump to the first row of the previous bank day | `jump-to-prev-bank-day` | — |
| Jump to the first task of the next lane off today's plan | `jump-to-next-lane` | — |
| Jump to the first task of the next review group | `jump-to-last-due-task` | — |
| Jump to the first task of the previous lane off today's plan | `jump-to-prev-lane` | — |
| Jump to the first task of the previous review group | `jump-to-first-due-task` | — |
| Move tab left | `move-tab-left` | — |
| Move tab right | `move-tab-right` | — |
| Move tab to left split | `window-move-tab-left` | — |
| Move tab to right split | `window-move-tab-right` | — |
| Open alt file note | `open-alt-file-note` | — |
| Open alternate file | `open-alternate-file` | — |
| Open child note | `open-child-note` | — |
| Open dash Tasks section | `open-dash-tasks` | Ctrl+0 |
| Open next group link (]N) | `open-next-group-link` | — |
| Open next link | `open-next-link` | — |
| Open parent note | `open-parent-note` | — |
| Open previous group link ([N) | `open-prev-group-link` | — |
| Open previous link | `open-prev-link` | — |
| Open template note | `open-template-note` | — |
| Open vault root | `open-vault-root` | — |
| Refresh task freshness (confirm it still looks right) | `refresh-task-freshness` | Alt+F |
| Refresh task freshness and jump to the next due task | `refresh-task-freshness-and-advance` | Ctrl+Alt+F |
| Rename current file | `rename-current-file` | — |
| Repeat last bracket walk backward ([s, [t, [w, [a, [n, or [b) | `repeat-prev-bracket-walk` | — |
| Repeat last bracket walk backward, uppercase ([S, [T, [W, [A, [N, or [B) | `repeat-prev-uppercase-bracket-walk` | — |
| Repeat last bracket walk forward (]s, ]t, ]w, ]a, ]n, or ]b) | `repeat-next-bracket-walk` | — |
| Repeat last bracket walk forward, uppercase (]S, ]T, ]W, ]A, ]N, or ]B) | `repeat-next-uppercase-bracket-walk` | — |
| Run command chip, or open in Highlights (reading task, highlight page, Gmail thread, or link in new tab) | `open-reference-pdf-in-highlights` | — |
| Send task to… | `move-tasks-to-note` | Ctrl+Shift+M |
| Show section map | `show-section-map` | — |
| Show window keys | `window-keys` | — |
| Snooze task for later today | `snooze-task` | Alt+Z |
| Split Pomodoro by type | `split-pomodoro-by-type` | — |
| Split bullets into tasks | `split-bullets-into-tasks` | Ctrl+Shift+T |
| Task card (set properties) | `set-bullet-property` | — |
| Task card: Agent | `task-card-agent` | Ctrl+Shift+A |
| Task card: Blocked by (Depends on) | `task-card-depends-on` | Ctrl+Shift+B |
| Task card: Blocks (reverse Depends on) | `task-card-blocks` | Ctrl+Shift+Alt+B |
| Task card: Linked from (task relation) | `task-card-linked-from` | Ctrl+Shift+Alt+L |
| Task card: Links to (task relation) | `task-card-links` | Ctrl+Shift+L |
| Task card: Roll by recommendation | `roll-by-recommendation` | Alt+P |
| Task types | `open-pomodoro-themes-manager` | — |
| Today walk: Jump to first task of next open Pomodoro | `jump-to-next-today-pomodoro` | — |
| Today walk: Jump to first task of previous open Pomodoro | `jump-to-prev-today-pomodoro` | — |
| Today walk: Jump to next task on today's plan | `jump-to-next-today-task` | — |
| Today walk: Jump to previous task on today's plan | `jump-to-prev-today-task` | — |
| Toggle Highlights hints | `toggle-highlights-hints` | — |
| Toggle current tab pin | `toggle-current-tab-pin` | — |
| View image or video on cursor line | `zoom-image-on-line` | — |
| Yank absolute path | `yank-absolute-path` | — |
| Yank absolute path with tilde | `yank-absolute-path-tilde` | — |
| Yank basename | `yank-basename` | — |
| Yank basename without extension | `yank-basename-without-extension` | — |
| Yank parent directory | `yank-parent-directory` | — |
| Yank relative path | `yank-relative-path` | — |
| Yank task block ID | `yank-block-id` | — |
<!-- END GENERATED: commands -->

## Snooze task (Alt+Z)

`Alt+Z` and Task Card `z` open Snooze Card. Counted `N<Alt+Z>` and batch `z` snooze cursor plus next N tasks or sibling Task Links in one card; ineligible targets skip, counted Snoozed rows refuse, uncounted `Alt+Z` is unchanged. Live links and notes move to today's Snoozed row; history links resolve from source. Re-snoozing replaces the struck row. A closed ledger history link stays. Snoozing a Next or In Progress task [confirms it for the day](https://bobs-org.github.io/freshness/#5-who-stamps). Events, blocked/closed, or ambiguous single-target uses refuse. Same-day only; **Wake now** runs `bob snooze wake`. `Esc`, `q`, or `Ctrl+[` close without writing. Hotkey conflicts keep Task Card access, omit this default, and notify.

`Ctrl+0` reuses `dash.md` tabs across windows, preferring pinned tabs and keeping the scroll position; otherwise it uses the current tab or opens one.

## Project creation

Create project note uses `_templates/new_project.md`, changing only `parent:`
through Change parent's byte-preserving planner. The template owns all defaults;
a notice warns if cached `type` lacks `[[project]]`.

## Task Card

`Space` opens the priority-previewing Task Card; `Ctrl+Shift+B`,
`Ctrl+Shift+Alt+B`, `Ctrl+Shift+L`, and `Ctrl+Shift+Alt+L` open Depends on,
Blocks, Links, and Linked from. [`Ctrl+Shift+A`](task-card-agent-runs.md#agent-key) opens
its agent. A Task Link targets its linked task; dependency,
relation, and requirement lines target their owner. Palette still opens Schema
and Record Cards; `Space` leaves those to `=`. Links and Linked from start Open;
`⌘X` (`Ctrl+X` off macOS) toggles Closed; see
[scope](task-relations.md#linking-from-the-task-card). The four stages use
`⌃B` / `⌃⇧B` / `⌃L` / `⌃⇧L` to set the pair's tie. `g` opens Tags.

## Mail Close Card

Closing a Gmail Task opens one card for the batch: only `y` confirms; other
keys keep it open, and dismissal returns to the picker. It swallows the opening
chord until keyup, ignores repeats, and names the verb in its footer (omitting
the open hint without a URL). See the
[contract](https://bobs-org.github.io/mail-close-card/).

## TODO card

Arming tasks with TODOs, or [making them from tagged
text](task-card.md#tagged-text), [asks first](task-card.md#todo-card): only `y`
confirms.

## Navigation and counts

`Ctrl+Shift+J/K` navigates Ready, In Progress, and Next `#task` lines, skipping
Blocked `[?]` tasks. On an open current or future Pomodoro entry, it moves that
Pomodoro among adjacent future entries; boundary and last-entry moves refuse.
Counts move a Pomodoro N positions or jump to the Nth circular task elsewhere.

Normal-mode Enter on a link records a file-aware jump in a 100-entry session
history shared with native jumps: `Ctrl+O` returns to the origin, `Ctrl+I`
goes forward, counts traverse, and same-note heading/block and already-open
tabs round-trip. Bank filings add `api.recordJump`.

## Where a jump lands

A jump to a task puts its headline at the top of the pane, like Vim's `zt`;
other lines scroll as before.
[Details](goto-task-uri.md#where-a-jump-lands) cover short notes and Reading view.

## Section map

Every `Ctrl+J` / `Ctrl+K` section jump shows a passive Section Map
in the jumping pane: headings at real nesting depth; a pill/rail on the current
section; a hollow ring on the section just left; `⌃J` / `⌃K` chips where each
next press lands, accented `↻` when wrapping; a `↻ wrapped` pill and `n / total`
counter in the header; exact `⋯ N more` gaps on long notes. With no current
section the counter reads `– / total`; one heading shows `1 / 1 · only section`
without chips; no headings keep `No section headers` and show no card.

Placement is margin (a wide enough gutter beside the readable-length column),
overlay at the pane's top-right, or a one-line compact strip docked at the
pane bottom when the pane is narrow or short. The map never takes focus, keys,
or clicks: any key, edit, foreign cursor move, click, pane switch, or file
change dismisses it, while wheel scrolling never does. A jump made with Ctrl
held keeps the same card until Ctrl release (or a 6 s cap), then it lingers
2 s and fades; the `Show section map` command peeks the map, without moving the
cursor, until activity dismisses it. A `role="status"` live region
announces one sentence once presses settle (`Section 5 of 12, Live preview; next
Completion; previous Capture grammar`). Out of scope: headings hidden by decorations or folding, counted
jumps, `<C-o>` burst history, Reading view, and mobile.

## Parent note

`Ctrl+-` opens the parent; `Ctrl+=` a child; `Ctrl+Shift+-` changes it.
**Open vault root** opens the vault root (`vault.root_file`, default `root.md`).
No default hotkey: macOS Option may alter `Ctrl+Alt+-` reporting, unverified in
Obsidian. There, `Ctrl+-` reports “Already at the vault root (<file>).”

Change parent preselects the current parent; typing replaces it, Backspace
suggesting current parent, grandparent, recent, then most-used. Search ranks
exact, prefix, word-start, substring, path, fuzzy; rows badge `current` /
`up a level` / `recent` with counts. **MOVES TO** / **STAYS
UNDER** previews ancestry. Albums may parent under any-status areas/projects;
records under albums.

Enter/click rewrites only `parent:` as a canonical quoted wikilink, preserving
comments and line endings; missing keys go first, absent frontmatter becomes
three lines. It refuses cycles, stale edits, unclosed frontmatter, duplicate
keys, unquotable names, and [notebook parent rules](notebook-gestures.md). No
note is created; one undo reverts.

`api.parentPicker` v1 exposes the ranking read-only (`list`, `choose`); the
editor commits through Bob's `setting.set parent`. Root-parent grouping reads
the new tree; the next `bob task reconcile` repairs inherited
`#prj_is_blocked`. See the [Cross-plugin API reference](https://bobs-org.github.io/develop/plugins/plugin-apis/).

On an exact library reference (`type: [[ref]]` under `ref/`), `Ctrl+Shift+-`
opens the home picker (no `parent:` write): hue pip, name, `under X`,
Area/Project/Inbox badge, `current`/`sub-project` chips; current pinned.
Preview via `bob ref reparent -d`; success "now lives under X". YAML Done
offers **Move the reading task to X?**; Enter applies, Esc/`q`/Ctrl+`[`
restore. No capability: put-back-only; `Ctrl+Shift+M` on the reading task.

## Deleting the current file

`Ctrl+Shift+D` immediately deletes notes created within 24 hours (including
future journals). It confirms established or unstamped notes, current/past
journals, Bob-managed files, templates, parent notes, non-Markdown files, and a
second delete within five seconds; old blank notes without backlinks or
children remain immediate. `y` / `Y` trashes the captured file, other keys keep
it, and another delete while open does nothing.
Obsidian's Deleted files setting controls trash behavior.

## Pomodoro gestures

On a Pomodoro sub-bullet, the move keymap takes that bullet and the next N
siblings with descendants into another open same-note Pomodoro, or creates one
from an uppercased, em-dash-stripped name. `=` names a destination from the
source; `=NAME` extracts every matching component of a merged source.
Duplicate destination bullets merge; moving the last owned content deletes the
source. Nested `#task` lines route to this move.

On an entry line, Enter moves/deletes the whole entry, typing renames it, and
`Ctrl+X` merges a highlighted open current/future entry in one undo: a timed
current entry survives, names combine survivor-first (keeping first spelling),
MEET entries cannot merge, and counts are ignored.

Both pickers list today's open Pomodoros first and offer recent catalog types
for destination names/renames. Catalog spelling and `+`-component swatches are
kept; near-duplicates show `like NAME`. `Ctrl+D` hides a Recent suggestion in
a reversible row, but does nothing on Today rows. Types used today only on done
or cancelled Pomodoros remain Recent; open Today types (and the renamed entry's
type) are excluded.

When `Ctrl+Shift+M` moves bullets, Enter keeps each moved task's current type
and merges any missing types into the destination's Pomodoro name. Alt+Enter
retypes the moved tasks to the destination's type; Tab cycles the chosen type
component for a composite name. When the last Task Link of a type leaves a
merged source Pomodoro, its name sheds that type and keeps the base type.
Moves, renames and splits never retype a [question](question-tasks.md#type): the
name grows instead.

Moving a Task Link out of a closed Pomodoro into one of today's open ones
[confirms its task](https://bobs-org.github.io/freshness/#5-who-stamps).

`Ctrl+S` on a Pomodoro entry line — or anywhere in its child block — splits
the selected open merged Pomodoro by type in one undoable edit. Each
top-level Task Link subtree whose task's effective type is split moves into a
new planned `- [ ] () — T` entry directly below the source, in name order,
even when a type has no links; the source keeps the remaining types. Two types
split the right one immediately (`Split FIX
out of BUILD + FIX · 2 tasks → FIX below`); three or more open a picker
titled `Split BUILD + FIX + READ` with a `BUILD stays` header, a preselected
`All · FIX, READ` row, one row per merged-in type with its hue swatch and
link count, a footer previewing the lineup (`BUILD + READ · FIX ↓`), and
`↵ split · ⇥ mark · esc` keys — `Tab` marks or unmarks type rows, `Enter`
applies the marked or highlighted row, and `Esc` cancels. Closed
entries, MEET entries, single-type entries (`BUILD has one type — nothing to
split`), and containers (`LATER holds any type — nothing to split`) are
refused with a notice and no edit. The **Bob: Split Pomodoro by type**
palette command does the same.

The **Bob: Task types** command opens the type manager, with Active, Hidden,
Possible duplicates, and All views on `Tab`.
Collision hints sit on top; rows carry today, hidden, pinned, exempt, hue, and
reappeared badges. `Ctrl+D` hides or restores the selected type, `Enter`
offers rename, color, hide, and occurrences, and single keys (`r`/`c`/`h`/`o`
with an empty filter, `1`–`8`/`a` in the color list) jump there.
Rename previews the one-commit rename before applying; occurrences lists daily
notes and opens the entry. On a rename row, the footer counts linked tasks that
will change type and reports when a destination leaves task types unchanged.
History and writes need the desktop app, where Ledger Tools reads the type
catalog through Bob's `themes` command.

The **Bob: Relation labels** command shows what each label means, flags missing
meanings, and can rename (`r`), hide or unhide (`h`), or describe (`d`) a label.
Renames, also on `Ctrl+R` in the relation-label stage, are previewed, check open
editors, and confirm merges.

## Task splitting

| `Ctrl+Shift+T` on | Result |
| --- | --- |
| Note | [Split](https://bobs-org.github.io/task-split/) into a task, stripping the [note stamp](https://bobs-org.github.io/capture/#task-note-stamps) |
| Open requirement | Carry its branch, leaving a `[>]` link with its birth minute |
| Task or drawer title | Pick rows. `Tab` marks and advances, `Enter` splits, `Esc` cancels |

Counts take siblings. Visual ranges split touched heads. A requirement’s
note carries its innermost requirement. Section bullets enter `## Tasks`.
Daily splits go to `[root::]` or the inbox. The new task keeps its ID
and links back through 🪢 **LINKED FROM**. Loose notes go in a `Notes`
drawer. Links follow [renamed IDs](https://bobs-org.github.io/task-split/#block-ids).
The cursor lands on the first task without advancing review. `Ctrl+O` returns.
Use `Ctrl+Z` locally or **Undo split** across notes.

### Bring back

Press `Ctrl+Shift+T` on the `[>]` link or plain link bullet under its task.
[Bring back](https://bobs-org.github.io/task-demote/#bring-back) previews
the requirement or note and any fields it loses. `Enter` confirms, `Esc`
keeps the task. **Undo** restores every affected note if all still match.
Requires desktop Obsidian, Bob Ledger Tools and `bob task demote`.

## Task properties, dependencies, and moves

`Space` edits scheduled, dependency, and priority properties. Priority
levels roll dates; previews show ISO date, span, distance, and rerolls. Choosing `scheduled` opens combined Reason/Work
review; its optional reason becomes a nested Schedule Log entry. A blank reason
logs `🤷 no reason given` when a task has a log, otherwise leaves it untouched.
Cancel, Schedule, and Work logs stamp `YYYY-MM-DD HH:MM`; transitions stay in
the italic lead.
Priority rolls write deterministic reasons; future dates unlink today's open
Pomodoros.
`N<Space>` edits the current and next N real tasks (or a Task Link's
linked task in its own note); counted sessions never open album Schema Card.

Dependency writes use one undoable managed ⛓️ **DEPENDS ON:** first-child line
per task. Adding an open prerequisite blocks the dependent, raises the target to
its lane, and removes the dependent's live Pomodoro links. Empty open entries
are deleted; prose-child entries and untouched placeholders remain. Removing
the last open prerequisite recovers the dependent unless future-scheduled.
`Ctrl+D` on the row deletes the line and `[dependsOn::]`, preserves other
children, and recovers immediately. Same-note hand edits mirror on cursor leave;
switching notes drops the pending pass for reconcile to heal, and malformed
lines stay unchanged. BLOCKED rows show `🔒 waits on N`,
`🔒 scheduled YYYY-MM-DD`, or `🔒 blocked`. The Depends on stage searches all
open tasks from task/dependency lines, chips, Task Links, or the `Edit task
dependencies` command; blockquotes refuse. A landed review answer advances once.

On a library reference note, `Ctrl+Shift+M` on its managed reading-task
embed (the `![[target#^ref-…]]` line) opens the same picker and
keeps the pane and cursor; other embeds fall through, as do gestures
without the capability.

`Ctrl+Shift+M` ([Send task to…](send-task.md)) moves or files the current task
and follows it. `N<Ctrl+Shift+M>` adds the next N tasks. In the [task list](send-task.md#tasks)
opened with `+`, Enter merges. For a single task, `Alt+Enter` makes it a
requirement with its block ID when Bob allows it.
Review stays put. `]s` / `[s` resumes at the task's walk neighbour. `Ctrl+O`
returns to the source, `Ctrl+I` to the first sent task; neither undoes. Moves and
inbox routes reach only areas and open projects. Open child note hides
`_generated/`.

**Create project note from task** converts an open task in an area/project;
`Ctrl+Shift+Alt+N` is a custom vault binding. On `^prj` it reverses the
conversion. Both directions preserve dates, dependencies, and children;
promotion offers successors and consumes live Today links, linking/stamping
only selected successors. An authored LINKS line travels with `^prj`; generated
BLOCKS and LINKED FROM mirrors are regenerated. Links follow every row
[both ways](https://bobs-org.github.io/projects/#promotion-links).

Bold drawers become matching headings and reverse to `- **Title**`; plain
uppercase children stay ordinary notes/tasks, managed logs keep order, and
lossy moves retain the source with a partial-result notice. Promoted
requirement titles drop
[note stamps](https://bobs-org.github.io/capture/#task-note-stamps) and
`[created_at::]`. Failed
backlink rewrites retain the project note; generated project listings are never
copied.
Project schedules propagate to residents, `#prj_is_blocked` follows `^prj`,
and Task Card dependency/schedule changes cascade to
sub-projects/[idea notes](https://bobs-org.github.io/idea-notes/) with
preimage guards and Blocked/Ready/failed counts. `dependencies.blocks_lines`
(default on) controls BLOCKS mirrors.

`Alt+N` commits Ready to Next or releases Next/In Progress to Ready on the
current plus N tasks (or linked task plus N siblings), unlinks released tasks
from Today, and reports NEXT/PENDING/[REVIEW](agent-walk.md#the-review-lane)
counts and cap advice. Inbox tasks ask for
a destination first; Pending release keeps its Work Log prompt first. The
picker offers `commit to Next` / `release to Ready` (`N tasks · then …` when
counted); `↵` applies and moves, `⇧↵` applies in place, and `Esc` cancels.

Log Recall (`USED BEFORE`, see the
[contract](https://bobs-org.github.io/log-recall/)) covers Work prompts
(schedule-review via `Tab`, schedule-work-log, lane-release, cancel), Rotten
keeps (single, decay-card Stay, batch), and the successor inline cancel field.
`Ctrl+N` / `Ctrl+P` fill a history row; `Esc` first restores the typed draft.

## Wikilink completion in prompts

Typing `[[` in a Bob-owned prose field opens a **LINK** band in the recall
slot or under the field: Work summary, Task Card
[reasons](task-card.md#links-in-reasons), Move to Next, Release task, Keep
reasons, the successor cancel reason, notebook Summary, Bob Mail's email task,
[Intention Card](intention-card.md) fields, and
[Record Card](record-card.md#wikilink-completion) stages.
Rows rank like `bob capture-complete`; a note row inserts its path
(`[[2026/2026-11-21]]`), and `[[#…` resolves against the task's note.
Completion never writes the vault. Identifiers, filters, code, and `\[[`
stay literal; paste, IME, and caret moves never open the band.

| Key | Band open |
| --- | --- |
| ↓ ↑, Ctrl+N/P | Move; never wraps. |
| Enter, Tab | Insert; never submits. Zero-row Enter closes. |
| Shift+Enter | Textarea newline; input inserts. |
| `#` `^` `\|` | Heading, block, or alias stage. |
| Esc, Ctrl+[ | Close only the band; `q` types. |

USED BEFORE hides while the band is open; Ctrl+[ mirrors Esc when closed.
Unresolved complete links show a faint hint; Enter still submits.
`((` also completes tasks; see [Task links in prompts](block-id-prompt.md#task-links-in-prompts).

## Review walk

`Ctrl+Alt+J/K` walks the tiered freshness review queue PRE → GMAIL → NEW →
PROJECTS → REVIEW → REF → PENDING → NEXT → RECURRING → TICKLER → ROTTEN → POST
vault-wide, wrapping with notice. GMAIL holds due email tasks, REVIEW due PENDING
tasks whose agent waits on you, and REF due reading tasks; keys act as in each
task's own group. A REVIEW landing names the agent; [`Ctrl+Shift+A`](task-card-agent-runs.md#agent-key) opens
it, like [`]a`](agent-walk.md). Finishing a task passes over REF
[reports about to close](../../develop/plugins/plugin-apis.md#closeafter-v1) with
it; `[s` reaches them. Except in PRE and POST, a note's due rows walk together.
`N]s` / `N[s` jump N entries in one landing. `]s` / `[s` away from the current
review task first return to it; `<C-o>` goes back, and the next press steps on.
`[S` / `]S` jump to the first due task of the previous / next occupied review
group, cycling, without that return. With no origin, `]S` enters the first group
and `[S` the last. `N]S` / `N[S` move N occupied groups. Vault mappings bind them
to the legacy command IDs `jump-to-first-due-task` / `jump-to-last-due-task`.
Before switching notes in one pane, the plugin saves and verifies the editor
against disk; failure keeps the note open. If the new note shows the previous
text, the walk stops with an eight-second warning. Bob rechecks disk after
Obsidian's save debounce. Other-tab landings (and links from pinned tabs) skip
this. See “Clobbered notes” in vault-git-sync.

`Alt+F` and `Ctrl+Alt+F` stamp the cursor task or dedicated Task Link target
through Ledger Tools' `keepLine`; a count adds the next N targets. An exact due keep counts once per review day on its rung (WIP, Next,
Ready, or P-level); uncounted keeps preserve the streak. A never-stamped WIP or
Next task counts from its first due keep. A row moved by an earlier answer still
asks when its exact text is unique in the queue and note. A due WIP (`[/]`) keep
asks “Why keep it in WIP?” and a due Next (`[*]`) keep asks “Why keep it in
Next?”, each with its rung allowance (`keep 1 of 2 in Next`; `keep 2 of 2` names
the decay card for Ready). The prompt shows per-rung tallies, previews the exact
entry, and lists up to three earlier reasons. Every counted keep writes one
rung-qualified Rotten Log entry (`kept N× in WIP / in Next / in Ready`, `kept N×
at P2`) under `🥀 **ROTTEN LOG**` in the same undo step as the stamp; a blank
Enter logs `🤷 no reason given`. A counted keep whose entry cannot be written
(duplicate `🥀 ROTTEN LOG` markers, unreadable history) writes nothing. Esc
writes nothing and retains the walk position. Alt+F stays, while Ctrl+Alt+F
advances after a landed walk answer. On other lines, `Alt+F` opens the Bank Flag
Card (`api.bank` v3 `claimRowFlag`); `Ctrl+Alt+F` is task-only. P-level rungs use
the configured label (like P2), never `[priority::]`. A note or day
that changes while a prompt is open refuses the write. Freshness gestures never
ask for or write a Work Log summary.

NEW, early/FRESH, Today-linked, REVIEW, PROJECTS, recurring, checklist, closed,
and unblock-tickler rows stamp without a prompt, count, or log entry. Early and
Today-linked keeps show “early · not counted”; REVIEW keeps,
“in review · not counted”, even at their limit. Generic human stamps clear the
keep streak, not the log.

A single exact, due, at-limit task opens the decay card
before any keep-reason prompt. The card follows the task's rung:
Enter steps WIP → Next → Ready → the configured priority ladder, the
bottom level rolling in place; Alt+F opens the in-card Stay reason stage.
Ready also offers Less often and explicit level picks; every rung offers
Reword and Drop. Step, Stay, and Drop write a dated rung-qualified Rotten Log event with
the task change in one undo step; Stay also stamps and clears the keep
count. Lane steps write no Work Log. The card header shows per-rung tallies (`🥀 WIP 2 · Next 1 · last
Nov 28 14:32 — <reason>`, `last Oct 16` before stamps) when the task has logged keeps. Esc returns from the Stay
stage to the choices; a second Esc writes nothing. If the card is
unavailable, the keep uses the reason prompt.
Counted `N<Alt+F>` and Task Link sessions show one Keep reason prompt when
counted keeps are present; Enter writes one rung-qualified
entry per counted target. Ready at-limit targets skip unstamped and unlogged
with `N needs a decision`; duplicate Task Links count once.

Desktop `Ctrl+Enter` on a planned task or link may offer
[Took](task-status-cycler.md#recording-time-with-the-took-card) after Mail
confirmation. `Enter` records five minutes, `0` skips time, `Esc` cancels.
A landed close advances once after successors and recording, even on
recording failure. A `Ctrl+J` pin parks the walk instead. Cancellation and
off-landing closes stay put. Bob's optional Gap Note offer follows navigation.

On PRE/POST landings, `Ctrl+Enter` completes and advances within the group.
Last PRE follows `]s`, staying on wrap to a skipped chore. A 1.5 s guard
swallows repeats. POST ends without wrapping. `Alt+F` completes in place,
`Ctrl+Alt+F` completes and advances. Both refuse RECURRING with a notice.
There, `Ctrl+Enter` completes and `Ctrl+Shift+Enter` links Today, advancing once.
Stage finishes add `· STAGE ✓` without pausing. Resolving a landing advances
once. Only `Alt+N` also advances from any due row, excluding PRE/POST and
RECURRING.

An unprioritized row previews `Alt+P set P1 · 2–7d`. `↑`/`↓` and
`Ctrl+N`/`Ctrl+P` move the successor picker's highlight without marking. There,
`Tab` toggles and advances; empty-filter `Space` toggles in place; filtered
`Space` types. `Ctrl+Shift+Enter` retargets via Block ID Prompt in order;
cancel or unavailable/changed sources preserve overrides, marks, and
selection. Enter merges the type; Alt+Enter retypes. Picker v4 stages
Done/Cancel (`Ctrl+X`/`Ctrl+Shift+X`; repeat clears) and Pull in (`Tab` or
empty-filter `Space`); `Ctrl+A` skips, Enter applies, and two-step Esc
discards. v5 adds a `Ctrl+J` pin; promotion lands it, merge withholds it. v6
puts requirements first: `Ctrl+X` Met, `Ctrl+Shift+X` Drop (optional Log
Recall), `Ctrl+Shift+T` Carry, `Space`/`Tab` Carry+pull in; `Ctrl+J` pins
for navigation. Requirement rows start with the shared diamond —
hollow for pending and staged Met, red slashed for Drop, green arrow for
Own task or Pull in; headings carry a pending mark. Requirements-only cards
use the diamond icon.

The Task Card's Review every action sets or clears `[refresh:: N]` through the
ledger-tools stamper, reading lane intervals with the task's own refresh kept
as the once-Ready return value.

## Today walk

`]t` / `[t` step through open `#task` definitions linked under today's open
Pomodoros (`api.todayWalk` v1) in first-occurrence ledger order, wrapping;
`]T` / `[T` jump to the first walked task of the next / previous occupied
open Pomodoro, cycling (mid-Pomodoro `[T` jumps to the previous group).
`N]t` / `N[t` and `N]T` / `N[T` take counted steps. No default hotkeys are
registered; the vault vimrc maps all four.

Origin tiers: (1) walked task under cursor; (2) today's `## Pomodoros` (Task
Link dives onto that task; open header or non-link child enters its edge);
(3) live same-day anchor; (4) surviving ledger neighbor after close, unlink,
or snooze; (5) cold start (forward enters the running Pomodoro first, else
the first task; backward enters from the end).

Landing toasts wear the group hue, merged swatches, `▶` running badge/range,
group/overall rank, dot rail (`≤ 30`) or proportional bar (`> 30`), lane
chip, Work Log or created date, `◌ off-clock` / `+N more` / `Also ▶ …` /
`↻ wrapped`, and `[Ctrl+Enter] done · [Alt+Z] snooze` (`[Ctrl+Shift+B] deps`
when Blocked; no snooze on Events). Empty cards show `No plan yet` or
`Today clear` (with wake time or unresolved count). Read-only and isolated:
never stamps, creates notes, auto-advances, or mutates `]s` / `]w` state,
and pauses while `]s` is busy.

## Lane walk

`]w` / `[w` walk PENDING (`[/]`), NEXT (`[*]`), and READY (`[ ]`) tasks off
today's plan (matching `dash.md` PENDING/NEXT/READY sections; NEW and ROTTEN
stay with `]s`) in dash/file order. Each press steps from cursor, same-lane
anchor, or anchor tuple (keeping cross-lane anchor's lane), else first (`]w`)
or last (`[w`), wrapping; `N]w` / `N[w` take N steps.

`]W` / `[W` jump to the first task of the next / previous non-empty lane,
cycling (mid-lane `[W` lands on the previous lane's first task); `N]W` /
`N[W` take N lanes, and single-lane jumps mark wrap.

Landings show a lane-colored toast with lane pill, `laneRank of laneTotal`,
`rank/total`, walk rail (dots `≤ 30`, split bar above), title, note, Work Log
or created date, and `Ctrl+Shift+Enter today · Alt+N release` (`Alt+N next`
on READY with READY's blue and `[ ]` glyph). Empty states show `Ready tasks
are waiting in review` (`REVIEW n`), `Lanes clear` (`TODAY m`), or `No
Pending, Next, or Ready tasks`. Read-only; never advances `]s`.

## Bank walk

`]b` / `[b` step parsed-amount bank rows vault-wide (`(date, path, line)`
order; `N` rows with a count). Scope: WAITING while any row waits
(oldest-first), else ALL. `]B` / `[B` jump to the next / previous occupied
day's first scope row (duplicates merged across months; from mid-day `[B`
takes the previous day). Steps wrap (`↻`).

Origin: cursor, daily note, live anchor, else oldest waiting or newest day.
Lands on the payee (`<C-o>`; one stale re-plan). Toast: scope, position, day
rail, day and amount, month and hint (`Ctrl+Enter file` waiting, `]} next day`
in ALL). Never writes or runs `bob`; no-ops with the Category card open.
(Vim's `[b` is `:bprevious`; here it walks bank rows.)

## Link walk

`]n` / `[n` step to the neighbouring note; `]N` / `[N` jump to the first
note of the neighbouring group. One resolver answers the keys, the
repeats, the walker-footer links panel, and the card rail. Authored
nav-line links win (`‹`/`›` or `prev`/`next` for steps, `«`/`»` for
groups); otherwise Ledger Tools derives the stop and writes nothing.

Daily notes and periods walk the calendar. Records walk the album ring
(`walk_by` groups when set). Tracks walk the field ring, wrapping;
`]N`/`[N` jump fields ([Track Card](track-card.md)). Area, project,
notebook, and prose notes
(including legacy `[[article]]`) walk **tree** rings: same-type siblings
under one resolved `parent`, wrapping, in catalog order, with open and
closed projects in separate lanes (`^prj` `x`/`X`/`-` is closed). `]N`
tours occupied parents in outline order (each parent before its
children, children in cabinet order). `done/`, `_templates/`,
`_conflicts/`, `area.md`, `project.md`, `bank.md`, and the vault root
(`vault.root_file`, default `root.md`) never walk. Sentinels `[[area]]` /
`[[project]]` are **Top level**, never members or `↑` targets. The exact vault
root is a **Top level** ring parent whose `↑` opens it using its stem. Derived tree stops open only existing notes.

Inline-code links and doubled arrows never step. Tree steps require a nav line;
calendar and record steps may match in body. Distinct «/» destinations refuse.
Empty rings/tours show the tree reason (`bar has no parent — Ctrl+Shift+-
sets one`; `foo holds every open project — ]n walks them`). The rail is the
card floor, below every cabinet.

## Bracket repeat

`]]` repeats the last bracket-walk family forward and `[[` backward, whichever
way the last walk moved. The active type is:

| Type | Keys that set it | Commands and other surfaces |
| --- | --- | --- |
| `s` | `[s` / `]s`, `[S` / `]S` | `jump-to-next/prev/first/last-due-task`; `Ctrl+Alt+J/K`; the Ledger Tools walker footer's `s` review panel |
| `t` | `[t` / `]t`, `[T` / `]T` | `jump-to-next/prev-today-task`, `jump-to-next/prev-today-pomodoro`; the Ledger Tools walker footer's `t` today panel |
| `w` | `[w` / `]w`, `[W` / `]W` | `jump-to-next/prev-lane-task`, `jump-to-next/prev-lane` |
| `a` | `[a` / `]a`, `[A` / `]A` | [Agent walk](agent-walk.md) |
| `n` | `[n` / `]n`, `[N` / `]N` | `open-prev/next-link`, `open-prev/next-group-link` |
| `b` | `[b` / `]b`, `[B` / `]B` | bank rows/days; the `b` panel |

Record notes carry Bob-maintained walk links; `[n` / `]n` never create missing album records.

Family commands select their family; `[N` / `]N` select `n`. `]]` / `[[` then
step, while `]}` / `[{` jump groups. Task and bank walks consume Vim counts;
link navigation ignores them.

**Uppercase repeat.** `]}` / `[{` repeat the family's uppercase jump.

| Active family | `]}` runs | `[{` runs |
| --- | --- | --- |
| `s` | first task of the next occupied review group (`]S`) | first task of the previous occupied review group (`[S`) |
| `t` | first task of the next occupied open Pomodoro (`]T`) | first task of the previous occupied open Pomodoro (`[T`) |
| `w` | first task of the next lane (`]W`) | previous lane (`[W`) |
| `a` | first task of the next agent group (`]A`) | previous agent group (`[A`) |
| `b` | first row of the next bank day (`]B`) | previous bank day (`[B`) |
| `n` | next group head (`]N`), existing only | previous group head (`[N`), existing only |

`N]}` / `N[{` take the same counts as the jumps above. With no type, both show
the empty notice. Family `n` ignores counts, including `N]N`.

See [Link walk](#link-walk) for tree rings and matcher. Missing periods
use `api.periodNotes.ensureNote`; missing dailies use their template.
Pre-adoption ghosts never create; missing album records remain syncing.
`]}` / `[{` only open existing notes. Without Ledger Tools, authored
navigation still works.

The family persists per device and vault. Before selection, repeats show
`Nothing to repeat yet — press ]s, ]t, ]w, ]a, ]n, or ]b first`. Repeats add no toast.

Only the family command callbacks and a click on a footer letter record a
type. Direct internal advances, stale retries, the decay card, `Ctrl+Alt+F`,
PRE/POST `Ctrl+Enter`, `jump-to-next-open-task`, section-header commands, and
`[<Space>` / `]<Space>` blank-line insertion do not record one. `]]` / `[[`
and `]}` / `[{` do not change the selected type and never write notes,
stats-journal events, freshness stamps, or local storage.

### Footer indicator

Desktop status bar shows `[[ s t w a n b ]]` with the active walk lit (no
thumb when unset). Repeats flash directional glyphs; cold presses flash every
letter. Clicking a letter only selects it: no walk, no focus change.

Publishes via nav `api.walkMode` v10
([API](https://bobs-org.github.io/develop/plugins/plugin-apis/)). `s` marks due
review rows (PRE/POST cyan, ROTTEN orange), `t` a red TODAY badge, `w` an
over-limit lane, and `b` waiting bank rows; `n` has no mark. Off its family a
mark is a dot, on it letter ink; `a` shows a count. Selection changes
and setup fire the doorbell; attention never does.

## Relation-label stage

The Links and Linked-from relation-label stage marks configured cancel,
complete, and merge labels with `⊘ cancels`, `✓ completes`, and `⤵ merges`,
including labels with no previous use; Return reads `↵ link & merge` for a
merge label. Rows show each label's meaning; a
[new label](task-relations.md#naming-a-new-label) needs one first.
Cancel and complete previews, counted confirms, inverse labels,
and hand edits follow
[Links stage and closing labels](task-card.md#links-stage-and-closing-labels).

Committing a merge label saves the open notes, previews through
`bob task merge --dry-run` (Bob Ledger Tools `api.taskMerge`, desktop only), and
fills the consequence strip: `⤵ Merges “S” into “T” · copies N notes · cancels “S” · …`,
plus the [agent it stops](agent-stops.md). When the preview reports offers, the
successor offer picker opens. An **Undo merge** notice follows. Undo restores every
note that bob wrote, or none, and names any that changed since. When it isn't
possible, the notice says why. Merging two or more sources waits for a second Return
behind the same batch banner, and so does a preview that changed. An already-closed
source takes the plain relation with `Already Cancelled · link only`,
and mobile shows `⤵ merging needs the desktop app` and writes nothing.
When a source or the target has no `^block-id`, Return first runs the
new-block-ID prompt for each one, sources first, prefilled from the task text. The relation field then returns
and the merge previews as usual. Escape at a prompt closes the picker, and
IDs already confirmed stay. See [Task relations](task-relations.md) for the
behavior.

## Notes, tabs, and keyboard layers

Opens related notes/tabs, preserves pinned tabs on sibling close, and registers
read-only `obsidian://bob-goto-task` and `obsidian://bob-open-notes` handlers
that place external picks without vault writes. In Vim normal mode, `Z` opens
cursor-line media in a viewer (see [image-zoom](image-zoom.md)); only `r`
writes, replacing the picked link.

Keyboard layers:

- **Registered palette commands with defaults** are listed in the generated
  table above (`Alt+N`, `Ctrl+0`, `Ctrl+Alt+J/K`,
  `Ctrl+Shift+M`, `Ctrl+Shift+B`, `Ctrl+Shift+Alt+B`, `Mod+Y`, `Alt+F`,
  `Ctrl+Alt+F`). No `hotkeys` field means no registered default, not no keyboard behavior.
- **Custom vault bindings** live in the vault's `.obsidian/hotkeys.json` or
  `obsidian_vimrc.md`, not in this plugin. The vimrc maps `Z` to
  `bob-navigation-hotkeys:zoom-image-on-line`, `[n` / `]n` to previous/next
  link, and `[[` / `]]` and `[{` / `]}` to repeat commands; the vault binds
  `bob-navigation-hotkeys:open-reference-pdf-in-highlights` to `Meta+Enter`.
  A registered default would lose to Obsidian's built-in `Mod+Enter`. Do not
  re-record this binding in Obsidian Settings on a Mac: Obsidian may save `Mod`,
  claiming `Ctrl+Enter` elsewhere.
- **Meta+Enter:** run the command chip the cursor targets through Bob Chips
  `api.commandChips.runAtCursor`; a run or refusal ends the chain
  ([⌘↵ and the hint](bob-chips.md#and-the-hint)). Otherwise open Highlights
  targets, then Gmail context through bob-mail `api.mailOpen` v1, then
  Obsidian's link opener. Missing APIs fall through; `⌘↵ Highlights` marks it.
- **Editor and Vim handlers** act below the palette layer. `\s` pins the
  current tab (Ledger Tools owns `\p` for Pomodoro increments). `=` opens
  card editors; `-0` toggles Properties; `-` arms the
  [cabinet pick](cabinets.md); `+` opens the
  [Property Editor](property-editor.md). A vimrc `=` map never fires on card
  notes.
  Exactly `Ctrl+S` with no Shift, Alt, or Meta inside a Pomodoro block of the first
  `## Pomodoros` section splits (stopping propagation only when it acts),
  with an `editor:save-file` callback fallback; everywhere else the key
  reaches Obsidian untouched (Save on Linux, nothing on macOS); the
  `split-pomodoro-by-type` palette command has no default.

- [Window keys](window-keys.md): `Ctrl+W` then `h`/`l`/`w`/`1`–`9`/`H`/`L`/`v`.

## Immediate task settling

Lane, cancel, freshness/decay, card, schedule, priority, and status-changing
dependency/relation writes settle each touched note: future schedules block
locally, status groups move, and badges refresh. Moves and splits settle both
notes. Children keep their authored order; global reconciliation remains separate.

Gesture and regroup share one editor undo. Cross-note Undo restores guarded
recorded bytes. A cursor inside the task stays on its physical line; `Ctrl+O`
reaches the task's new location, even after the walk advances. Walk answers,
move destinations, and pinned successors keep focus rules, resolving by identity.

Navigation commands flush pending status cycles before reading targets.
`Ctrl+Shift+M` task moves also rewrite `[[<home>#^flag-...|⚑]]` links inside
`bank/YYYY-MM.md` to the new task home.
Without a compatible Ledger Tools provider, gestures retain their legacy
writes; stale editors and changed preimages still refuse.
See [taskSettle v1](https://bobs-org.github.io/develop/plugins/plugin-apis/#tasksettle-v1)
and [note-local settle](https://bobs-org.github.io/task-status-hooks/#writers-settle-note-local-structure).

## Undo history and disk reloads

Disk rewrites by vault-sync, bob, Mac Capture, or another plugin stay out of an
open note's undo history. Redo survives; `u` undoes your last editor change.

## Reloading the app (⌘R)

Bob's `app:reload` wrapper covers Cmd+R and Obsidian's palette entry. It saves dirty views and pending config, then drains the adapter for up
to three passes. On save failure or a four-second timeout, a sticky notice holds
reload. Press Cmd+R again within 10 seconds to force it.

## Settings

Honors shared bob config (`plan:` lane caps, `freshness:` decay and intervals, and
`dependencies.blocks_lines` for BLOCKS mirrors) and per-note
`task_refresh` (the owner's for an [idea note](https://bobs-org.github.io/idea-notes/)).

## Related

- [Copy card](copy-card.md) — copy paths, links, block IDs and templates.
- [Task Card](task-card.md) — property editing controls and scheduling input.
- [BLOCKS dependency mirrors](blocks-mirrors.md) — reverse dependency rows.
- [Go to task URI](goto-task-uri.md) — open a note at a searched line.
- [Open notes URI](open-notes-uri.md) — open a batch of notes.
- [Open reference PDF in Highlights](highlights.md) — open reading PDFs.
- [Image and video zoom](image-zoom.md) — inspect cursor-line media.
- [Templater new-note trigger](templater-trigger.md) — device-local trigger handling.
- [Cross-plugin APIs](https://bobs-org.github.io/develop/plugins/plugin-apis/) — navigation and successor interfaces.
- [Task move](https://bobs-org.github.io/task-move/) — the move semantics
  behind `Ctrl+Shift+M`.
- [Task dependencies](https://bobs-org.github.io/task-dependencies/) — the
  Depends-On line and BLOCKS mirrors.
- [Task status hooks](https://bobs-org.github.io/task-status-hooks/) — how
  lane changes reconcile.
- [Projects](https://bobs-org.github.io/projects/) — project notes and
  `^prj` scheduling.
- [Freshness](https://bobs-org.github.io/freshness/) — the review queue and
  stamp model.
- [Plan](https://bobs-org.github.io/plan/) — the NEXT/PENDING caps reported by
  lane toggles.
- [Block ID Prompt](block-id-prompt.md) — the Today-link picker this plugin
  retargets.
- [Task Status Cycler](task-status-cycler.md) — the completion gestures the
  walk hands off to.
- [Bob Ledger Tools](bob-ledger-tools.md) — the marks, chips, and freshness
  state this plugin renders through.
