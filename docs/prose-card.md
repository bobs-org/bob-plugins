---
title: "Prose Card"
description: "Reference for the quiet prose title card: identity, measures, outline, and keys."
---

Bob Ledger Tools paints a **prose card** — a quiet title page — at the top
of a prose note (`type: [[prose]]`, including the legacy `[[article]]`
spelling) in desktop Reading view and Live Preview. When eligible, it
replaces the in-document native Properties block. The **PROSE** kicker names
the parent crumbs; the folio tile holds the title's initial (or the pilcrow
icon). The title reads `title:`, then the first alias, then the verbatim
file stem; the required one-line `summary:` dek shows in italics. A missing
summary shows a quiet `＋ Add summary` ghost where the dek would sit; clicking
it opens the Property Editor on `summary`.

When the file stem supplies the title, its tooltip says `Title from the file
name — press = to set one`. The title uses Bob Prose's heading face only
while that plugin's look class is active. The `§` chip runs Bob Prose's
**Toggle section numbers** command, which flips `section_numbers` through
bob in one undoable edit; the chip is inert only when Bob Prose is absent,
disabled, or older. It reads local `section_numbers`: an absent key or
`true` is numbered, `false` is unnumbered, and other values show a warning.
The foot carries the
authored `created` stamp and the Properties cabinet. When the prose note has
siblings or other occupied prose parents, a
[link-walk](bob-navigation-hotkeys.md#link-walk) rail docks as the card's
floor, below that cabinet.

The measure row comes from Bob Prose's read-only `api.prose` v1 snapshot.
The card uses Bob's word total, rounds it to the nearest 10 below 1,000 and
the nearest 100 from 1,000 up, and estimates reading time at 230 words per
minute. It shows the exact section count and counts only stub sections with no
deeper section as `N to write`; an umbrella heading with written subsections
is not counted. Missing parts are omitted rather than shown as zero. Word
counts are approximate because they include heading text.

If Bob Prose is absent, disabled, or exposes an older API, the card stays
identity-only and hides the measure row. With API v1 loaded, the row reserves
its height while a snapshot is pending. A refusal shows Bob's message instead
of empty measures. The foot lint chip counts Bob's findings. The Outline [cabinet](cabinets.md) is closed
by default unless `cabinets:` opens it; `-` or a `to write` chip opens it.
The open Outline cabinet lists every section in place with no inner scroll;
the card grows, and `--` closes it. Outline rows (and findings that name a
line) are anchors, so link-hint tools such as Jump to link (`Ctrl+L` in Bob's
vault) label each visible row, and choosing a hint jumps the same way a click
does. Outline rows show Bob's number only when numbering is on, the
de-numbered title, and `≈ words` or `to write`; a row whose section has a
one-line section summary adds a second muted italic line with the full text in
a tooltip. A section holding only its summary still shows `to write`. A jump checks Bob's saved line
against the current buffer heading, then pairs by order with metadata-cache
headings if the line no longer matches. Findings jump to their reported lines.
An expanded empty Outline explains its state: it asks for Bob Prose when the
plugin is unavailable, says when it is reading, and explains when Bob has not
read the note yet. A refusal says Bob declined the note; after outline retries
fail, the measure row shows Bob's error and the Outline says Bob could not read
the note. A ready note with no sections says `No sections yet.` When Bob Prose
loads or reloads, the card reconnects and refreshes without a repaint gesture.
The derived Prose [cabinet](cabinets.md) lists direct child prose notes above
the Outline cabinet when any exist; it has no stored section and hides
nothing.

The card never computes counts, numbers, or stubs, starts Bob, or writes the vault.

## Keys

In Live Preview Vim normal mode, `=` focuses `title` (Add mode prefilled
when missing), `+` opens the Property Editor, `-` arms the cabinet pick, `-0`
toggles Properties, and `--` takes one ladder step. Outline is rung `1`;
child prose notes add a Prose cabinet as rung `2`. A lone Outline cabinet
opens with `--` or `-1`. Bare `_` is Vim's first-non-blank motion. See
[Cabinets](cabinets.md). The card owns only the inline title: every body
heading is a numbered section and stays visible. Painting never spawns bob
and never writes the vault. Source mode, embeds, hover, canvas, print,
mobile, uncertain evidence, failed mounts, and unload keep or restore
native Properties.
