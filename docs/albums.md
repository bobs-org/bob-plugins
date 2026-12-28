---
title: "Album cards"
description: "Live album counts, record-index folds, date chips, the album card title block, and repair controls in owner and album notes."
---

Bob Ledger Tools decorates the generated `[!albums]` catalog in area and project
notes in Reading view and Live Preview. The card inherits its owner's root-area
accent, like notebooks. Project group rows remain headings; only
resolved album links receive chips. Area Cards paint render-time **🌳 ROOT**
(or uppercased `vault.root_file`, e.g. **🌳 LIFE**) slices for vault-root
albums without writing the note. Source mode keeps
editable Markdown.

Use the [Property Editor](property-editor.md) for loose note properties. Album
schema fields and record fields route to their owning `=` editors; the
`record` map opens the album schema editor rather than being flattened into
YAML rows.

Each album row shows its total record count, the first nonempty group in the
schema's declared order (for example **🔖 11 to try**), and an age since the latest
valid record **created** date. The age tooltip says **Last added**; it does not
claim when a restaurant was visited or a movie watched. Chips wrap beneath the
summary in narrow panes.

Hover or focus the group chip to peek at up to three record titles. Click it, or
press Enter or Space, to open that album at the group's generated list row. Ctrl
or Command opens a tab; adding Shift opens a split. Ordinary album links retain
Obsidian navigation and hover previews. Navigation Hotkeys records the group jump
in its jump history when installed. If the group is absent or ambiguous, Bob
opens the Records region and explains how to refresh it.

Counts come from the shared `bob albums list -f json` report. The last good counts
stay in place while Bob reads the report again, with no message. A failed read
keeps them, says why, and offers **Retry**; missing data is never displayed as
zero records. Empty albums still show a real
zero from the report.

A missing or stale generated catalog/index offers **Sync albums**, which shares
one operation across panes. Buttons disable while it runs. Damaged regions and
invalid schemas retain Bob's diagnostic and suggestions for manual repair; sync
cannot fix a schema. A missing catalog offers its action beside the owner's
Albums heading or title, with a body anchor when neither exists.

Painting, peeking, navigation, and day-rollover age refreshes do not change note
bytes. **Sync albums** explicitly invokes Bob's existing writer. Relevant
frontmatter edits also use the shared service's three-second sync debounce.

The generated `[!records]` index on an album note keeps Bob's tally, group
order, nested outline groups, subgroup labels, facets, links, and empty-album
teaching line. Every `**Label** · N` heading folds, at any indent: the first
sibling at each level starts expanded, and later siblings start folded only
when they hold more than twelve **records** (the group's stored count, not
its nested headings). Fold choices stay in that pane's view state, keyed by
album and group, so a refresh keeps them and a second pane of the same album
starts from the defaults. A group jump from an owner card expands that group
in the destination pane before it scrolls. Outline headings wear a quiet
hover `↗` to their (sub)track, resolved by the heading's label path within
the group field, never by label alone. `index_by` subgroups still fold; they
do not get a track jump.

Each record row may show age chips from cached `visited` and `watched_on`
frontmatter. Both dates, when valid, appear with their own **Visited** and
**Watched** tooltips. Missing, invalid, and future dates stay off the row.
Chips refresh when that metadata changes and at local midnight. Folding,
peeking, and date chips never rewrite the note.

On the subscriptions album, the generated `[!records]` index still stores
raw category keys and plain amount/cadence numbers. The plugin paints
category subgroup headings with the bank emoji and label (`💻 Tech & AI`),
formats amount plus cadence as `$9.99 a month`, and adds a quiet
`next ≈ Dec 21` chip from `bob bank subscriptions -f json`. Each
`subscriptions/*.md` record shows a header strip with the same money line,
a 12-dot charge timeline, and any finding as a sentence. Canonical
`type: [[record]]` notes also show a [record card](record-card.md) at the top
of the body, before any authored first-level heading; the subscription strip
docks on that card. When eligible, the card replaces native Properties;
its Properties cabinet and the Property Editor inventory every key. When whole ownership
is unavailable, existing per-row hiding remains; Source mode keeps native
YAML. **Edit record** opens the Record Card editor for
value edits through bob. A `bob-bank` fence
with `view: subscriptions` on `subscriptions.md` draws the album summary
card: monthly and yearly estimates labeled as an estimate of commitments,
not bank spend, status counts, the top five by monthly equivalent, and the
findings count. Unknown `bob-bank` views stay quiet. The card, index, and
summary surfaces never write the note.

Album notes show an **album card** (formerly the album header) as the note's
title block. On desktop, in Reading view and Live Preview, it sits in the title
slot: a stack tile with the album `emoji` (else a
library icon), an `ALBUM · <owners>` kicker whose owner links behave like
Markdown links (Mod opens a new tab), the title, and the frontmatter `summary`
as a muted subtitle. The title is a one-line `title:`, else the first H1 before
any `##` or bullet, else the first alias, else the file name. It paints at
once, before bob's report arrives. The card hides the inline title and a
first body H1 whose text equals the title at render time; nothing is deleted,
and putting the cursor on that line in Live Preview reveals it. A differing or
later H1 stays visible. Source mode shows no card. Embeds, hover previews, and
mobile keep the inline title and H1 and place the card below the H1.

Typed Area and Project notes use a related local title card. See
[Area and Project Cards](area-and-project-cards.md) for their hierarchy, lifecycle,
authored properties, and mount rules.

When bob's report arrives, `＋ <noun>` and the **Schema** cabinet join the
card. The stored `[!records]` index renders inline below the card. In Live
Preview Vim normal mode, `-` arms the cabinet pick; `--` or `-1` opens Schema.
Once the album has saved versions or old reading copies, a
[Snapshots](cabinets.md) cabinet joins on top at `-2` with the whole album
family's history: one version keeps the album note and every record, and each
row names the pages it printed. A row opens that version's sheet on its
**Contents**, the kept record titles under their groups.
**Pick card cabinet** also works in Reading and outside Vim. With a valid
`walk_by`, the Schema header ends with `· walks by Section` (the field's
label), whose tooltip reads `Record walk: grouped by Section, then title`;
records show the matching group row on their walk rail.
The album card editor sets and unsets `walk_by` with `w` on a single-value
choices field; the preview lists the re-planned walk lines before Enter.
On a root album, `w` covers the required scalar `area` or
[`root` field](https://bobs-org.github.io/records/#root-fields) (`root` needs
`album_root_field_v1`); `root_default` walks by it until authored or disabled.
It wears `🔒 root identity`. `＋ field` offers no `root`; add it in YAML. `r` on a selected
choice opens the **When selected** rule builder (`rules.set` / `rules.require`).
Choices stages offer **Always sets** (`always_sets`) for other fields filled
when that field is set.
Pairing an outline album's index with its walk still needs a YAML edit of
`index_group_by`; there is no update op for it. The Schema body holds one row per field in declaration order: human labels, kind and flag
suffixes, required as a quiet `*`, choice chips with usage counts, grouping
annotations (the walk field adds `groups the walk` beside `groups the index`),
and muted `legacy` chips. The toggle state lives in view state
keyed by the album for the session, never in frontmatter. An invalid schema
stays closed with the first diagnostic on the summary and the lint list;
an empty schema stays closed and teaches how to add fields so
`Name @stem/` can collect facts. The two states never impersonate each other.

`parent` lives in the kicker and `type` is implicit identity. `emoji` is the
tile, `summary` the subtitle, and `record` the schema with the nested schema
opener. `created` lives in the foot (`created today, 7:55 AM`, `created
yesterday`, or `created Aug 8, 2025`); a missing `created` shows a faint `no
created date`, and an invalid one shows an amber stamp with the raw value kept
in the Properties cabinet. The cabinet inventories every top-level key in file order —
loose keys (legacy chips keep their **legacy** label), then **On this card**
with those marks, then a folded **Managed** group — with duplicate keys as two
linted rows.

The Properties cabinet sits below the Schema cabinet and any rail or mobile
hint, including identity-only cards that paint before the report arrives. The disclosure,
`-0` in Live Preview Vim normal mode, and **Toggle card properties** (palette
or Command Mode) toggle the same cabinet; `-` arms the pick and `--` steps
Schema. Bare `_` is Vim's first-non-blank motion. Open state is a
per-note session toggle shared by every pane on the note. `y` on a focused
cabinet row jumps to that key's exact YAML line. Painting, toggling, and
collapsing never spawn bob and never write the note. See
[Cabinets](cabinets.md).

With a mounted card and foot, valid source matching the metadata cache,
confirmed `props_v1` for the current bob executable, and working property-editor
routing, the album card replaces the entire in-document native Properties
block in desktop Live Preview and Reading. The native node stays as the
title-slot anchor. Uncertain capability, invalid or stale source/cache,
or failed routing restores the block with the existing per-row hiding;
failed mounts and denied contexts restore native rendering entirely.
`-0` shows every property, `+` opens the Property Editor, and `=` keeps
the album schema editor. See [Cabinets](cabinets.md) for the full key table. **Add file property** routes to Add mode on an
owned note; the File Properties sidebar remains native. See
[native access and recovery](property-editor.md#native-properties-and-recovery).

**⊞ Schema** opens the album card editor (formerly the Schema Card) in the Task
Card idiom: a species badge (the album emoji, else a library icon, in a
stacked tile, then **ALBUM**), one title line (`Restaurant`), a truncated
breadcrumb, and the album details row as the header subtitle and selectable
**Album details** target. Field rows are
transparent headings: a numbered keycap hangs in the gutter beside the name
(1–9 in painted order, with an empty placeholder from 10 up so the column
holds), pills mark `required`, kind, grouping, and `walks records` beside
`groups index` (the walk field also carries a `groups walk` pill naming the
same walk_by key in the cabinet's grouping vocabulary), and the current group's
keycap takes an accent border and tint so `Ctrl+K` from a chip is visible
before you press it. Choice chips and `+ choice` indent to the same label
axis as the field name, with a clear break before the next group; `+ field`
sits on that axis too. A lint banner, a one-line status rule (hidden when
empty), and a contextual hint strip sit below. In plain browsing the strip
includes `⌃J/K 1–N field` (N is `min(fields, 9)`, or `1` when there is one
field). The strip shows only keys valid for the current selection, wrapping
to at most two lines, with `⋯` opening an **All actions** list so every
gesture keeps a visible button equivalent, including **Walk records by this
field** / **Stop walking records by this field** on an eligible choices
row and **Number track sections** / **Stop numbering track sections** on an
eligible Choices field or a choice that resolves to one. On eligible single-value choices, the strip and **All actions** also show
**Add subtrack C** beside **Add choice c**; each choice chip has a `＋` button
for the same action. Previews run automatically
as you type; there is no **Preview this edit** button. Stage buttons are
**Save ⏎** (enabled when the current preview can apply, or while Enter is
latched) and **Cancel esc**. Opening an edit stage (Enter on a field, choice,
`+ choice`, `+ field`/`a`, album details, or the `N undescribed` chip) scrolls
the editor so the whole stage, the status rule, and the hint strip are in view,
with the focused input visible inside the stage. **Save ⏎** / **Cancel esc**
stay pinned at the stage's bottom edge. Closing the stage scrolls the edited
row back into view.

On a single-value Choices field with a valid outline, `C` or the chip's `＋`
opens **New subtrack** under the selected choice. It starts at that parent's
last child slot, previews the new page when the field is tracked, and saves
quietly with one Enter. This uses the card's subtrack vocabulary even when
`tracks: false`; it never changes `tracks:` for you. A Parent row appears first
in choice add and edit stages, showing the emoji breadcrumb and landing slot.
`Change… ⌥P` or Alt+P opens the inline picker; after a parent pick, focus returns
to the stage input. A changed Parent is loud: its shared Move consequence is
shown and the primary action reads **Move & save ⏎**. Choose the destination,
review its preview, then save; a pending preview keeps the same latch behavior.

Every gesture dry-runs through `bob albums update` first and Enter applies
only the exact envelope whose dry run succeeded. A save that meets another
Bob vault maintenance run keeps that preview, paints **Waiting for another
Bob vault maintenance run…** with elapsed seconds, and retries until the
lock frees or 10 minutes pass. Esc stops waiting with nothing written;
Enter tries the same preview again. If ⏎ arrives while that
revision's preview is still running, the editor latches: it paints **Saving as
soon as bob confirms…** and applies when that preview succeeds. Any further
edit clears the latch. The dry run paints bob's consequence, affected and
newly-invalid counts, and derived keys in the status rule before Enter can
apply, and pending, error, or superseded responses never enable it until the
latch's matching preview succeeds. `u` previews Undo of the last successful
gesture and applies its inverse ops on a second Enter; a stale fingerprint
repaints instead of retrying, keeping the retained draft unconfirmed and
never silently rebasing it. Saved-local post-sync failures offer **Retry
sync**, which runs only `bob vault-sync` and never replays the mutation.
Defaults edit through typed inputs with explicit Unset. Number fields show
Minimum and Maximum inputs, where a blank input means unset, and choice
edits change label and emoji while stored values stay fixed. Choices fields
show a **Number track sections** checkbox once the album report advertises
`album_track_numbers_v1`: checking it stages `numbered: true`, unchecking a
numbered field stages its removal, and the stage teaches that section
numbers follow title order unless the field also groups the walk.
A single-value Choices field stays a wrapping chip cloud until it actually
nests. Nested fields paint as a quiet outline: 1 px hairline rails in
`--background-modifier-border` hang from each parent's emoji centre, indent
1.1 em on the label axis, and never use per-depth colours or nested boxes.
Parents show a muted direct-child tally (`·4`) after the label. The selected
choice's descendant rails tint with the album accent at about 38%. Indent
caps at 5 visual steps on desktop and 3 at widths ≤ 480 px; deeper rows keep
a compact `… › parent` pill, with the full ancestry in the accessible name
and tooltip. Long labels ellipsize. Rails use padding and `box-sizing:
border-box`, so the outline does not scroll sideways. The first nest
animates cloud → column with the existing 140 ms FLIP
(`prefers-reduced-motion` disables it). The outline is a full WAI-ARIA tree
(`tree` / `treeitem` / `group`, `aria-level`, `aria-setsize`,
`aria-posinset`, `aria-selected`, `aria-activedescendant`). Under
`forced-colors`, rails use CanvasText and the selected tint uses Highlight.
Each single-value choice has a Parent action (`p`)
when the album report advertises `album_subtracks_v1`: browse `p` opens a
**Move** stage with a shared keyboard-first Parent picker open and focused.
The picker is a combobox (`role=combobox` over a `listbox`, `aria-controls`
and `aria-activedescendant`): typing filters live by label, key, and ancestor
crumbs (label-prefix first), repainting only the list so caret, selection, and
IME composition stay put. Unfiltered rows show the indented outline with
rails; filtered rows show muted crumbs with the match marked. `↑`/`↓` and
`Ctrl+N`/`Ctrl+P` move the highlight (clamped with a bump), `Home`/`End` jump
to the ends, and digit codes fire only while the filter is empty — digits type
normally once text is present. The list leads with **No parent · top level**,
marks the current parent with a muted `current` tag, and footnotes
`Excludes ‹label› and its subtracks` plus `N hidden · deeper than 16 levels`
(the depth-16 cap); empty filters show `No matching parents`, and rows never
overflow. A pick (Enter on the highlight, click, or digit code) closes the
picker and keeps the stage: the Parent row shows `old → new · last of N` and
the stage dry-runs at once, painting the shared Move consequence (move crumbs
led, `includes N subtracks`, page counts, `Creates ‹crumb›` for empty befores,
then `Links to moved pages may need updating`). The primary button reads
**Move ⏎**; picking the current parent shows `Already here` and disables it.
A move always takes two Enters (pick, then save via the existing preview
latch). `p` (outside text), `Alt+P` (even inside the stage, via `event.code`
so macOS Option never types `π`), or the row's **Change… ⌥P** button reopens
the picker; the first Esc closes the picker and the next Esc cancels the
stage (`q` and Ctrl+`[` join Esc through Esc's own dispatch). The selected
choice lands last among its destination's children. Older bobs keep the
Parent action hidden. Every choice carries a one-sentence Description beside its label and
emoji; every field carries a Description that says what belongs in it and how
to decide it. Both are two-row soft-line fields (Enter saves, newlines fold
away) with a quiet `86/100` counter that warns past 100 and flags past 140.
For eligible single-value choices, the Description stage replaces `Nearby`
with live **Siblings** and **Under** context: destination siblings nearest the
landing slot first, plus the parent's label and Description. Roots omit
**Under**. Other choice fields keep the previous/next `Nearby` context, and the
tooltip is the stored meaning. Adding a choice requires the Description once the album report
advertises `album_choice_descriptions_v1` — a blank save shows “Add one
sentence: what makes a … this?” and the envelope carries the key only then,
so older bobs keep working. Add field places a required Description under
Kind once the report advertises `album_field_descriptions_v1`; its
placeholder follows the kind (`How do you pick a restaurant's Status?`,
`What goes in a restaurant's Location?`, `Which day does Visited record?`)
and updates as Kind or the label changes. A blank save shows “Add one
sentence: what belongs in …?” after Enter or a blank blur, never while
typing the label, and the `field.add` op carries top-level `description`.
Without that capability the input is hidden and the op is unchanged. Field
edit uses the same Description caption (aria “Field description”); clearing
it unsets the stored sentence and bob warns. Undescribed field rows and
choice chips wear a hollow ○ in muted amber, with tooltip and
`aria-description` “No description yet” or the stored sentence. The header
carries an `N undescribed` attention chip (aria “2 fields and 3 choices
without a description”) that walks schema order — each field before its own
choices — and opens that gap with Description focused. The Track Card
`＋ Add description` ghost and `albumSchemaOpenFieldDescription` open the
Schema Card on the requested field or choice. Choice edit/add and each initial choice in a new choices field use the shared Emoji
Slot: the dashed ☻ tile left of the label is the emoji box; click
it, or Tab to it and type to search. An empty slot shows its hint below. Search
filters as you type; an empty query offers label matches, album emoji,
recents, and category tabs. Arrows move the highlight in two dimensions, `Ctrl+N` / `Ctrl+P` step to the next or
previous emoji in the order shown and wrap at the ends, and the highlight stays in
view;
Enter picks without saving the stage, Tab leaves without picking, and the
first Esc closes only the picker. A live chip previews the stored token; a
dot marks an emoji already used by another choice in the same field. Pasted
emoji, including ZWJ sequences and flags, stay byte-for-byte; pasted digit
keycaps carry a note because Bob stores a leading digit keycap as label text. If Bob Emoji v1 is unavailable, the glyph well falls back to a
plain input with an enable-search hint. `y`
from the editor or a focused chip/lint row closes the editor and jumps to that
field or issue line in Source mode. Bob's `issues[]` paint as lint marks with
their message and suggestions as text. The album's `record` property is
hidden only in that album's rendered Properties surface, and stays editable
in Source mode.

The editor keeps typed stage drafts, choice rows, focus, and caret through its
debounced previews; adding or removing a staged initial choice never loses
other row edits. Undo carries the fingerprint from the successful apply, so
an intervening schema edit leaves the inverse draft unconfirmed until an
explicit rebase.

Reorders arrange locally and save as one envelope. On a single-value Choices
field, `Alt+J`/`K`, `Alt+Shift+J/K`, `m`, and pointer drag stay within the
selected choice's sibling group; moving a parent carries its descendants as a
block. `>` nests the selection as the last child of the previous sibling; `<`
lifts it out as the parent's next sibling. Both are pending arrangement
transfers, batchable with sibling moves, and refuse with a bump plus copy at
the edges (nothing above to nest under, already top level, 16-level depth
cap, list field, or held outline). Albums without `album_subtracks_v1` hide
the gestures. `c` adds immediately after a selected choice under the same parent, or
adds a root at the end from the field row. List fields and held outlines keep
the flat declared-order behavior. A write to a single-value Choices field
stores choices in outline pre-order. If its YAML is out of that order, the
first write also tidies it and the pending bar says `also tidies ‹Field›'s YAML
into outline order · no pages move`. `Alt+J`/`K` (or
`Alt+↑`/`↓`/`←`/`→`, matched by `event.code` so macOS Option never inserts
`∆`/`˚`) nudge the selected field or choice one slot, `Alt+Shift+J/K` jump to
the first or last slot, and
`m` (or `Alt+M`) opens Move to… gap badges (letters except `q`, two
characters past 25 gaps; `q` leaves hint mode) where typing a badge drops the
item. Moved rows keep an accent ring and
a delta badge (`↑4`, `↓2`); a nested choice paints `↳ ‹new parent›` and a
lifted choice paints `↰ top` or `↰ ‹new parent›`. Position changes animate with 140 ms FLIP
(`prefers-reduced-motion` disables it), and a polite live region announces
“label, position X of N”. While moves are pending the hint strip becomes a
pending bar such as `↕ 1 move · 🔍 label 15 → 11 · ⏎ save · esc revert ·
u step back`; a parent-changing batch names its kinds
(`↳ 1 nest · ↰ 1 lift · ↕ 2 moves · ⏎ preview · esc revert · u step back`).
Other gestures are unavailable and flash that bar.

Adding a choice or field shows a dashed ghost chip or row at its landing slot;
for nested choices the ghost stays in the target sibling group and previews
the final declared-order position after any tidy moves:
`Alt+J`/`K` (with `Shift` for ends, matched by `event.code` so nothing is typed
into the stage) slide it while focus stays in the inputs, `Alt+M` opens Move
to… gap badges, and the single `choice.add`/`field.add` carries the placement
as its `position` — still one op and one commit. Pointer drag arranges with
the same engine: a ⠿ grip appears on hover and focus at a chip's or row's
leading edge, dragging lifts the item and paints a 2 px insertion caret, the
editor autoscrolls near its edges, a drop outside the item's scope shows a
not-allowed caret and snaps back, and `Esc`, `q`, or `Ctrl+[` cancels the
drag. Drops call the
same `placeAtGap` and one-envelope save pipeline as the keys. In a nested
outline, a deliberate sideways push of at least one indent step changes depth
instead of reordering: the caret indents to the chosen depth and names
`↳ ‹parent›` (or `↰ top`), legal depths run from the row below's depth up to
one past the row above's, bounded by the 16-level cap and never into the
dragged subtree, and plain vertical drags stay among siblings. A
depth-changing drop records a pending transfer and saves like any other
arrangement — loud with a second `Enter` when a parent changes.

`Enter` saves the whole arrangement through the unchanged guarded session:
it compiles `field.move` and tree-aware `choice.move`/`choice.set` ops,
simulates them to prove the projection, and previews once. Quiet arrangements
save on the first `Enter`; loud ones (index grouping changed, pages move, any
parent change, any newly-invalid count, or warnings)
paint amber with bob's consequence and need a second `Enter` (or **Confirm
save**). A pending preview latches `Enter`; any further move clears the
latch. Saves run in the background with a shimmer: the editor stays navigable
and follow-on moves compile after the apply settles without ever calling
`setDraft` mid-apply. Success paints `Saved · u undo` (fading after ~3 s)
and records one commit with one Undo; refusals keep the arrangement pending
with a red rule. `u` steps back one local move while moves are pending and
otherwise stages Undo of the last save; `esc`, `q`, or `Ctrl+[` leaves hint
mode, then reverts pending moves (nothing was written), then cancels a stage,
then closes. `q` types inside fields and the Emoji Slot well while `Ctrl+[`
always backs out, and all three work with editor focus.
Closing during a save is allowed: the plugin-level apply finishes, an
Obsidian Notice reports “Album schema saved” (or the refusal), and a
reopened editor offers Undo when its fresh fingerprint equals the saved
`afterFingerprint`.

The editor is keyboard-first with visible button equivalents for every
gesture (on the hint strip, or under `⋯`): `↑`/`↓` (or `j`/`k`, `←`/`→`
across choices) move selection, `Enter` edits the selected row or saves a
pending arrangement (latching while that revision's preview is pending),
`a` adds a field, `c` adds a sibling choice, `C` adds a last-child subtrack,
`p` opens the Parent picker on a selected
choice, `!` and `s` stage required/suggest
toggles, `w` stages walking records by the selected single-value choices
field, or unsets it on the current walk field, `b` opens the
[prose binding](#prose-binding), `n` numbers or unnumbers
track sections on the selected Choices field (a selected choice resolves to
its owning field), `Ctrl+J`/`Ctrl+K` jump to
the next/previous field (from a chip,
`Ctrl+K` first returns to its own field, and jumps stop at the ends),
`1`–`9` jump straight to field N as painted, pending moves included,
`Alt+J`/`K` (with `Shift` for ends and `m` gaps) arrange,
`>` nests under the previous sibling, `<` lifts out,
`Ctrl+D` stages removal (a parent with subtracks opens a teaching stage whose
primary **Lift N & remove ⏎** compiles `liftChildren` plus `choice.remove` as
one loud envelope), `y` jumps to Source, `u` steps back or previews
Undo, and `Esc`, `q`, or `Ctrl+[` closes the All actions list, then cancels
an open stage, then leaves hint mode, then reverts pending moves, then closes
from plain browsing through one dispatch that survives Obsidian's
capture-phase close; the first `Esc` or `Ctrl+[` closes only the picker. `q`
types inside fields and the Emoji Slot well while `Ctrl+[` always backs out,
and all three work with editor focus.
Typing inside inputs never triggers
navigation letters, and composition keystrokes never apply. Consequence and
refusal paint in a live region with accessible names on every control.

Open the album card editor from the album card's **⊞ Schema**, `=` in Vim normal mode in Live
Preview on the album note, the **Edit album schema** palette command, Command
Mode's Vault row, or the Task card palette command on an album note where the Task Card has
no target, including its title or a blank row. `Space` leaves those notes to Vim. A counted `N=`, Source mode,
and other notes keep Vim's reindent. On a canonical record note, `=` opens
its Record Card editor instead, and `=` inside the editor climbs to the parent
album card editor. The chord fallback resolves direct album
notes only. The palette command resolves
the owning album directly, or a record note's actual `parent:` link; missing, cyclic,
ambiguous, or non-album parents teach instead of guessing. An invalid album
still opens with its lint and the YAML path. A **Done** button rides along
into Source mode for that album's pane: it shares a pending save across clicks,
checks pane identity after each asynchronous step, forces a fresh report, verifies
the pane really left Source, and only returns and reopens the editor when Bob
reports a valid schema. Leaving the note parks the excursion and restores your
mode; Back resumes it. Navigation, pane close, or unload during save/report
abandons the excursion without reopening a stale editor; invalid schemas stay on
the diagnostic line.

On Obsidian mobile the summary and chips still render from last-good album
data with an edit-in-YAML hint. The Schema button and write gestures are
absent.

The **＋ noun** button copies the exact `Name @stem/` capture starter for the
album. It does not open capture or create a record. Invalid schemas or capture
routes leave the card visible and disable the button with the report's
reason. Kicker owner links use resolved note paths; incomplete or cyclic
ancestry shows only confirmed links. The kicker ends at the top-level area; an
ancestry warning appears only when a parent link cannot be resolved, is
malformed, cycles, or exceeds the depth cap.

For stored album/record structure and capture routes, see
[Records](https://bobs-org.github.io/records/).

## Prose binding

An album can feed one prose note: each record becomes a beat of that post. The
album card editor makes, changes, and removes that binding, so you never edit
the `prose:` block by hand. Binding never writes to the prose note. For what the
post's own card shows, see
[Beats](prose-card.md#beats-the-album-behind-a-post).

**Bind.** Press `b` in the editor, or pick **Bind to a prose note** under `⋯`.

1. Choose the **Prose note**. A note that another album feeds is listed but
   can't be picked.
2. Check **Sections from**, the field whose choices are the post's sections. It
   must be a Choices field that holds one value. `section` is the default.
3. Match any section that has no heading with the same words. Pick the opening,
   one of the note's headings, or **Leave unmatched**.
4. Read what bob will add, then press Enter on **Bind ⏎**.

Bob adds only the fields and choices the album lacks, all in one save. `u`
undoes it.

**The Prose row.** A bound album shows a **Prose** row above its fields: the
note, where its sections come from, how many headings are set by hand, and
`5 of 71 placed`. Press Enter or `b` to change the note, the section field, or
the headings. On a new note, hand-set headings carry over only if that note has
them too. A new section field clears them. The Schema cabinet shows the same
row, with a link to the note.

**The prose strip.** Above Schema, the album card itself reads
`📝 Feeds <note title> · 5/71 placed`, or `no beats yet`. The title is a vault
link back to the post: click opens it, `Ctrl`/`Cmd`-click or a middle click
opens a new tab, and hovering previews it. The post's Outline header links to
this album the same way, so one click goes each way. A held binding reads
`⚠ held` in place of the count, and links the note when bob still knows its
path. When bob reports `prose_align_v1`, the strip ends in **⇄ Align**, with a
count when bob has edits that would line the album's sections up with the
post's headings. It opens the [Align sheet](align-sheet.md). The strip reads
the cached report, so painting never runs bob.

**Locks.** While an album is bound, its beats need these keys, so each wears a
🔒 that names the note:

| Field | Locked choices |
| --- | --- |
| Status | Seed, To write, Placed, Later, Cut |
| Role | Anchor, Fold |
| Host, Placement, Order | |
| The section field | None; add and remove sections freely |

A lock stops removal only: you can still rename, describe, and reorder these
keys. `Ctrl+D` on a locked key says which note locks it and offers **Unbind…**.

**Unbind.** Press `Ctrl+D` on the Prose row, then Enter. The binding and its
locks go. Every field, choice, and record value stays.

**Held bindings.** If bob can't use the block, for example because the note is
gone, the row shows `⚠ held`. Nothing is locked and the rest of the album works
as usual. Open the row and pick a note to fix it.

The row and the `b` key need a bob that reports `prose_albums_v1`. Bob 0.9.0
reports it but can't save a binding yet, so the editor asks you to update
bob-cli.

## Track pages

Stored track pages (`<album>/tracks/<field>/<value>.md`) gather every record
of one choice value in walk order. The [Track Card](track-card.md) frames the
page with a divider tile (the choice emoji, else the Lucide `tag` icon),
data-driven dek chips (the stored tally plus the report's `of N`, `newest`,
and group chips when current), one provenance slot, Records, Tracks, and
read-only Properties cabinets, and the walk rail; `=` and the Task card command open
the album Schema Card at this track's own choice (its field in view).

The Schema cabinet is the album's data dictionary: each described field gains a muted one-line second
line with the full sentence in its tooltip, and each described choice chip
grows its tooltip to `Open <Label> track — <sentence>`; undescribed fields
paint no second line. Schema cabinet choice chips link to their tracks; the
editable Schema Card modal stays unlinked. Inline `[!records]` index group
headings for a tracked field gain a quiet hover `↗` to the track at every
outline level, resolved by label path within the group field, and a hover title
`Label — description · N zettels` (the middle drops when the choice has no
description). Record Card choice chips link to their
track, landing on this record's sanitized H2 (inert-escaped, humanized-stem
fallback) resolved from the track's metadata cache.

## Verification

The offline wrappers `scripts/test-obsidian-album-ui-e2e.cjs` and
`scripts/test-obsidian-album-schema-writer-e2e.cjs` are part of `npm test`;
run the real CDP walkthrough with an explicitly verified Bob binary:
`BOB_BIN=/path/to/bob xvfb-run -a node scripts/obsidian-album-ui-e2e.cjs -e /snap/obsidian/current/app/obsidian -r /tmp/album-schema.json -o /tmp/album-schema-shots`.
Its JSON report records Bob's path and version. Run the writer acceptance with
`BOB_BIN=/path/to/bob node scripts/obsidian-album-schema-writer-e2e.cjs --self-test`.
The wrappers report their real-Bob checks as skipped when `BOB_BIN` is absent.
The walkthrough covers owner chips,
group jump, folds, date chips, the album card in the title slot (H1 hide and
reveal, the expanded-by-default schema line, the body joining before the `record` row
hides), property hiding, failure
and retry, cleanup, byte preservation, the debounced sync, and the Schema
Card walk: header, palette, record-parent, title-row album fallback with
Task Card priority, keyboard-only edit and Undo, previewed apply with a
double-Apply guard, two-pane stale refusal, YAML Done with invalid repair,
async Done navigation/unload guards, and light/dark screenshots near 375 px.
The same harness then walks subtrack authoring on a scratch vault: `C` add,
keyboard-only `p` reparent, a batched `>` nest and `<` lift, sibling drag plus
a sideways depth drag, and Lift-and-remove, asserting one git commit per save,
YAML restored after the undo chain, track pages moved after post-apply sync,
and preview page counts matching disk. It captures the outline, add-subtrack
stage, Parent picker, and pending badges in light and dark at desktop width
and at 375 px. The writer wrapper proves the
preview/apply/Undo envelope, stale and used-removal refusals, typed
semantics, single-commit and linear-history guarantees, sync-only retry,
source validation plus stale-Undo refusal, and a held-`bob_sync.lock` wait
that saves once the lock frees, against the real writer in a scratch Git vault.
