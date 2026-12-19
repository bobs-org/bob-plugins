---
title: "Ref Card"
description: "Reference for the ref title card: identity, provenance, reading state, printed-from version, and keys."
---

Bob Ledger Tools paints a **Ref Card** at the top of a library reference in desktop
Live Preview and Reading view. Native Properties remain visible until the `props_v1`
evidence allows the card to own them. The note's ordinary title remains when a
matching opening H1 cannot be adopted. A note qualifies when it has exactly the `ref` type and
lives under `ref/`; root `*_ref` hubs, mixed types, `ref_history/`, asset folders,
templates, and conflicts stay untouched. The `ref` species follows the shared card
precedence rules, so another card that owns the note keeps control.

## Identity

The ribbon tile carries the icon for the reference kind. The **REF** kicker names the
kind and links to its parent crumbs in the root hue. The title uses `title:`, then the
first body H1, then a humanized filename stem. The card hides an H1 only when its text
matches the card title; a different H1 remains in the note body. An optional one-line
`summary:` appears as a short dek.

The byline shows each available fact independently: `author:`, a positive integer
`duration_seconds:` as `45 sec` / `M min` / `H h M min` (else `duration_minutes:` as
`6 h 13 min`), the host from `source_url:` (or legacy `url:`),
the `published:` date at its written precision, and the producing agent from
`agent:` plus an optional `agent_url:`. A `videos` note with `video_format: short`
wears a quiet **Short** pill beside the title. When `narrator:` is present, the author slot reads
`Oliver Burkeman (read by the author)` if the narrator equals the author, and otherwise
`Oliver Burkeman (read by Jane Doe)`. Unsafe or non-HTTP source URLs are omitted.
Missing facts do not leave placeholder labels or zeros.

A valid agent name with a safe HTTPS agent URL paints a robot plus a real external
link (`research.9n.final ↗`) with the accessible name `Open SASE agent <name> on <host>`
and a `name · URL` tooltip. A valid name with a missing or unsafe URL paints a muted
robot plus the name with no arrow, no link, and no tab stop. An invalid or missing
name paints nothing, and source handling stays independent. Names are 1–64 ASCII
characters (`[A-Za-z0-9][A-Za-z0-9._@+-]*` with at least one letter); URLs must be
absolute HTTP(S) with a host, no credentials, no whitespace or bad escapes, and
case-preserving paths. The byline wraps between facts; on narrow cards the agent
fact ellipsizes while its full name stays in the accessible name and tooltip.

The foot shows `created:` or, when that is absent, `captured:`. The Properties
cabinet keeps every YAML key in source order. Reference identity and sync-owned values, such as
`id`, `ref_type`, `source_pdf`, `source_pdf_sha256`, `highlights_*`, `pipeline_version`,
`source_markdown`, `agent`, `agent_url`, `duration_seconds`, `video_format`,
`shared_at_seconds`, and legacy provenance, are grouped under **Managed**
with byline placement for the producer pair. Citation fields remain ordinary
note-local properties.

## Access and reading state

When `source_pdf:` names a safe vault-relative PDF, **PDF** opens it through the
Highlights API on macOS when available, and through Obsidian elsewhere. A `videos` note
with a validated YouTube URL paints **▶ Watch** first (or **▶ Watch · M:SS** plus a
quiet **From start ↗** when `shared_at_seconds` is set). Watch opens that external URL
only and never mutates a task or starts a Pomodoro. **Copy moment** opens a compact
modal that copies `[M:SS](https://www.youtube.com/watch?v=<ID>&t=<secs>s)`; Esc, `q`
outside the input, and `Ctrl+[` dismiss it. Videos never fake a **Listen** chip from
`narrator:` or the YouTube URL. The **Listen** chip opens a declared companion `audio:`
file through Obsidian. When that file is absent, an audio-primary note opens its
`source_url:` as a passive link: a note is audio-primary when it has a `narrator:`
field, or when `source_url:` is a Spotify episode (`open.spotify.com/episode/…`).
Otherwise the chip is hidden. Neither action builds a shell command from frontmatter.

Reading state comes from one shared `bob ref list` snapshot. It patches the lane,
Today marker, annotation counts, reread version, identifiers, and diagnostics into the
card's existing slots. A missing or stale report leaves the local identity card intact.
The card reserves the readout area only when the note declares PDF or audio;
it never invents reading progress or annotation counts.

## Printed from

A reading copy printed from a kept version shows a **Printed from** strip below its
details, even on a compacted card: `PRINTED FROM v6 · Dec 13 · 2 newer versions ·
Changes since`. It names the version, the day bob kept it, and where the note stands
now: `unchanged since`, `N newer versions`, or `edited since`. A copy of an album page
reads that page's own drift. A version whose text was not kept, or is damaged, says so
and offers no comparison. **Changes since** opens the version sheet on that comparison
(see [Cabinets](cabinets.md)). The strip reads the shared
[SnapshotService](https://bobs-org.github.io/develop/plugins/plugin-apis/#snapshots-v1)'s
cached `bob snapshots list`, so painting it never starts bob; a new list repaints it.
A reference that is not a reading copy, or whose note has no history, shows no strip.

## Chapters

A book reference (one whose `bob ref` row carries a `book` object; see
[Book births](https://bobs-org.github.io/highlights-create/#book-births)) gets a
**Chapters** cabinet above Properties. It absorbs the stored `## Chapters`
`[!chapters]` catalog per [Cabinets](cabinets.md#absorption-and-fail-open):
the Markdown stays byte-for-byte bob's, and its rendered section hides only
while a working cabinet with a valid ownership claim is mounted.

- **Header.** bob's counts, current chapter, and remaining length, for example
  `Chapters · 4 of 17 read · up next 5. <title> · 17 min · 3 h 41 min left`,
  plus `N skipped` when chapters were skipped. Missing facts are omitted, and
  there is never a percentage. A stale snapshot shows a `stale` stamp.
- **Spine.** One slim segment per chapter in reading order. Widths follow
  chapter length when every length is known in one unit; otherwise segments
  are equal and the spine says lengths are unavailable. Filled means read,
  a teal outline marks bob's current chapter, a dim hatch means blocked, and
  `⊘` means skipped. Every state also has a glyph and text.
- **Rows.** The stored catalog's links and part groupings, with part labels
  in small caps and task-link rings on each row.

Values come from the shared `bob ref list` snapshot plus a cached
`bob ref show` detail read for the visible book; painting, folding, and
scrolling never spawn bob. Cold or invalid detail, Source mode, mobile,
embeds, hover previews, print, and plugin unload keep the stored callout
visible. Non-book references keep the compact details fold.

## Keys and takeover

In Live Preview Vim normal mode, `=` opens the Reference editor: the shared Property
Editor on Bob's `REFERENCE` settings contract when Bob reports the
`props_ref_contract_v1` capability, else focus-or-add on `title:`. `+` opens the
ordinary Property Editor, `-0` toggles the Properties cabinet, and `--`
compacts the card to its kicker and title. On a book reference, `-1` toggles
Chapters, and `--` steps the cabinet ladder, whose one rung is Chapters,
instead of compacting the card. `-` arms that pick; bare `_` is
Vim's first-non-blank motion. See [Cabinets](cabinets.md).

The Reference editor holds six editable rows — Title, Summary, Authors, Published,
Source, and Aliases — each with Bob's validation and a previewed, undoable
`bob props` write. Title also retitles a matching first-body H1 in the same atomic
write, syncs marker-held fields to the PDF marker at the next writing scan, and names
the reading task's unchanged link text with a jump to it. Three owned-elsewhere rows
stay read-only with Bob's reason: Reading opens the reading task (a
legacy note without one says so instead), Lives under opens Change reference
home through `bob ref reparent` when that capability is confirmed (else the
reading task, as with Reading), and File name opens Command Mode while
copying `bob ref rename <stem> <NEW>`. Adding, removing, reordering, or retyping
fields — and any edit to `id`, `status`, `parent`, `ref_type`, pointers, hashes, or
`pipeline_version` — is refused, as are PDF writes, scans, task creation, and bundle
moves. `y` stays the YAML escape. Done on a changed task-owned `parent:`
offers **Move the reading task to X?** (Enter runs `bob ref reparent`; Esc,
`q`, and Ctrl+`[` restore only that span). Missing capability is put-back-only
and names `Ctrl+Shift+M` on the reading task. Esc, `q`, and Ctrl+`[` also back
out of stages and close the editor.

The card paints when the note passes the
Ref species and library-path checks. It replaces the ordinary title only when a matching
opening H1 can be adopted. Native Properties are hidden separately, and only while the
generic `props_v1` source and ownership checks pass; uncertain metadata or ownership
keeps native Properties visible. The managed reading-task embed remains visible below
the card as its editable control. Painting, folding, and resizing never spawn Bob or
write the note or PDF.

The [Reading Board](https://bobs-org.github.io/ref/#reading-board-in-obsidian) uses
the same lane and kind words for the reading queue, including `🎬 Video` (and
`🎬 Video · Short` when the row is a Short). Unfiltered boards include videos;
`type: videos` still filters. For loose properties, use the
[Property Editor](property-editor.md); for sibling title cards, see
[Notebook Card](notebook-card.md), [Prose Card](prose-card.md),
[Root Card](root-card.md), and
[Area and Project Cards](area-and-project-cards.md).
