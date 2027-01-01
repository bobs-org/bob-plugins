---
title: "Area and Project Cards"
description: "Local title cards for typed Area, Project, and idea notes in Live Preview and Reading view."
---

Typed Area and Project notes can show a compact card in desktop Live Preview and Reading
view. An [idea note](#idea-note-card) has a small card of its own. It gives the note a clear title, its place in the home hierarchy, and the
properties that the note explicitly declares. The typed Settings contract uses
`props_contract_v1` on top of `props_v1`. Whole-block ownership also requires matching
source and cache plus working editor routing. Missing or uncertain capability,
malformed or stale source, a failed mount, Source, embeds, hover previews, canvas,
print, and mobile leave native Properties available.

The card does not change the note. The original heading and properties stay in the
Markdown source, and the Project's `^prj` task stays directly below the card as its
editable control.

## Area cards

An Area card has a soft field tile with the `layers` icon and an `AREA` kicker. Its
title uses the first eligible body H1, then the first alias, then the file name without
changing its case or underscores. Parent links appear as clickable breadcrumbs; the
root `area` sentinel, the exact vault root (`root.md`, or `vault.root_file`
such as `life.md`), and the current note are
omitted. The top-level ancestor has a
small hue pip. Inbox notes also show an `INBOX` pill.

An authored `summary` appears as a subtitle and can wrap to two lines. Areas do not
show a Project lifecycle row or a missing-created-date label.

## Project cards

A Project card uses a pennant tile with the `target` icon and a `PROJECT` kicker. A
project with `root: true` also shows a `ROOT` pill. Its subtitle comes from the local
top-level `^prj` task. Nested, fenced, or duplicate `^prj` rows are not the project
task:

| Project task | Card state |
| --- | --- |
| `[ ]`, `[*]`, or `[/]` | WIP |
| `[?]` with a future inline `[scheduled:: YYYY-MM-DD]` | SCHEDULED, with the start date and relative time |
| `[?]` without a future schedule | BLOCKED |
| `[x]` | DONE, with an inline completion date when present |
| `[-]` | CANCELED, with an inline cancellation date when present |
| No recognized task on an active project | A repair instruction for the missing `^prj` task |

Done and canceled projects keep their lifecycle label and use a muted, outlined tile.
An archived Project with terminal `status: done` or `status: canceled` keeps that state
even when no `^prj` task remains. The card never repeats or takes ownership of the goal
task itself.

## Authored properties and Ready

The card shows only policy values authored on that note, in a fixed order, and only
when the live Markdown source confirms both the key and a valid value:

- `task_type`, or legacy `theme` when no `task_type` is present;
- `offclock_types` or `offclock`, including an explicit on-clock value and a warning
  when one key shadows the other;
- `task_refresh` as the review interval;
- `project_name_aliases` as capture aliases;
- `agent_instructions` as a count, such as `1 agent instruction`, with the
  instructions in its tooltip.

An invalid or unsupported shape stays native and does not
become a chip. An `offclock_types` list that is present, even when empty or invalid,
wins over `offclock` on the same note and does not fall back to the boolean. Type
names are strings; numeric types and object `task_refresh` values are not chips.
Stale cached frontmatter never paints a policy the current source does not confirm.

`agent_instructions` holds standing text for agents that work on tasks at or below
this note. The chip shows only this note's own instructions, never a parent's. It
stays away when the value is empty, when the project is closed, and when Bob could
not read the value safely: an item that is not text, an item with a line break, an
unquoted item cut short by ` #`, an anchor, or a repeated key. Put quotes around each
item to keep a `#` or `:` in the text.

When local Tasks data is available, the right side shows Ready tasks living in the
note and the cap that applies there, such as `2/5 ready`. Unknown data stays absent; a
missing snapshot is never shown as zero. Areas can show an inbox pill when the inbox
route API says the note is the inbox, and Projects can show a root pill, but cards do
not infer inbox status from the filename or display inherited policy values.

One shared Properties cabinet remains below the card as its foot. `-` arms
the cabinet pick and shows what `--` will do; `-0` toggles Properties; `--`
takes one ladder step. Bare `_` is Vim's first-non-blank motion. `=` opens
the Area or Project settings editor, and `+` opens the generic Property
Editor. A policy chip opens its own setting. See [Cabinets](cabinets.md).
Collapse is per-note for the session.
Collapsing an Area hides its summary, its property chips/readout, and its Ideas
row; a Project keeps its lifecycle line visible.

## Ideas row

An Area or Project that has an [idea note](https://bobs-org.github.io/idea-notes/)
shows its parked tasks in one row under the chips:

```text
💡 sase ideas    P1 11   P2 14   P3 55   ·  5 due
```

- The name opens the idea note. A count opens it at that priority's heading, and
  `due` opens it at `Due today`.
- A count is every open task of that priority in the idea note, due ones included.
  A level with no tasks is left out.
- `due` counts the tasks scheduled for today that are not yet marked Ready for the
  day: status `[ ]`, today's `[scheduled:: ]` date, and no `[fresh:: ]` mark for
  today.
- The counts come from the Tasks plugin and follow an edit to either note. Until
  Tasks has loaded, the row is only the link, never zeros.
- The row folds with the card.

## Idea note card

The idea note shows a card with an `IDEAS` kicker, a dashed tile, and a link to its
owner. The card takes the owner's hue. Its one line has the number of open tasks,
the same counts as the owner's row, and the next date a parked task is scheduled for
after today:

```text
86 tasks   P1 12   P2 14   P3 57   P4 3   ·  2 due            next Dec 2
```

An idea note without an owner says `NO OWNER` and which link to fix. The card has a
Properties cabinet, and no Settings button.

## Child catalog cabinets

Child catalogs render as [cabinets](cabinets.md) above the Properties
cabinet: Areas, Projects, Notebooks, Albums, and Prose, each starting closed
with an honest summary. Projects leads with the open count
(`4 open · 4 closed`); Areas and Notebooks keep `N <noun>s · K
nested`; Albums add a ` · N root` tail when render-time vault-root slices
are present (`3 albums · 2 root`, or `2 root albums` when the area owns
none). The Albums cabinet mounts whenever owned albums plus those slices are
greater than zero, so an area such as `gtd.md` can show **🌳 ROOT** (or
**🌳 LIFE** when `vault.root_file: life`) rows
without a stored `## Albums` section and without a Sync action that would
write root albums into the note. Each slice row keeps the album emoji and
title, a quiet outlined `🌳 ROOT` (uppercased `vault.root_file`) badge, an area-hued local count with the
album total (`11 in Dev / 15`), the slice's lead chip and age, and opens the
album from the title or `slice.first_record_path` from the count or lead.
Prose leads with `1 prose note` or `N prose notes`. Each Prose row
keeps the inline `link — summary` shape; a row without a summary ends in an
inline `＋ Add summary` ghost that opens the child note and focuses `summary`.
When any child lacks a summary the header carries a `⚠ no summary +N` chip
(`N prose notes need a one-line summary`, problems `summary-missing:N`). `-`
always arms the numbered pick, including on a card whose only extra is Prose;
`--` or `-1` opens that extra. A note with saved versions or old reading
copies adds a [Snapshots](cabinets.md) cabinet on top of the stack, so no
other cabinet's number moves; its header counts open tasks
(`v3 · 2h ago · 12 open · 4 fewer`), and a row opens that version's frozen
Outline. The stored callouts stay in the note and
show in Source mode and every fail-open context; Prose has no stored callout
and hides nothing. See [Cabinets](cabinets.md) for order, defaults, the pick,
and absorption.

## Link-walk rail

When the note has a sibling ring or a parent tour, the card docks a
[link-walk](bob-navigation-hotkeys.md#link-walk) rail as its floor: the last
child, below the cabinet stack. `‹ prev · ↑ parent · next ›` steps the ring
(the `↑` item is absent for a Top-level sentinel, and present as `↑ <stem>` —
for example `↑ root` or `↑ life` — when the parent is the vault root). `⏮ parent · ticks · parent ⏭`
tours occupied parents in outline order; a wrapping arm shows `↺`. A singleton
with no other parent has no rail — the kicker already names the parent. The
rail is compass chrome, not a cabinet: it has no digit and never sits
inside a collapsible body. A click re-resolves the walk, then runs the same
`[n` / `]n` / `[N` / `]N` commands as the keys so jump history agrees.

## Report-backed live parts

The card subscribes to the already-shared Areas and Projects report services and
patches itself in place when a report with other contents arrives. Painting
still starts no per-card fetch and no Bob process. The parts below keep showing
the last good report while Bob reads it again, so a badge or count never blanks
after an edit. When that read fails they stay, and the open and today tooltips
say that the last refresh failed. Only a missing report, or one without this
note, hides them; the card keeps painting everything local.

- **Blocked reasons:** a dependency-blocked Project names up to two `waits on`
  links (a `+N` remainder when more wait), and an inherited-blocked Project
  names its nearest blocked ancestor (`parent project [[sase]] is blocked`).
  The links navigate like crumbs.
- **Close dates:** a DONE or CANCELED project without a line date shows the
  report's `closed_on`. A date on the `^prj` line always wins.
- **Open and Today readouts:** Projects show `N open` and `N today`; Areas show
  direct `N today` only. A missing snapshot leaves them absent, never zero.
  Sub-area and sub-project counts never appear on the card.
- **Foot lint:** the foot chip counts the row's `contract_issues` alongside the
  local lint, and its tooltip names each issue. When a first affected setting
  is known, clicking the chip opens the Property Editor on that setting; the
  chip never opens the Properties cabinet by itself.

## Data and display rules

The cards use Bob's existing Area and Project type classifiers. Untyped notes do not
become homes based on their filenames. `bank.md` is excluded by its canonical path
because it is the taskless Bank hub, never an Area note; an accidental `area` type does
not make it eligible. The configured vault root (`root.md`, or
`vault.root_file`) is excluded the same way: it is the path-canonical
vault-root card, never an Area. The untyped type notes, `_templates/`, `done/`, and
`_conflicts/` are also excluded.

Painting uses the metadata cache, confirmed local Markdown bytes, the local home-hue
resolver, the ledger type-hue API, the synchronous Ready snapshot, the tasks the
Tasks plugin holds, and synchronous reads of the cached Areas and Projects reports. It does not start a Bob process or
write the vault. If the card cannot safely own its title or source range, the native
title and heading remain available. Source mode, embeds, hover previews, canvas,
print, and mobile use Obsidian's ordinary note presentation.

While a Project card is mounted, the recognized `^prj` line (the first body task
line before any H2) renders slightly larger and medium weight, in Live Preview
and Reading view alike. The decoration touches only that line, never moves the
cursor, and is removed on unmount or in Source mode.

For album and Record cards, see [Album Cards](albums.md) and
[Record Card](record-card.md). For the vault-root title card, see
[Root Card](root-card.md). For notebook, prose, and reference title cards,
see [Notebook Card](notebook-card.md), [Prose Card](prose-card.md), and
[Ref Card](ref-card.md). For editing YAML properties, see the
[Property Editor](property-editor.md).
