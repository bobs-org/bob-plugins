---
title: "Track Card"
description: "Reference for the track title card: identity, tally, provenance slot, header actions, header ownership, Outline cabinet, rail, and record styling."
---

Bob Ledger Tools paints a **Track Card** at the top of a stored album track
(`<album>/tracks/<field>/<ancestor keys…>/<value>.md`; flat tracks omit the
ancestor directories) in desktop Live Preview and Reading view. Tracks are
bob-owned, read-only projections: `bob albums sync` is the
only writer. Track identity comes from the canonical path and stored
frontmatter, so the card can mount before the album report loads. The report's
`album_tracks_v1` capability is an optional patch for report-backed counts,
state, and navigation. The card never spawns bob and never writes the vault.

**Local first.** Everything the card hides is decided from the page's own
bytes and the mounted view, never from the album report. Native Properties are
hidden only while the mounted card has confirmed `props_v1` evidence and the
current source bytes match Obsidian's cached frontmatter. If the source read,
metadata, capability, or title-slot mount is missing or uncertain, native
Properties and stored Markdown stay visible. A report that arrives late, goes
stale, or never arrives never revokes ownership the local source granted.
Live Preview uses a card widget at the frontmatter boundary when it cannot
adopt Obsidian's title slot. Reading starts its own source read, so it does
not need an earlier editor visit.

## Identity

The tile is a **divider**: a card silhouette with a raised tab on its top
edge, wearing the choice emoji in the album hue, else the Lucide `tag` icon.
The tab's horizontal offset steps with the choice's position in its field
ring, quantized to five stops; it sits at the left stop when the position is
unknown. A subtrack nudges the tab right by its outline depth; it never
animates. The form — not the hue — names the species in grayscale and
forced-colors.

The **TRACK · Album · Field · Ancestors…** kicker uses the album page and
schema from Obsidian's cached metadata, with path-derived labels as the local
fallback. The album crumb links to the album note, and each ancestor crumb
links to that parent track. The field crumb carries the field's sentence as
its tooltip (`<Field> — <sentence>`) when the field is described. The kicker
stays on one line; long linked labels
use an ellipsis. The title is the choice label with its leading emoji moved
into the tile; it wraps naturally, and the file stem never leads the page.
A choice description, when present, sits under the title as a two-line
clamped subtitle (full text on hover). Local album schema wins, then the
page `summary:` fallback, then a current list-report patch; a stale report
never leaks a description. When the choice has no description, the Schema
Card exposes `albumSchemaOpenChoiceDescription`, and the report names
`album_choice_descriptions_v1`, a faint `＋ Add description` ghost opens
the Schema Card on that choice. Otherwise the slot stays empty.

The dek is data-driven chips, never scraped prose. The primary tally comes
from the stored `[!track]` title line — the same snapshot the reader sees —
in either stored byte shape. Report numbers join only when the report item's
state is `current`, so two snapshots never mix: then `of N` (the album's
record total, the number the Album Card shows), `newest <Mon D>` (from the
report item's `latest`), and group chips that link to the sibling track for
each group value when that field is tracked (from the item's `breakdown`).
Otherwise the chips are static stored text. A nested track also says
`here · in subtracks` in the dek. The noun comes from the report
entry's `singular` or `noun`, then the album's local `record.singular` or
`record.noun`, and finally `record`; a plural is never trimmed to guess a
singular. A matching report item may also patch the local label, tally, and
album details. Missing or mismatched report data leaves the local card intact
with `unknown` state and no invented member count or `1 of 1` ring. The card
adds no bob process or vault mutation.

One provenance slot sits at the right of the dek row, with exactly one
message at a time:

| Report item state    | Sync flight         | Slot shows         | Action                         |
| -------------------- | ------------------- | ------------------ | ------------------------------ |
| `unknown` or no item | any                 | `◇ Generated`      | —                              |
| `current`            | any                 | `◇ Generated`      | —                              |
| `stale` or `missing` | queued or running   | `Refreshing…`      | —                              |
| `stale` or `missing` | idle                | `Needs refresh`    | `Refresh` (single-flight sync) |
| `stale` or `missing` | last attempt failed | `Couldn't refresh` | `Retry`                        |
| `edited`             | any                 | `Edited by hand`   | `Restore` (existing confirm)   |

`Generated` is a button-less caption with an accessible description:
"Assembled by bob from the zettels whose Section is …; edit the zettels, not
this page." One persistent polite live region per mounted card announces a
settled sync for an item that was stale or missing when the flight started:
`<Label> refreshed` on success or `Couldn't refresh <Label>` on failure.
Ordinary repaints are silent. Only a matching report can show the red
**Edited by hand** pill and enable **Restore**. Restore asks for confirmation,
moves the edited file to system trash, syncs the album, and reopens the
generated track when it returns.

The header carries two actions. **＋ \<Noun\>** copies a capture draft seeded
with this choice (`Name @<album>/`, then `- <field>:: <choice key>` with the
canonical field key and choice key, so `bob capture --dry-run` plans a record
carrying the track's field value for scalar and list Choices fields alike);
the Notice names what was copied. **⊞ Schema** opens the album Schema Card at
this track's own choice, with its field in view ("Album field settings — edits
the album's schema, not this page"). The `=` key opens the same Schema Card at
this track's own choice (its field in view).
The Task card palette command on a track does the same, reading the track's field from cached
frontmatter and never falling through to the bullet picker. `Space` leaves those notes to Vim. Each record's meta
line already carries its own `↗ <Noun>` link to the source record; the header
no longer duplicates it.

Empty tracks, including empty subtracks, are valid pages, not errors: the dek
shows one quiet teaching strip ("No zettels in this section yet. Set Section
to 🔁 Turn… on a zettel, or press ＋ Zettel."), the Outline cabinet is omitted,
and nothing implies a refresh would populate the page.

Every stored frontmatter key (`parent`, `type`, `album`, `track_field`,
`track_value`, `track_parent`, `title`, `aliases`, `summary`) is bob-owned and read-only, so the
Properties cabinet (`-0`) never invites an edit. Its footer stamp says
`generated · current`, `generated · needs refresh`, `generated · refreshing`,
`generated · couldn't refresh`, or `edited by hand`; when no matching report
is available it says `generated · report unknown`. The `+` action still opens
the generic Property Editor, with all nine managed keys locked.

## Header ownership

The generated header — the walk line and the `[!track]` callout below it —
is hidden only after the card in that exact view owns the page. Ownership
requires all of these:

- the card is mounted and connected in desktop Live Preview or Reading view
  in Obsidian's title slot;
- frontmatter ownership was accepted for that mount (the `props_v1` and
  source-versus-cache checks above), for the page's own path;
- the header recognizer accepts the current source bytes;
- in Reading view, the renderer's section positions for the walk line and the
  callout match the recognized source lines exactly.

A Live Preview fallback widget at the frontmatter boundary and a Reading
body-inserted card never own the page: native Properties and the stored header
stay visible below them.

The recognizer accepts both stored header shapes. The current shape gives the
tally its own line:

```markdown
> [!track] 3 restaurants
> Every restaurant in [[eat|Eat]] whose Status is 💚 Liked.
> Generated by `bob albums sync` — edit the restaurants, not this page.
```

A described choice adds an italic lede on the head and a blank quote line
before membership (`> [!track] 3 restaurants _Places I want to go back to._`
then `>`). Undescribed pages stay byte-identical to the three-line form.
The older shape keeps `Every … in [[album|Label]]` on the tally line and
continues with `> whose …`; it has no lede. Both shapes also cover the empty-track
instruction (`… lands here. Set …`), group tallies, `includes` for list
fields, and the hub-only walk line of a single-choice field. Chapter
sections style a `*{lede}*` line after the section meta as
`.bob-track-section-lede`. For the stored
contract both shapes implement, see
[Album tracks](https://bobs-org.github.io/records/#album-tracks). The tally, member
noun, album link, field label, and choice label must agree with the page's
frontmatter and canonical path. This is a generated-grammar and local-identity
check only: it does not prove that every grammar-preserving edit was
machine-generated, nor does it compare a field's display label or member count
against an authoritative schema or report. When an empty track's writer trailer directly
follows the callout, the claim also covers that trailer line, because Live
Preview folds it into the callout widget. A populated track's writer trailer
is hidden only while its header is owned in Live Preview; a fallback shows the
stored trailer with the rest of the header. Source mode always shows the stored
document.

Only the header is checked. The whole-page digest is not consulted, so a page
edited below an intact header still absorbs, and a page edited by hand still
shows the **Edited by hand** pill. Live Preview hides the header behind one
atomic replaced range; a selection strictly inside it, or an open Find panel,
reveals the stored text. Reading tags only the renderer-verified walk
paragraph and callout. The file bytes never change.

The stored header stays visible (fail open) when:

- the header is edited or malformed: an extra or missing quote line, text
  continuing the callout, an edited tally, membership, or provenance sentence,
  or a missing or edited walk line;
- the only `[!track]` callout is later in the body or inside a fenced block;
- the frontmatter contradicts the path (album, field, value, or title), or a
  key is duplicated;
- frontmatter ownership is not accepted, the mount is detached or on the wrong
  path, or either view falls back outside the title slot (the Live Preview
  frontmatter-boundary widget or a Reading body mount);
- a Reading render is stale or its sections shift away from the source lines;
- a Live Preview edit breaks the header (the header returns at once, and is
  hidden again when the header is valid);
- the view is Source mode, mobile, an embed, a hover popover, a canvas node,
  or print; print styles restore any hidden Reading nodes;
- the source is invalidated, the mode switches, the leaf closes, or the plugin
  unloads; each releases the hide immediately.

The callout type keeps its disc icon and colour even with the card off.

## Outline cabinet

An **Outline** content cabinet (`-1`, above Properties, below Tracks) reads
like the Prose Card's Outline. A track page that was printed also shows the
album's [Snapshots](cabinets.md) history filtered to its own prints, on top
of the stack (`-3`), with `album history · Close · 1 edited since v6` (or
`album history · Close unchanged since v6`) in its closed header. A
Snapshots row opens the version sheet on that track's **Contents**. Outline is one flat list of quiet numbered rows:
own records first, then each subtrack section with its records, recursively.
Each row jumps to its heading; the faint `↗` opens the source record (or the
subtrack, for a section). A section row with a choice description shows that
text as a muted italic one-line second line.

Only sections and records become rows. Notes and every other
record-internal heading stay out: each record's `Notes` sub-section reads as
a faint `1 note` / `N notes` measure instead (`N notes on this record` on
hover), and each section reads `N <plural>` counting the records beneath it,
nested subsections included. Measures are plain text, never chips or emoji.

The closed header leads with the count (`11 zettels`, or
`37 zettels · 8 subtracks` on a chapter). The cabinet appears only when the
track has at least one record. Without an explicit `cabinets.track.outline`
rule it starts closed. Bryan's config sets
`cabinets.track.outline: { open_up_to: 10 }`, so the cabinet opens on first
paint unless the track holds 11 or more records, counted as in the header.
Clicking a row scrolls to
that exact heading level and occurrence; in Live Preview the cursor moves to
its source line. The cabinet has no stale or missing sync badge and no Sync
action; refresh and retry belong to the provenance slot. A report-confirmed
hand edit keeps its `✎ edited` attention.

## Tracks cabinet

On a Track Card, the **Tracks** cabinet shows the current field as an
expandable choice tree. The current choice is marked, its ancestor branches
open, and each choice links to its track; empty choices show a zero count.
Prev/next rail stops use the same tooltip. The header reads
`N tracks · <Field>`, counting the current field's tracks with nested
subtracks included.
Without an explicit `cabinets.track.tracks` rule it starts closed, and Track
Cards ignore broad `cabinets.all.outline`, `cabinets.all.tracks`, and
`open_up_to` rules so the cabinet catalog stays closed beside the page's
record sections. A `{ open_up_to: N }` rule compares the current field's track
count: Bryan's config sets `cabinets.track.tracks: { open_up_to: 29 }`, so the
cabinet opens on first paint unless the field lists 30 or more tracks. Set
`cabinets.track.tracks: open` to opt in explicitly. The old
`cabinets.track.records: open` spelling still opens the track Outline.

## The rail

When a matching report is available, the walk rail docks as the card floor
from the album report's field ring; without the report patch, the card has no
report-derived rail. Its center reads `<album> · k of n` and keeps the complete
album, position, and field in its accessible name. With at least three tracked
fields, the group row has a previous and next arm around the field position.
With two fields it has one centered `⇄ <Field>` arm because both directions
lead to the same other field, with no wrap glyph; with one field the group row
is hidden. In a narrow card (the shared 28rem breakpoint), the step row reads
`‹ k/n ›` with working previous and next links. Their visible labels collapse
to arrows while their accessible names retain the full track labels. `]n` /
`[n` step to the neighbouring track in the field's ring (declared choice
order, wrapping); `]N` / `[N` jump to the first track of the neighbouring
tracked field, wrapping across the album's fields in schema order. See
[Link walk](bob-navigation-hotkeys.md#link-walk). Missing siblings read as
ghosts with a sync hint; opening a missing canonical track syncs the album
instead of creating a note.

For a subtrack, the center `↑` opens its immediate parent track. A root track's
`↑` still opens the album. The sibling arms stay within the same parent.

## Record sections

Record and section headings keep scoped styling only — no per-heading widgets
and no work while scrolling or typing. One hairline rules each member heading
in Reading and Live Preview; the first record heading has no line above it.
Section headings and their `↓` meta lines are quieter than record headings.
The generated record meta paragraph is small and muted. Only a plain featured-value quote
immediately below that metadata gets the 2px album-hue bar; authored quotes
elsewhere stay unchanged. The `[!track]` callout color uses an RGB triple so
Obsidian's callout styles remain valid in both themes. The writer's exact
`<!-- bob:track … -->` trailer remains in the file and digest. Live Preview
hides the rendered line only while the header is owned; a fallback shows the
stored trailer with the rest of the header. Source mode always shows the stored
document.

The meta line's `↗ <Noun>` link opens that section's source record; there is no
click-to-open on the heading itself, so cursor placement in Live Preview Vim
stays clean.

## Numbered headings

The card recognizes numbered headings only when the generated track page has
`section_numbers: true` in its frontmatter. It removes at most one leading
section token from record and subtrack titles used by open-record links, the
Edit Guard, and the Outline cabinet. The token follows Prose's heading grammar:
`1.`, `1.2`, or `1.2.3`. De-numbering undoes bob's one-backslash escape for any
token-shaped title: after the page number is removed, `1\. Introduction`
recovers `1. Introduction`, `1\.5 million users` recovers `1.5 million users`,
and `1\.16.0 changelog` recovers `1.16.0 changelog`. Titles such as `1\.x`,
`30 Burger`, and `2024 taxes` stay untouched, as does every title on an
unnumbered page.

The classifier uses bob's generated metadata line: a column-zero link to a path
under `/tracks/` marks a section; a `↗` link to a record marks a record. Other
headings are body headings and keep their authored text. Pages without the
literal `section_numbers: true` gate keep every heading unchanged, including
titles that happen to start with a number. The `section_numbers` frontmatter key
is bob-owned on tracks, so it stays locked in Properties. The Album Schema Card
shows a field's `numbered` setting as read-only beside `suggest`; configure that
field in the album schema.

On numbered pages, Reading and Live Preview wrap only the generated heading
token. It uses Prose's muted, normal-weight, tabular-number style; in wide
Reading panes the number hangs in the left gutter, while narrow panes, Live
Preview, and print keep it inline. The Outline cabinet shows the same token in
a muted number column and keeps the title and source link de-numbered.

The card is absent in Source mode, where the stored page already reads as a
clean document.

## Real-Obsidian acceptance

`scripts/obsidian-track-ui-e2e.cjs` drives Track Card acceptance in an
isolated scratch vault generated by the real `bob albums sync`. By default it
runs every suite in order, each with its own vault and Obsidian process, and
writes one combined report:

- `baseline`: Reading, Live Preview, and Source open the generated bytes
  without rewriting them.
- `mounts`: cold Reading-first and Live-Preview-first opens, a held card
  source read (with the hidden editor's text also withheld, so Reading keeps
  native Properties until its own read lands), report capability arrival,
  title-slot fallback, Source restoration, unload cleanup, and byte
  preservation.
- `ownership`: both stored header shapes (the generated one, plus the other
  shape converted from the synced bytes) in both view orders from cold caches.
  It checks exactly one visible card and hidden Properties, inline title, walk
  line, and callout above the first record H2, using computed style,
  ancestors, and geometry. It also covers an edited header that stays visible,
  an edited body that absorbs, the empty track, and Live edits that release
  and reclaim. Real `]n` and `]N` keys run with Vim on, mapped like the vault
  vimrc, through a ring step, a wrap, field jumps, the empty track, and the
  single-choice ring. The suite also checks Source mode, a denied embed, print
  media, title-slot fallback, unload and re-enable, and unchanged bytes.
- `floor`: closed cabinet defaults despite broad thresholds, cabinet order and
  Tracks `-2` / Outline `-1` / Properties `-0` keycaps, duplicate-title source
  jumps, Outline note-count measures with Notes and Draft kept out of the rows,
  current and empty track
  chips, one/two/three-field rail forms, the truthful footer stamp, one border
  per H2, featured versus authored quotes, the narrow rail, and a hidden Live
  Preview trailer with unchanged stored bytes.
- `acceptance`: the representative track set (a long walk-line title, an
  emoji-less album, a 16-choice field, an 88-record track, and a nested chapter
  outline with ancestor crumbs, a singleton ring, an empty subtrack, nested
  Outline/Tracks cabinets, described liked/nested choices, and muted
  section-lede rows) with exactly one
  card and an absorbed header in Live Preview and Reading view; a narrow pane
  and 200% zoom without horizontal overflow; a Live Preview `--` / `-1` dash
  pick that opens and closes the Outline cabinet; a keyboard-only cabinet toggle;
  and unchanged vault bytes.
- `look`: a numbered leaf with 88 records and a numbered nested chapter in
  light and dark themes, both built by real `numbered: true` sync (the ledger
  `status` field and the nested `section` field) so the pages stay exactly as
  `bob albums sync` wrote them. It needs a bob reporting
  `album_track_numbers_v1`, otherwise the suite reports unrun. It checks Reading
  and Live Preview token styles, the wide hanging gutter, narrow and print
  inline fallbacks, the Outline cabinet on the numbered nested chapter and on
  the 88-record leaf in light and dark themes (no Notes row, a visible N-notes
  measure, transparent row backgrounds, no overflow at narrow width or 200%
  zoom), 200% zoom clipping,
  plugin-unload cleanup, and unchanged vault bytes. Run both themes with
  `npm run test:e2e:track-card-look`.

```sh
BOB_BIN="$(command -v bob)" xvfb-run -a node --experimental-websocket \
  scripts/obsidian-track-ui-e2e.cjs \
  -e /snap/obsidian/current/app/obsidian \
  -r /tmp/track-card-report.json \
  -o /tmp/track-card-shots
```

Add `--suite acceptance` (or `baseline`, `mounts`, `ownership`, `floor`, `look`) to
run one suite, and `--theme dark` to run it under the dark base theme
(`light` is the default). Reports record each check, the theme, the plugin
commit and built `main.js` hash, the bob version, and the tested header
shapes. Screenshots land in the `-o` directory.

## Edit guard and source record

The first edit in a typing burst shows one notice per burst: "Tracks are
generated — this edit stops bob from refreshing <choice label>. Edit the
<record noun> instead." **Open <record label>** opens the source record at the
matching heading; hold Mod while clicking to open it in a new tab. **Undo**
uses Obsidian's editor undo. The notice skips IME input, Bob's annotated
machine writes, and edits made while a modal is open.

The command **Open track record at this section** (`bob-ledger-tools:open-track-record`,
palette only) opens the enclosing record at the matching section; outside any
record section it opens the first record. It has no default hotkey. Each
record's meta line carries its own `↗ <Noun>` link to the same target. A
missing track names its album title from the cached album report when
available, falling back to the folder stem.
