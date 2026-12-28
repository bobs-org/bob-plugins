---
title: "Property Card Cabinets"
description: "Reference for the cabinet stack on property cards: kinds, order, defaults, the - pick and -- ladder, absorption, and passive guarantees."
---

Every [property card](area-and-project-cards.md) ends in one ordered stack of
**cabinets**: named, independently collapsible compartments under the card's
own body. A cabinet has one header row — a chevron, the noun, a one-line
summary that still says what a closed cabinet holds, any attention chip or
stamp, and a keycap — over a body that opens in place. The stack replaces the
old per-card details fold and the loose catalog callouts: child catalogs
render as cabinets above the **Properties cabinet**.

`-` opens the cabinet pick and shows what `--` will do. `--` moves the stack's
water level one drawer at a time: Properties first, then fill from the bottom
and drain from the top, turning only at full or empty.

## Kinds and order

Cabinets stack in one fixed top-to-bottom order. Numbers count upward from
the bottom extra, so they stay useful when one card owns only some of the
family. Properties is always `0`. Resting hover keycaps read `-0` on
Properties and `-1`…`-N` on extras. A compact details fold with no extras
uses `--` as its rest keycap.

| Cabinet | Noun | Role | On |
| --- | --- | --- | --- |
| Snapshots | Snapshots | content | Prose, Album, Track, Record, Project, Area, and Notebook cards with [history](#snapshots) |
| Areas | Areas | content | Area and Project cards |
| Projects | Projects | content | Area and Project cards |
| Notebooks | Notebooks | content | Area and Project cards |
| Albums | Albums | content | Area and Project cards |
| Prose | Prose | content | Area, Project, and Prose cards |
| Beats | Beats | content | Prose cards whose note an album feeds, on a bob without `prose_align_v1` |
| Chapters | Chapters | content | Ref Card on a book reference |
| Tracks | Tracks | content | Track Card |
| Outline | Outline | content | Prose cards and the Track Card |
| Branches | Branches | content | Root Card |
| Links | Links | content | Record cards |
| Schema | Schema | config | Album cards |
| Setup | Setup | config | The Bank card |
| Properties | Properties | properties | Every card, always last |

The Properties cabinet is the card's foot: `created` plus every top-level
key, with managed and sync-owned rows grouped under **Managed**. Day, week,
quarter, and year cards have Properties and no extras. A card with no extras
but a compact details fold (notebook, ref, a leaf area or project, and a
record without Links) treats that fold as its one ladder rung. Links is the
record's first numbered extra (rung `1`, keycap `-1`, above Properties `-0`);
with Links mounted the details fold is not a ladder rung. Chapters is likewise
a book reference's only numbered extra on the Ref Card: rung `1` above
Properties `0`, and the ref's details fold stops being a rung while it is
mounted. Snapshots is first in every stack, so it takes the highest number on
its card (`-2` above a record's Links; `-1` on a notebook, whose details fold
then stops being a rung). A note gaining history never moves another
cabinet's key. See [The `-` pick
and the `--` ladder](#the-pick-and-the-ladder).

## Look

Each cabinet is a **drawer front**: a full-width rounded band filled a step
above the card. An open cabinet's body sits in a fainter **tray** joined
directly under that front, so front plus tray read as one compartment.
Spacing, not rules, separates drawers, with a wider gap at each role
boundary (content → config → properties). Clicking anywhere on a front that
is not one of its own controls toggles that cabinet; the `-` pick and
`-0` / `--` keys below are unchanged. Under forced colors, fills vanish and
fronts and open trays are outlined instead.

## Defaults

Every cabinet starts closed the first time a note shows in a session unless a
configured default opens it. A closed header still carries an honest summary —
the count, the field tally, or the first diagnostic — plus any attention chip
and Sync action, so nothing hides silently. Problems never open a cabinet: they
show only in the closed header's chip, summary, and Sync action. A Projects
header leads with the open count (`4 open · 4 closed`), adding ` · K nested`
only for nested open rows. Areas and Notebooks keep `N <noun>s · K
nested`. Albums use that same owned count and add ` · N root` when the Area
Card is painting vault-root slices (`2 root albums` when owned is zero).
Those slice rows are render-time only: the stored `[!albums]` callout stays
byte-for-byte, and a slice-only area never offers Sync to write root albums
into the note. The Track Card Outline leads with its report member count. Open
or closed is session-only view state: never frontmatter, never a vault write,
and never a bob spawn. An explicit session choice always wins over config.

The writer's `- **Closed**` group stays in place inside Projects: its rows
keep their order, links, and decorations, and no generated group duplicates
them. The group folds render-only, default folded, with the existing two-row
peek; expanding shows every closed row and collapsing restores the peek. The
control carries accurate `aria-expanded`, preserves focus, survives repaint,
and fails open with the stored group visible.

A threshold rule decides the cabinet's first paint in a session. Its result is
latched until the config changes; a later count change does not re-fold the
cabinet while it is being read. Fixed `open` and `closed` rules are not
count-dependent. A config edit re-resolves untouched cabinets on their next
paint.

| Cabinet | Count compared with `open_up_to` |
| --- | --- |
| Areas | Direct and nested rows in the stored `[!areas]` callout, or report rows when there is no stored callout |
| Projects | Open rows outside the Closed fold, including nested open rows |
| Notebooks and Albums | Member rows, direct and nested, excluding 🧩 owner-group bullets |
| Outline | On a Track Card, the report member count, falling back to its outline record rows |
| Tracks | On a Track Card, the current field's tracks, nested subtracks included |
| Prose | Direct child prose notes |
| Snapshots | Rows in the card's history; on a Track or Record card, the album versions that printed it |
| Branches | Direct root children left after AREAS and TIME |
| Links | Displayed neighbours (one row each) |
| Beats | Beats in the draft: to write plus placed |
| Chapters | Total chapter tasks in bob's book report |
| Outline on prose cards, Schema, Setup, Properties | No count in v1; threshold rules resolve closed |

## Configuring defaults

A `cabinets:` block in Bob's config opens (or closes) chosen cabinets per card
type. Map a card type (or `all`) to cabinets (or `all`) and `open`, `closed`,
or a one-key `{ open_up_to: N }` rule. `N` is a nonnegative YAML integer. A
threshold opens only when its cabinet has a known count from 1 through `N`;
zero never opens, and `open_up_to: 0` never auto-opens. The CLI ignores this
block.

```yaml
# Property-card cabinets (bob-ledger-tools; "Defaults" above). Every cabinet
# starts closed the first time a note shows in a session.
cabinets:
  all:
    notebooks: { open_up_to: 5 }
  album:
    schema: open
  root:
    areas: open
```

A Beats header reads `5 of 71 placed`, or `No beats in this draft yet`. It
adds `⚠ to fix +N` when bob reports problems, which never opens the cabinet.
**Open sheet** opens the [Beats sheet](beats-sheet.md). When bob reports
`prose_align_v1`, Beats does not mount: its rows open under their sections in
the [merged Outline](prose-card.md#merged-outline), whose header carries the
count and the problems. There, a `beats` rule (for example
`cabinets.prose.beats: open`) opens Outline when Outline has no rule of its
own, and a Beats threshold counts the draft's beats.

A Chapters header leads with bob's counts, for example
`4 of 17 read · up next 5. <title> · 17 min · 3 h 41 min left`, adding
`N skipped` when chapters were skipped and `No chapters` for an empty
book. It never shows a percentage, and it omits the remaining length
unless every open chapter's length is known in one unit.

Card-type keys are the property-card kinds (`album`, `record`, `track`, `day`,
`week`, `quarter`, `year`, `bank`, `root`, `area`, `project`, `notebook`,
`prose`, `ref`) plus `all`, with `article` as an alias of `prose`. Cabinet
keys are `areas`, `projects`, `notebooks`, `albums`, `prose`, `beats`, `chapters`, `tracks`,
`snapshots`, `outline`, `branches`, `links`, `schema`, `setup`, `properties`, plus `all`
(`records` is the legacy spelling of `outline`).
`cabinets.prose.prose` means
the Prose cabinet on prose cards, and `cabinets.record.links` means the Links
cabinet on record cards. Values are `open`, `closed`, or a mapping
with exactly one `open_up_to` key. Other mappings, bare numbers, quoted
numbers, floats, negative numbers, and extra keys are invalid. Precedence,
first match wins: (type, cabinet), then (type, `all`), then (`all`, cabinet),
then (`all`, `all`), then the built-in closed. A matched rule is final: if its
threshold does not open the cabinet, a broader `open` rule does not apply. A
valid pair a card never shows (for example `area.outline`, `album.outline`,
or `album.tracks`) is harmless; those album rules are inert.

Thresholds are accepted for every cabinet kind, but v1 supplies counts only
for Areas, Projects, Notebooks, Albums, Tracks, Prose, Beats, Chapters, Snapshots,
Branches, Links, and Outline on Track Cards. Outline on prose cards, Schema,
Setup, and Properties have no count and therefore stay closed under a threshold
rule. Branches has no `all:` default in Bryan's config, so it starts
closed. Avoid a broad `all: { all: { open_up_to: N } }` rule: it
applies to every cabinet and can open every counted collection at once.

On Track Cards, Outline and Tracks ignore the `all` and other broad defaults;
they remain closed even under a broad `open_up_to` rule. Opt in with an
explicit `cabinets.track.outline` or `cabinets.track.tracks` rule, for example
`cabinets.track.tracks: { open_up_to: N }`. Bryan's config opens the Tracks
cabinet up to 29 tracks and the Outline up to 10 records. Outline is
only present when the track contains at least one record. The Tracks
cabinet shows the current field as a nested choice tree, with the current
ancestor branch open.
The Track Card Outline carries no stale or missing sync badge and no Sync action;
the provenance slot owns refresh and retry, while a report-confirmed hand edit
keeps its `✎ edited` attention. The legacy `cabinets.track.records` key still
opens the track Outline.

If `cabinets` is not a mapping, the whole block is ignored; a bad key or value
ignores only that entry and keeps the rest, logging one warning per config.
Mobile, a missing file, or a parse error all fall back to closed. A config edit
reaches untouched cabinets on their next paint and invalidates their threshold
latches.

## Snapshots

The top cabinet lists kept versions and their reading copies, newest first.
It appears as soon as a note has history, even when its only row is an old
reading copy marked `text not kept`. Ordinary notes have no card. Use `gs`
to open the [Snapshot sheet](prose-card.md#every-eligible-note) there or on
a card that has no history yet.

On a Prose card the rows come from Bob Prose's cached plan. On Album, Track,
Record, Project, Area, and Notebook cards they come from the shared
[SnapshotService](https://bobs-org.github.io/develop/plugins/plugin-apis/#snapshots-v1)'s one cached
`bob snapshots list`, so painting starts no process.

The closed header gives the newest version, its age, and the live drift
in the kind's own units. For example, it shows
`v7 · 3h ago · 76 records · 2 new · 5 edited` on an album, `v3 · 2h ago ·
12 open · 4 fewer` on a project or area, and `v2 · 1d ago · +12 words` on a
prose note or notebook. An album is one subject, so its card lists the whole
album history and each row carries one reading chip per printed page
(`Close ✓ 31 notes`, `Album ✓ 73 notes`); a print with `-C` or `-U` names
those options on its chip, and a `-S` section names `§ <name>` (for example
`§ Intro` for `section:Intro`). A Track or Record card lists the album versions
that printed that page and reads `album history · Close · 1 edited since v6`
(or `album history · Close unchanged since v6`) from bob's per-target members
and measure, so editing an unrelated record leaves it untouched. Filtered rows
show the target's own measure (a track its records, a record its words). A
track or record with no prints has no Snapshots cabinet.

### Reading a version

The cabinet lists the five newest versions first. **Show older (n)** reveals
the rest. A row opens the read-only version sheet, except a `text not kept` row,
which opens its reading copy. On a Prose card the sheet fetches verified
Markdown from Bob Prose, renders it in Obsidian's reading style, and renders
**Changes since** and **Changes in** from `bob prose diff` by section. On every
other card it reads the kept bytes with `bob snapshots show` and the changes
with `bob snapshots diff -f json`, only when a view opens. An Album, Track, or
Record sheet is headed `Album · <what> · album history`. Album and Track
sheets open on **Contents**: the version's record titles under their groups,
in edition order, and each body loads when its row opens (a Track sheet lists
only that track's records). A Record sheet opens on the record's full text. A
Project or Area sheet opens on its frozen **Outline**; a Notebook or ordinary
note sheet opens on its full text. **Changes since** compares the version with
the note now (an open editor's unsaved text included, except on an album,
whose files are read as saved); **Changes in** compares it with the version
before it. Album changes list records as added `＋`, edited `✎`, moved `⇄`, or
removed `−`, with edited records' section diffs one click deep and unchanged
records folded into the summary count. Project, area, and other line diffs
mark inserted lines `+` in bold and deleted lines `−` struck through.

On non-prose sheets, kept text is inert. Dataview and other query blocks show as labelled code,
tasks as glyphs without checkboxes, and links and embeds as plain text, so
nothing in a kept version runs or rewrites the vault. Tab cycles the sheet's
views. The version controls step older and newer with `[` and `]` or their
visible buttons, `y` copies the version's Markdown, and Esc, `q`, or Ctrl+`[`
close it.

### Reading copies

A **snapshot** holds the source text. A **reading copy** adds a PDF, a
reference note and a reading task. Open the reference from its chip, then
use [Printed from](ref-card.md#printed-from) to compare the version you
annotated with the note now.

Reading-copy chips use the reference note's cached frontmatter (bob's
listed status until Obsidian has cached it) and open that note when one is available: `○ to read`,
`◐ reading`, `✓ N notes`, or `⊗ abandoned`. A copy that has no note yet reads
`printing…`, `waiting to file`, or `not here yet`; any other version offers
**Retry** or **Create reading task**, which print that kept version (on a
non-prose card through `bob snapshots keep -s`). **＋ Snapshot** opens the
[Snapshot sheet](prose-card.md#snapshot-sheet) for the current page.
See [Note snapshots and reading copies](https://bobs-org.github.io/snapshots/)
for the equivalent terminal commands and exact recovery from vault Git.

<a id="the-pick-and-the-ladder"></a>
## The `-` pick and the `--` ladder

The grammar applies on every card whose view has a mounted Properties foot, in
Live Preview Vim normal mode.

| Keys | Action |
| --- | --- |
| `-` | Arms the pick on every card. It never toggles anything, and the preview appears. |
| `-0` | Toggles Properties. |
| `-1` … `-9` | Toggles that cabinet. Numbering is unchanged: bottom-up from `1` just above Properties. |
| `--` | Takes exactly one ladder step, then ends the pick. |
| `-` then Esc / `q` / Ctrl+`[` | Cancels. Nothing changes. |
| `-` then any other key | Disarms and passes the key through, so `-_` is just Vim's `_`. |
| bare `_` | Vim's first-non-blank motion again, on every note. |
| bare `0`, `=`, `+` | Unchanged: Vim `0`, species editor, Property Editor. `=` and `+` still disarm an armed pick and pass through. |

**Rungs** are the numbered extras above Properties, including delegated Schema,
Setup, and the prose card's delegated Outline fold, while the Track Card's Outline
is a content cabinet toggled through its own header. A card with no extras but a
compact details fold has that fold as its single rung; the fold has no digit. Day
through year cards have no rungs.

The resolver is pure. Given a snapshot and the path's heading memory, it
returns one plan by these rules:

1. **Properties open → close Properties.** This never reads or changes the heading. `--` opens Properties only on a card with no rungs; `-0` toggles Properties anywhere.
2. **No rungs → open Properties.** Properties is closed and there is nothing else to step, so `--` toggles Properties and `----` is open, then close. With no Properties foot, `--` stays a no-op.
3. **All rungs closed → open the lowest** (rung `1`, or the details fold). The heading becomes up.
4. **All rungs open → close the highest.** The heading becomes down.
5. **Mixed → follow the heading.** Up opens the lowest closed rung; down closes the highest open rung. With no heading, go up.

Worked trace on an area card whose rungs are `1` Prose, `2` Albums, `3`
Notebooks, and `4` Projects, all closed:

| Keys | Preview after the first `-` | Result | Heading |
| --- | --- | --- | --- |
| `--` | `- open Prose` | {1} | up |
| `--` | `- open Albums` | {1,2} | up |
| `-0` | — | Properties opens | up (Properties never steers) |
| `--` | `- close Properties` | Properties closes | up |
| `--` | `- open Notebooks` | {1,2,3} | up |
| `-2` | — | {1,3} | down (you closed something) |
| `--` | `- close Notebooks` | {1} | down |
| `--` | `- close Prose` | {} | down, turns at empty |
| `--` | `- open Prose` | {1} | up |

Day-card trace on a card whose only cabinet is Properties, closed:

| Keys | Preview after the first `-` | Result |
| --- | --- | --- |
| `--` | `- open Properties` | Properties opens |
| `--` | `- close Properties` | Properties closes |

Four dashes are exactly two steps. Key repeat is swallowed while armed. An
armed out-of-range digit nudges `Choose 0–N` (or `Choose 0` on a card with no
extras) and stays armed.

### The preview: every keycap you see is the next key

While armed, every keycap on screen names the very next key to press, and the
`--` target says its verb in words. The `-` keycap means "press `-` again".
Digits mean "press this digit". Chevrons stay honest: they only ever show
current state.

On the card, painted synchronously at 0 ms:

```text
 ▸ Projects   · 4 active                     4
 ▸ Notebooks  · 2 notebooks                  3
┆▸ Albums     · 3 albums          [-] open   2┆   ← dashed accent ring: `--` opens this
 ▾ Prose      · 5 notes                      1
 ▸ Properties · 9 keys                       0
```

- Every keycap lights its digit, and Properties shows `0` instead of `_`.
- The target drawer front gets `data-cabinet-next="open"|"close"` and a verb
  tag just left of its keycap: a mini `-` keycap and the word **open** or
  **close**. An open target wears a dashed accent ring. A close target wears a
  solid 3 px accent stripe on its leading edge.
- When the details fold is the rung, the fold control gets the same attribute,
  ring or stripe, and verb tag.
- When Properties is open, Properties is the target: `[-] close  0`.
- Row height never changes. Arming never moves focus or scrolls.

In the walker footer, the overlay leads with the promise:

```text
▤ Cabinets   [-] open Albums   0 Properties ▸ │ 1 Prose ▾ · ⟨2 Albums ▸⟩ · 3 Notebooks ▸ · 4 Projects ▸   esc
```

- The lead sentence comes first: a `-` keycap, the verb, and the noun. It
  never sheds or truncates. On a card with no rungs it reads
  `[-] open Properties` with the ring on the `0 Properties` chip. Only a card
  with neither a Properties foot nor a rung keeps the muted
  `[-] no other cabinets` lead as the defensive rendering for a `none` plan.
- Chips run in ladder order. `0 Properties` comes first, set off by a thin
  divider, then `1…N`. Open chips are filled and closed chips are outlined.
  The target chip carries the card's ring or stripe.
- Timing: the footer pushes at 0 ms when the armed stack is off-screen, and
  after a 150 ms anti-flash delay when the stack is visible.
- Shedding: `esc` goes first, then chip nouns ellipsize. The label, lead,
  keycaps, and state glyphs never clip. `q` never appears.
- The `aria-live` region (polite) announces, for example:
  `Cabinets. Minus opens Albums. 0 Properties, closed. 1 Prose, open. 2 Albums, closed. Escape cancels.`
- Under `prefers-reduced-motion` there are no transitions, but every cue still
  appears. Under `forced-colors` the ring and stripe use `Highlight` and the
  words carry the meaning.

### Reliability

1. **One resolver.** The preview and the execution call the same pure function.
2. **The preview is a promise.** At `--`, the handler recomputes the plan from
   a fresh, validated snapshot. It acts only if the action and kind match what
   was shown. Otherwise it consumes the key, disarms, and says
   `Cabinets changed — press - again`.
3. **Intent, not toggle.** It never toggles a target that is already in the
   promised end state. That case is refused with the same message.
4. **`--` always ends the pick.** That holds for success and refusal.
5. **Session only.** No vault writes, no bob spawns, no frontmatter.
6. **Guards.** IME composition, modifier chords, window blur, hidden documents,
   mouse down, and leaf, layout, or file changes all disarm.

### Commands

- **Toggle card properties** (`toggle-card-properties`) toggles Properties.
- **Pick card cabinet** (`toggle-card-details`) runs the `-` dispatch and arms,
  including in Reading view.
- **Step card cabinets** (`step-card-cabinets`) takes one ladder step with the
  intent check and no preview. The no-op case shows
  `No cabinets to step` as a Notice.

## Absorption and fail-open

A content cabinet stands in for the bob-owned catalog callout in the note
(`[!areas]`, `[!projects]`, `[!notebooks]`, `[!albums]`, `[!track]`,
`[!chapters]`). The
callout stays in the Markdown, byte-for-byte bob's; only its rendered section
— plus an H2 that labels nothing else — hides while a working cabinet is
mounted. The stored `[!records]` index on an album note paints inline below
the Album Card. On a track page the Outline cabinet follows the
chapter structure as one flat prose-style list with per-record note counts,
and scrolls to headings
at their own level; section rows show a muted one-line description when the
child choice has one. The Tracks cabinet shows that field's choice tree with
the same description tooltips. See
[Album cards](albums.md) and [Track Card](track-card.md). Recognition mirrors `region.rs`: a malformed, duplicated, or
ambiguous region is never absorbed, and a row that no longer looks
machine-owned keeps the source visible. Every claim is fingerprinted and
released on unmount, file change, mode change, and unload. Prose is a derived
cabinet with no stored catalog: it lists direct child prose notes from the
tree index and stands in for no callout, so never generate a `## Prose`
section for it. A card painted before the index first warms gains its Prose
cabinet once the index builds. While a vault change has the index rebuilding,
a repainted card keeps the children it last saw rather than flashing the
cabinet away. Every mounted view of the same parent repaints together when
children are added, removed, or reparented; a failed repaint retries without
an endless loop. Title, first-alias, and one-line summary edits invalidate the
derived digest and the rendered link/dek, so mounted area, project, and prose
hosts update without touching the parent. A Prose row without a summary ends
in an inline `＋ Add summary` ghost; when any child lacks one the header
carries `⚠ no summary +N` (`summary-missing:N`), which never opens the
cabinet. Beats is a derived cabinet too: it paints the beat plan in the cached
album report, stands in for no callout, and hides nothing. It mounts only on
the prose note a ready album binding names, only while bob lacks
`prose_align_v1`, and repaints when that plan changes. See [Prose Card](prose-card.md#beats-the-album-behind-a-post). Links is a derived cabinet with no stored callout: it lists
same-album record links from the shared index and stands in for no callout,
so it has no Sync action and no section to hide. Warm hosts with no visible,
hidden, or broken rows mount nothing; hidden-only and broken-only results
still mount. A never-warm cold or unavailable host mounts nothing and is
never recorded as warm-empty, while a previously warm mount keeps its rows
during a cold window with a quiet updating stamp. The paint digest is
content-only — displayed rows plus hidden/broken totals, warm state, reveal,
and host group — so an edit that leaves rows unchanged neither rebuilds the
card nor re-reads snippets, and an open cabinet keeps keyboard focus. Every
mounted record path holds one shared index subscription —
even without a Links panel — so a cold host or a warm-empty neighbour gains
its first inbound link when the source changes. The broken header chip
(`links-broken:N`) never auto-opens the cabinet.

Record Link dates come from the newest visible body mention whose first-level
note bullet starts with an italic `*YYYY-MM-DD HH:MM* — ` stamp, or `*YYYY-MM-DD HH:MM · 🤖 NAME* — ` when an agent signed the note; hidden and
frontmatter mentions do not supply dates. Incoming snippets use the newest
dated visible body mention, or the last body mention in document line and
column order when none is stamped. Frontmatter links never supply snippets,
and frontmatter-only rows have no snippet line. Clicking a snippet or `↧`
scrolls to its mention in Reading, Live Preview, or Source mode without
changing the leaf's mode. Revealed hidden-only rows use Obsidian's `eye-off`
icon, stay muted, and never expose their source text as a snippet.

Fail-open is total: Source mode, embeds, hover previews, canvas, print,
mobile, a failed mount, uncertain evidence, and any denied context show the
stored section in the same frame. Heading links to a mounted host catalog and
the Outline pane open the matching cabinet. A `#Records` link on an album note
scrolls to the inline index, and a Find hit
inside a hidden range reveals the stored source. Painting, toggling, arming,
picking, cancelling, and the footer overlay never write the vault or spawn
bob; only an explicit **Sync** click invokes Bob's existing writer.

## Keys

In Live Preview Vim normal mode, `=` opens the species editor, `+` opens the
Property Editor, `-` arms the cabinet pick, `-0` toggles Properties, and `--`
takes one ladder step. Bare `_` is Vim's first-non-blank motion. The first
bare `_` per plugin session on a view with a mounted Properties foot shows
`Properties moved to -0` in the walker footer for about 2.5 s; the key is
never consumed. **Pick card cabinet** (palette and Command Mode) runs the
same `-` dispatch, so arming also works in Reading view and digits work in
any mode while armed. Counts, registers, operator-pending keys, Source mode,
insert and visual modes, and views without a mounted foot keep Vim's motions.
