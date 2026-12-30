---
title: "Task relations"
description: "How 🪢 LINKS and LINKED FROM rows render as live chips, and how the Task Card links tasks."
---

A task relates to another task with an entry on its `🪢 **LINKS:**` line. The
reverse `🪢 **LINKED FROM:**` line is generated output: reconcile rebuilds it
from other tasks' LINKS lines, so edit the source side and let the mirror
converge. A plain relation leaves both tasks alone. Committing a configured
[cancel label](https://bobs-org.github.io/task-relations/#17-cancel-labels)
cancels the source. A [complete label](https://bobs-org.github.io/task-relations/#18-complete-labels)
such as `implemented by` marks it Done at commit time. A [close-after label](#finishing-a-waiting-task)
can finish it later.

Both rows render as live chips in Live Preview and Reading view from the
relation index (`api.relationIndex`), never the stored mirror:

- Labels show as muted small-caps pills on the arrow side: `‹label› → (chip)`
  on LINKS, and the inverse phrase (`closed after` reads `closes`,
  `merged into` reads `merged from`, `inspired by` reads `inspires`) on LINKED FROM, otherwise
  `(chip) · ‹label› → this`.
- Hovering a label pill shows which way the link is stored, then what the
  label means: `this task — duplicate of → “Plan the trip”`. The task that
  holds the link comes first on both rows, because the sentence is about that
  task. Screen readers get the same text. A label without a sentence shows only
  the link. A sentence changed elsewhere appears once Obsidian regains focus.
- A stored entry that is no longer live is dashed with the tooltip
  `No longer links here · refreshes on the next reconcile`. A live edge
  missing from the text is appended in canonical order. A target that cannot
  be resolved is a dashed `⚠ ^id not found`.
- A saved copy under an exact `_conflicts` path segment is not indexed as a
  live relation or mention source or target.
- Three or more closed chips collapse to `✓×N`, which expands on click.
- Closed and archived targets are dimmed and never struck; `#hide` tasks are
  muted. Colour carries status, never direction.
- A chip whose target or source is an Event Task names it `HHMM-HHMM Title`,
  dropping the calendar, video, and location link markdown and fields; the
  40-character cut still applies.
- With nav `api.relations` v1 present, a trailing ＋ opens the Links /
  Linked-from stage and a hover × on each live chip removes the link
  (`Unlink ‹name›` on LINKS, `Remove the link from ‹name›` on LINKED FROM).
  Without it the rows stay navigation-only.
- The shared `toggle-dependency-chips` command covers both rows.

Without this plugin, both lines still read as English.

## Finishing a waiting task

With `closed after` in `relations.close_after_labels`, put
`closed after [[work#^build]]` on the report task's LINKS line. Finishing
**Build it** with `Ctrl+Enter` can then show
`✓ Build it · also closed “Some report”`. The report counts as read in the
reference library. Adding the link leaves the report open, even if Build it
is already Done. A queued report that arrives later stays open too.

In **Links to** or **Linked from**, press `Ctrl+Enter` to choose a label.
Configured close-after labels carry the grey `✓ completes later` badge,
even before their first use. Highlight one to see what it will do below
the list. Bob can show any of these messages.

- `✓ Completes “Some report” when “Build it” is done`
- `✓ Completes “Some report” when “Build it v2” is done · it replaced “Build it”`
- `“Build it” is already closed · “Some report” won't close by itself`

If Bob cannot resolve the pair, the badge stays visible. Enter still saves
the link the usual way. On **Build it**, the incoming link reads
`🪢 linked from   closes (○ Some report)`. The report keeps `closed after`
on its own LINKS line.

Bob waits for **all** the task's close-after links. A merge or a label that
moves dependents redirects the wait to the replacement. Cancellation without
a replacement leaves the report open and names it. If finishing would need
your input, Bob explains why the task stayed open. See
[the full rule](https://bobs-org.github.io/task-relations/#25-close-after-labels)
and [how to undo a close](task-status-cycler.md#undoing-a-close-after-finish).

An absent or empty list disables the effect. If a label already has another
effect, Bob skips it in this list. A pair has one label, so changing it to
`implemented by` completes the report immediately when that label is configured
to complete its source.

A direct checkbox click, a phone edit, calendar settling and reconcile leave
waiting tasks alone. To repair a missed finish, run
`bob task close-after work:build`. Add `--dry-run` to preview the change.

## Text mentions

A block link inside a task's own text (`[[note#^id]]`, embedded or struck
too) derives an inert `[[S]] (💬 mentions)` entry on the target's LINKED
FROM line, reading "S mentions this". The full contract — vocabulary, M1–M8,
projection, storage and the reserved `💬` label, identity, minting,
lifecycle, uncertainty, inertness, the kill switch, and the visual design —
lives in [bob's task-relations §19](https://bobs-org.github.io/task-relations/#19-text-mentions);
this plugin implements the live side of it.

- The live index (`api.relationIndex` v2) scans task text under M1–M6 from
  the shared MN vectors, resolves targets exactly as relations do, and
  applies M7 precedence: a dependency joining the pair drops the mention
  row, while a LINKS entry for the pair keeps the relation row and marks it
  `alsoMentioned`.
- `incoming()` and `outgoing()` keep returning relations only, so no v1
  consumer can offer a removal it cannot perform. New in v2:
  `linkedFrom(path, blockId)` returns typed rows — `{kind: "relation",
  source, label, alsoMentioned, …}` and `{kind: "mention", source, display:
  "mention"|"embed", count, occurrences: [{line, ch, site, excerpt}]}` —
  and pure `scanMentions(content, path)` returns that note's resolved
  `(S, T)` pairs with their occurrences for nav's courtesy write.
- `labelSuggestions` never includes the reserved `💬 mentions` spelling.
  On LINKS any `💬…` label is malformed; on LINKED FROM exactly `💬 mentions`
  is a typed mention entry and any other `💬…` label is malformed.
- `relations.linked_from_mentions` (default `true` in
  `~/.config/bob/config.yml`) gates everything: when off, no mention rows
  are published and `scanMentions` returns `[]`. Chips for mentions render
  in the next phase; this phase only indexes.

Nav writes and shows mentions once the index is live. When the cursor
leaves an edited line and the note's mention pairs changed, nav converges
each changed target's LINKED FROM the same way reconcile does (M7, minting,
uncertainty, both switches): same-note targets join one annotated
transaction, cross-note targets go through checked follow-ups, and nothing
is ever announced — reconcile heals what the burst misses. A `💬`-first
label is refused everywhere a label can be typed (Links and Linked-from
stages, label management, rename) with `💬 is reserved for text mentions`.
The generated-line notice now reads `🪢 LINKED FROM is generated from other
tasks' LINKS lines and text · change it with Ctrl+Shift+Alt+L`.

In the Linked-from stage, mention rows carry the `💬 mentioned in` /
`💬 embedded in` pill, the quoted excerpt subtitle, and the source note.
`↵` opens the source at the first occurrence; toggling or removing a
mention row is refused with `💬 This comes from a link in ‹S›'s text · edit
it there (↵ opens it)`. Footer hints follow the selected row's kind, and
`⌃↵` on a mention row adds a relation for that source, which replaces the
mention entry by identity. Removing a relation whose source still mentions
the target — `removeLink`, the chip `×`, or Links-to `Ctrl+D` — downgrades
the entry to `(💬 mentions)` instead of deleting it, with
`Unlinked ‹S› · it still mentions this task in its text`. The Task Card's
`Linked from…` count reads `N · ‹first name›` for relations only,
`M 💬 · ‹first name›` for mentions only, and
`N · R relation(s) · M 💬` for both.

## Linking from the Task Card

The Task Card's `Links to…` row (`l`, after `Blocks…`) shows
`N · <first label> <first target> +K` from the owner's LINKS line. Its
`Linked from…` row (`⇧L`) shows the counted source tasks from the live
relation index when ready; its detail stays empty while unavailable. Both
actions work on open and closed tasks. `Ctrl+Shift+L` (command
`bob-navigation-hotkeys:task-card-links`) opens Links to, and
`Ctrl+Shift+Alt+L` (command
`bob-navigation-hotkeys:task-card-linked-from`) opens Linked from. On
either relation line, `Space` opens the owner's matching stage.
On a dedicated Task Link, the L chords open the linked task's matching stage
after focusing its note; read-only linked tasks are refused before focus.
`N<Ctrl+Shift+L>` on Task Links opens the first resolved linked task's Links
stage and reports that it opened the first of N linked tasks. The Task Card's
Links to and Linked from rows on a Task Link use the same focus-and-open path.

Both relation stages start Open. `⌘X` on macOS or `Ctrl+X` elsewhere toggles
Closed while the list has focus; a highlighted filter selection keeps native
Cut. Closed shows an amber `✓ Closed` pill and a newest-first subtitle.
The footer hint toggles both ways. Scope survives `~` / `=` direction flips,
the relation-label stage, Add Block ID, and background refreshes. CURRENT is
unchanged in both scopes. A toggle keeps Tab marks, disarms an armed `⇄`
confirm, and selects the first candidate instead of CURRENT.

The Links stage title reads `🪢 Links · <task>` with the subtitle
`Links to K · searching P open tasks · ⇥ to mark several`; it no longer says
`does not block`, because a Blocks-stage gesture can create that dependency.
CURRENT holds the outgoing links with label pills in authored order. RESULTS
follows the active scope and ranks matches by score. Open contains only open
tasks outside `done/`; Closed contains non-open tasks and `done/` archives,
ordered by score, `#hide` last, dated rows first, close date and same-day
`closed_at` newest first, note path, then line. Closed rows show Done or
Cancelled date badges, and `done/` rows show a quiet Archived badge. RESULTS
also covers Event Tasks from daily notes:
each one is named `HHMM-HHMM Title`, equal-score meetings list newest day
first, and typing `events` narrows the list to meetings. An empty Closed
filter uses the same close order; closed Event Tasks outside the owner's note
are not listed. Linked from Closed lists only editable closed tasks in living
notes, never `done/` archives or daily notes. When an active scope has no
match, a nonselectable message offers the matching count in the other scope, for example
`No open tasks match “q” · ⌘X shows 2 closed`. If neither scope matches, it
says `No tasks match “q”`. A Linked from Closed miss instead reads
`No editable closed tasks match “q” · archived tasks are read-only (~ flips to Links To)`
and offers no toggle; an empty filter drops `match “q”`. The message also shows
below CURRENT rows. The stages never merge history on a miss. See the
[Task picker scope](https://bobs-org.github.io/capture/#task-picker-scope)
contract. All four stages also find a task by [its agent](https://bobs-org.github.io/agents/#find-task):
type a bead or an agent's name, such as `sase-281`, and the row shows the ID it matched
after the title. A strong ID match ranks above title matches. `↵` links (or
unlinks on CURRENT), `⌃↵` opens the relation field (or relabels on CURRENT),
`⇥` marks several, and id-less targets run the block-ID prompt once on apply.
An Event Task in the previous daily note links with no mirror, plus the suffix
`· previous daily note: 🪢 LINKED FROM follows after rollover`; an id-less row
there is disabled. Shift+Enter in those stages does nothing.
Typing `~` anywhere in the Links /
Linked-from filter flips the stage in place, keeping the filter text, caret,
and scope; counted sessions refuse the flip to Linked from with `Linked from
needs a single task`. The relation field offers suggestions from
the live index with a live `S — ‹label› → T` sentence; an empty field
commits a plain link. Same-note writes share one undo entry; cross-note
mirrors follow best-effort with a `· 🪢 LINKED FROM not updated` suffix when
they cannot.

All four Task Card stages show the other tie on each eligible row in a
trailing pill cluster: `⛓ prerequisite` (this task waits on it), `🧱 dependent`
(it waits on this task), `🪢 linked` (plain link out), and `🪢 links here`
(plain link in). A stage hides its native tie; the dependency stages also show
labelled relation pills. Incoming relation pills use `api.relationIndex` and
are omitted when that index is unavailable. When Enter converts a tie, the
row badge reads `⇄ add`, `⇄ block`, `⇄ link`, or `⇄ link here`. Inside any of the four stages, `⌃B` sets the pair to owner-waits, `⌃⇧B` to other-waits, `⌃L` releases to a plain link out, and `⌃⇧L` releases to a plain link in; chords are desired-state commands that write through `applyTieChange` and show a quiet notice when the pair already holds the tie. Chord writes settle the owner's note and any note whose task the lane transfer promotes. The Depends-on and Blocks `⇄` rows commit on one press. The Links and Linked-from `⇄` rows arm first with an amber `⚠ Removes the dependency · "X" becomes Ready — ↵ again · esc keeps it` banner and an `↵ again to confirm` footer; moving the selection, editing the query, pressing Esc, or entering a stage disarms them. With Tab marks or in a counted session, chords refuse with `⌃B acts on one task · clear marks first` (`needs a single task` when counted); a marked batch containing a `⇄` row refuses with `↵ can't replace a dependency in a batch · unmark "X" or use ⌃L on it`. Chords match Ctrl only (never Meta), ignore repeat and IME events, and never fire in the relation-label field or the block-ID prompt.

On an empty filter, Links and Linked from move dependency-tied rows into a
`TIED BY A DEPENDENCY` band; Depends on and Blocks move plain-linked rows into
`PLAIN LINKS`. The rows appear once, outside RESULTS, and remain actionable.
The relation-stage subtitle counts unique tasks tied by a dependency. The
Depends on and Blocks subtitles count plain links. Depends on shows a
consequence strip for the selected row, including Ready/Blocked status,
lane and Pomodoro effects, and `⌃L keeps a plain link` for CURRENT. A
converted result adds `Replaces the 🪢 link`.

Dependency pill tooltips name the plain-link key that applies in that stage
(`⌃L` or `⌃⇧L`); plain-link pills name the `↵` conversion. Depends-on
consequences read the owner's state and Today link, including the count of
open prerequisites after the add. A `^prj` owner uses the project consequence
copy. Cycle rows name a reversing chord only when the reversal passes the
planner; footer chord hints omit guarded and stale changes and update with
selection movement.

Links and Linked from release copy includes a muted `⌃B` / `⌃⇧B reverses`
segment only when that opposite dependency change is valid. Releasing the last
open `^prj` prerequisite reports the number of residents unblocked. Adding a
dependency preserves a labelled relation and appends its label to the notice,
for example `⛓ Now waits on “X” · kept the "follow-up of" relation`. When the
project or its residents have links under today's open Pomodoros, the release
strip also warns how many Pomodoro links it removes.

When a hand-edited LINKS or Depends-On line creates an overlap, the existing
mirror shows one notice after the cursor leaves the line:
`"X" is already a dependency · reconcile will drop this plain link`. The
hand edit is left for reconcile to fold.

Linked from lists incoming sources in CURRENT from `api.relationIndex`, or
from a generation-guarded vault scan while that index is unavailable.
Sources of every task status count, including Next `[*]` and Blocked `[?]`.
Its RESULTS are editable source tasks that can link here; Enter applies or
removes the selected source, and `Ctrl+Enter` adds or changes the relation
label. `Ctrl+Enter` labels the selected source's LINKS line, and the
relation field's live sentence reads `‹source› — ‹label› → this`. Named pairs
and derived `‹participle› by` inverses show that inverse phrase in CURRENT.
`N<Ctrl+Shift+L>`
applies one Links-to target and label to each of N+1 source tasks;
`N<Ctrl+Shift+Alt+L>` is refused because one target cannot be chosen for a
reverse batch. `Ctrl+D` on Links to removes every outgoing relation and
updates generated mirrors; Linked from refuses `Ctrl+D` because its row is
generated. Hand edits to LINKS update LINKED FROM with the same-note undo
transaction or checked cross-note mirrors; `Ctrl+Z` runs the mirror again.
Editing LINKED FROM shows the generated-line notice and does not change an
edge.

When `relations.cancel_labels` is configured, those labels appear in the
relation-label suggestions even before they have been used. They stay in the
zero-link tier and carry `⊘ cancels`; hiding a suggestion does not disable its
effect. Selecting one shows `⊘ {S} — {label} → {T}` with the source dimmed,
names the cancelled source in the consequence strip, and changes Return to
`↵ link & cancel`. If an agent still works on the source, the strip ends with
`stops 🤖 sase-249 · running 12m`; merge labels say so too
([which agents stop](agent-stops.md)). A remote source includes its note stem.
Recurring-source rows are disabled with `“{S}” repeats — skip or stop it from the Task Card (Space x)`.
Typing an inverse phrase shows that it never cancels and points to `⇧L` for
the source direction that does. A counted label commit that cancels two or
more tasks shows `⊘ Cancels {N} tasks — ↵ again to confirm` before writing.

When `relations.complete_labels` is configured, those labels overlay the same
way and carry `✓ completes`. Selecting one shows `✓ {S} — {label} → {T}` with the source
dimmed, names the completed source in the consequence strip
(`✓ Completes “{S}” · unblocks dependents · offers successors`), and changes
Return to `↵ link & complete`. A Cancelled target adds the amber caveat
`“{T}” is Cancelled`. Recurring-source rows complete through Bob Ledger Tools
(Done; Bob writes the next occurrence). Without Ledger Tools they are disabled
with `“{S}” repeats — Bob Ledger Tools must be enabled to complete it`; an old
Task Status Cycler disables them with
`Update Task Status Cycler to complete from a link`. Already-closed sources
link only (`Already Done · link only`). Typing `implements` or `verifies`
shows that those labels never complete and points to `⇧L` / `l` with
`implemented by` / `verified by`. A counted label commit that completes two or
more tasks shows `✓ Completes {N} tasks — ↵ again to confirm`; a mixed
cancel-and-complete selection shows
`Closes {N} tasks · ✓ {a} · ⊘ {b} — ↵ again to confirm` and Return reads
`↵ link & close`.

A cancel or complete entry may set `dependents: move` (the default is `free`).
Those labels also wear `⛓ moves dependents` in the suggestion row and strip.
Links-to with more than one target is refused
(`⛓ moving dependents needs one target · relate them one at a time`). The
stage estimates open incoming dependents locally, then previews through
desktop `api.taskRelate` (`bob task relate`). Mobile, a missing ledger API,
or a bob without `task relate` disables a row that would move someone;
verified-zero candidates still use the ordinary JS close, including on
mobile. If bob's moved count or named identities differ from that estimate,
Return re-renders the strip and waits for a fresh confirmation. Completes
offer successors with no defaults; only explicit picks are forwarded, and a
jump pin parks the walk after the writes. Apply is one `bob task relate`
transaction with a guarded **Undo relate** notice over every planned path.
Delegated completes use `!` semantics, which strike scoped Task Links at
once. Already-closed sources, free labels, unlink, rename, and background
reconcile never move dependents.

When `relations.successor_labels` (such as `starts after`) is configured,
those labels overlay the same way and carry `🪢 offers`. Selecting one shows
the consequence `🪢 Offers “{S}” when “{T}” is parked or done · never blocks`:
the edge never blocks, changes a status, or fires at commit — it only offers
its source when its target is parked (Pending with no live link left today)
or done. An already-parked target adds the amber caveat
`“{T}” is already parked — “{S}” will be offered when it is done`, and an
already-closed target adds `“{T}” is already closed — nothing left to wait
for`. Typing `starts before` shows that it never offers anything and points
to `⇧L` with `starts after`; the LINKED FROM mirror reads `starts before`.
Renaming a successor label warns
`“{label}” is a successor label in config.yml — update
relations.successor_labels`.

A label in `relations.agent_wait_labels` carries `⧗ holds agents`, next to
`🪢 offers` when it is in both lists. It
[holds the source's agent](agent-waits.md) until the target's work has landed, and
the strip says what that means for this link:

| Link | Strip |
| --- | --- |
| The source is tagged `#agent` | `⧗ Starts after “{T}” lands · running 12m` |
| The target's work has landed | `⧗ “{T}” has landed · starts right away` |
| The source has no agent yet | `🪢 Offers “{S}” when “{T}” is parked or done · a tagged agent waits for “{T}”` |
| The target was canceled, in amber | `⚠ “{T}” was canceled · “{S}” would not start` |
| The target waits for the source, in amber | `⚠ “{T}” already waits for “{S}” · neither would start` |

With several targets it names the first one and counts the rest that are not done:
`⧗ Starts after “{T}” and 1 more land`. A source that an agent already has, by its tag
or by a run that is not over, is never offered. A label that only offers then says
`“{S}” already has an agent, so it is never offered`.

With the compatible successor picker v4 and close APIs installed, an offered
relation source can also be explicitly closed as Done or Cancelled. That
choice uses the same guarded close, recover-only cascade, and Undo notice as
other successor groups; it never turns the relation edge into an automatic
link or consults the relation index during Cancel.

Hand-editing a configured cancel or complete label into LINKS leaves an open
task open and shows a hint to use the Links stage or capture. Unlinking a
cancel-label edge or relabelling it away never reopens a cancelled task; the
stage and result notice say `⊘ Stays Cancelled · reopen with Alt+]`. Unlinking
or relabelling a complete-label edge away never reopens a Done task; the stage
and result notice say `stays Done · reopen with Alt+[`.

Each row of the relation-label stage has two lines. The first holds the label,
its inverse, its link count, and its effect badges; `⇥` marks the row `Tab`
takes. The second says what the label means, cut with an ellipsis when long and
shown in full on hover. A label that links use but nobody described reads
`No description yet`. A temporary state (one-off, just hidden, disabled) takes
over the second line while it lasts. Search matches names only, so a sentence
never puts a closing label under `Tab`.

In the relation-label stage, row zero is the typed label (or plain link), so
`Tab` accepts the top visible match while `Enter` uses the typed value. Arrow
keys and `Ctrl+N` / `Ctrl+P` move the highlight. `Ctrl+D` on a label row hides
or unhides that label from suggestions and leaves a ghost row for undo; on row
zero it toggles one-off for the next relation. Typing `|` also turns one-off
on. `Ctrl+H` opens or closes the Hidden section. A one-off relation is written
first, then bob hides its label; if that hide fails, the relation remains and
the notice gives the retry command. Hiding changes suggestions only: existing
links and typed use remain unchanged.

### Naming a new label

`Enter` on a new label asks one question in the same card before anything
links: `What does it mean when one task “builds on” another?`. Write one short
sentence. “It” is the task that holds the link; call the other one “the other
task”.

| Key | Outcome |
| --- | --- |
| `Enter` | Save the sentence with `bob relations describe`, then link. Closing, moving, and merging labels still ask for their usual confirmation. An empty field stays put. |
| `Ctrl+D` | Use the label once, with no description: link, then hide the label. |
| `Tab` | Use the existing label offered under the field, such as `Did you mean “duplicate of”?`. |
| `Escape` | Go back to the label list with the typed label intact. |

The counter turns amber past 100 characters and red past 140, where `Enter`
stops working. If bob refuses the sentence, its message appears under the field
and the text stays. `~`, `=`, and `|` type normally here.

When the typed text is the inverse of an existing label, the question names the
gesture that links it the right way round (`l` or `⇧L`) instead of offering
`Tab`, because this stage cannot turn a link around.

Labels picked from the list, labels with a configured effect or an existing
link, and one-off labels never see the question. On a phone, or with a bob that
has no `describe`, the link goes through and a notice says that the label still
needs a description.

`Ctrl+R` on an existing label opens a separate rename mode. The preview lists
the affected notes, LINKS entries, generated mirrors, and `done/` history, and
says what happens to the label's sentence.
Obsidian saves the active editor before previewing and refuses to continue when
another affected open editor has unsaved text. Apply refreshes the preview and
rechecks open editors; if the plan changed, review the new preview before
confirming again. A merge requires its own confirmation. Bob performs the
one-commit rename, including label spans in `done/`.

The **Bob: Relation labels** command opens a manager for renaming, hiding,
unhiding, and describing labels without starting a link gesture. It shows each
label's sentence, flags the labels that have none, and counts them in its
subtitle. **Describe** (`d` in a label's actions) writes or replaces the
sentence. Hidden labels remain in the manager, including labels with no current
links.

In the Links to and Linked from stages, hovering a relation badge shows the
stored direction and the label's sentence, as a label pill in a note does.

The read-only `api.relationLabels` v1 exposes catalog rows, hidden state, and
each label's sentence on desktop and mobile. Its desktop `hide`, `unhide`,
`describe`, and `rename` methods delegate writes to `bob relations`;
`rename(from, to, { dryRun, merge, via })` returns Bob's preview report for dry
runs and refreshes the journal mirror after a successful write. See
[Plugin APIs](https://bobs-org.github.io/develop/plugins/plugin-apis/).

## Related

- [BLOCKS dependency mirrors](blocks-mirrors.md) — the reverse-dependency
  precedent for generated mirror rows.
- [Bob Navigation Hotkeys](bob-navigation-hotkeys.md) — relation stages and
  gestures.
- [Task dependencies](https://bobs-org.github.io/task-dependencies/) —
  dependency storage and behavior.
- [Task relations](https://bobs-org.github.io/task-relations/) — relation
  storage and behavior.
