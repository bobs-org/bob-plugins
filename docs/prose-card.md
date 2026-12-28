---
title: "Prose Card"
description: "Reference for the quiet prose title card: identity, measures, outline, beats, and keys."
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

When Bob Prose has saved versions, a derived Snapshots cabinet appears at the
top of the card's cabinet stack. Its closed header shows the latest version, age, and live word
drift. It lists the newest five versions first, then **Show older (n)**. Each
row shows its label, date, word count, change from the previous version, and a
chip with the reading-copy state (`⊗ abandoned` when the reading task was
dropped). A kept version without a copy offers
**Retry** or **Create reading task**, except while its copy is `printing…`,
`waiting to file`, or `not here yet`. A chip opens its reference; a kept-text row
opens the read-only version sheet. The sheet renders the saved Markdown,
copies its exact source, and steps between versions with `[` and `]` (or the
visible Older and Newer buttons). **Changes since** compares this version with
the live buffer (unsaved words included). **Changes in** compares it with the
version before it. Tab cycles Full text, Changes since, and Changes in.
Inserts are bold and underlined; deletions are struck through, so the
comparison stays readable without color. Unchanged sections fold into one
line. A first version, a neighbour whose text was not kept, a damaged
neighbour, and a version with no edits each show one plain sentence. `y` or
Copy Markdown copies the source, and Esc / `q` / Ctrl+`[` close. Bob Prose prints
the verified text and runs `bob prose diff` only when those views open;
painting the cabinet uses cached data and reference metadata.

## Snapshot sheet

`gs` in Vim normal mode opens the Snapshot sheet, as do the `=` editor's
Snapshot row, the cabinet's **＋ Snapshot** button, **Snapshot this note** in
the palette and Command Mode (command id `open-prose-snapshot`), and the
existing Highlights snapshot commands when the active note is prose. The sheet
opens at once, focused on an optional one-line label, and fills in bob's
answer: the next version, its word difference, and where the reading task will
go. **change** opens the existing area and project picker and applies to this
snapshot only. The same command works on every other note kind bob keeps; see
[Every eligible note](#every-eligible-note).

| Key | Result |
| --- | --- |
| Enter | **Snapshot + reading task**: keeps the text, prints a PDF, and adds a task to read it. |
| Shift+Enter | **Markdown only**: keeps the text with no PDF, reference, or task. |
| Esc, `q`, Ctrl+`[` | Closes the sheet. `q` types while the label has focus. |

A focused button keeps its own Enter. The sheet closes when the text is kept,
not when the PDF is done, and the caret goes back where it was. `v4 kept`
arrives first, then one of these:

| Toast | Meaning |
| --- | --- |
| `v4 ready to read` | The task is filed. **Open** shows the reading copy. |
| `v4 kept · waiting to file` | The PDF is queued on this host. |
| `v4 kept · reading copy failed` | bob's reason follows. **Retry** prints the kept text, even if the note has changed since. |

If nothing was kept, the sheet stays open with the label and the reason.
Unchanged text reads `Unchanged since v3, 5h ago.` The first button becomes
**Create reading task for v3**, or **Print v3 again** when v3 already has a
copy, and Markdown only is disabled. An unread earlier copy gets one quiet
line. The shared snapshot service in Bob Ledger Tools owns buffer saves and
runs one request per note, which outlives the sheet; after a lost result the
next paint rereads history instead of guessing. Bob never writes to the note.

### Every eligible note

With a bob that reports `snapshots_v1` and `snapshot_write_v1`, `gs` and
**Snapshot this note** open the same sheet on every kind bob keeps: albums,
their track pages and records, projects (terminal ones too), areas,
notebooks, and ordinary notes with no card. bob's subject kind decides, not
the note's card: the sheet runs `bob snapshots keep` through the shared
snapshot service. A prose note keeps the layout above and its
`bob prose snapshot` path. Every other note shows a species badge in its
card's accent hue, then these rows:

| Row | Shows |
| --- | --- |
| Keeps | What is frozen: `this note` (and how many notes it embeds), or `the whole album · 76 records` for an album, a track page, or a record. |
| Version | The next version and its change, in the kind's own unit: `12 words · 4 more than v6, 3h ago`, `12 open tasks · 4 fewer than v6, 3h ago`, or `2 new · 5 edited since v6, 3h ago` for the album family. |
| Prints | On a track page or record only: the page that prints and its own drift, such as `Close · unchanged since v6` or `Close · already printed from v6`. |
| Task | Where the reading task goes, with **change**. When a copy already answers, **Copy** names it instead. |
| Label | The optional one-line label. It has focus when the sheet opens. |
| Options | Only where a print flag means something: **Show #hide notes** (`-U`) on the album family, **Include closed tasks** (`-C`) on projects and areas. Changing one asks bob again, because a copy is per (version, page, options). |

The buttons follow bob's answer for the page you started on:

| bob says | Enter | Shift+Enter |
| --- | --- | --- |
| Changed, or no version yet | **Snapshot + reading task** | **Markdown only** |
| Changed, but this page's content is unchanged since a version that printed it | **Keep v7 · Close is already printed from v6**: keeps the album, makes no new copy | **Markdown only** |
| Unchanged, page never printed | **Create reading task for v7 · Close** | Disabled: nothing new to keep |
| Unchanged, page already printed | **Print v7 · Close again** | Disabled |

The first keep of a note adds bob's one-line disclosure: the version keeps the
exact text, including `#hide` notes and closed tasks the PDF omits. An unread
copy of this page gets one quiet line, such as `v6's Close copy is still
unread.` Before a single-note keep the service saves the editor and passes
`-e`; before an album-family keep it saves every unsaved editor on the album
note or under its folder. Toasts, Retry, and focus work as above, and Retry
reprints with the options first asked for.

bob refuses reference notes, daily and period notes, `bank.md` and bank
months, the vault root (`root.md` / `vault.root_file`), and mail notes. On those, `gs` shows bob's one teaching
sentence as a notice, such as `2026/20261215.md is a daily note. Daily and
period notes are already dated records; vault Git keeps their history.`, and
never opens the sheet. With an older bob the command stays prose-only, as
before.

The card never computes counts, numbers, or stubs and never writes the vault.
Beats row actions are the exception, as described next.

## Beats: the album behind a post

An album can name the prose note it feeds in its `prose:` block. Each record is
then a **beat**: one piece of the draft, with a status, a section, and a place
in the story. The note's card gains a pill, an album link, and a cabinet. A
note no album names shows none of them. To bind an album, press `b` in its
[card editor](albums.md#prose-binding).

- **Pill.** `📇 5/71 placed` joins the measure row, and its tooltip names the
  album. It shows even when the other measures don't. Clicking it opens the
  [Beats sheet](beats-sheet.md).
- **Album link.** `📇 <album title>` sits at the right of the Outline header,
  and it shows while Outline is closed. It is a vault link: clicking it opens
  the album without opening or closing Outline, `Ctrl`/`Cmd`-click or a middle
  click opens it in a new tab, and hovering previews it. Jump to link
  (`Ctrl+L`) labels it in Live Preview and Reading view. The album's card
  links back to this note; see [Album cards](albums.md#prose-binding).
- **Beats in Outline.** When bob reports `prose_align_v1`, each section's
  beats live under it in the [merged Outline](#merged-outline). With an older
  bob, a **Beats** cabinet sits between Prose and Outline and starts closed.
  Its header reads `5 of 71 placed`, `⚠ to fix +N` appears only when bob
  reports a problem, and **Open sheet** opens the
  [Beats sheet](beats-sheet.md).

### Merged Outline

When bob reports `prose_align_v1` and the album's binding is ready, Outline is
the one place where the post's headings and the album's sections meet, and the
Beats cabinet does not mount. The closed header reads
`Outline · 7 sections · 3 of 11 placed`. After it come the album link,
`⇄ Align N` when bob has N album edits that would line the sections up with the
headings, and, when bob reports a beat problem, `⚠ to fix +N`. `⇄ Align N` opens
the [Align sheet](align-sheet.md), as `gB` does; it never opens or closes
Outline. Open, Outline is a compact list in
the post's order, one line per section:

| Row | Shows |
| --- | --- |
| Matched | Number, title, summary, and `≈ words` or `to write`, then `placed/active ▸` |
| Umbrella | A matched section with no beats of its own: a dim `(placed/active)` for its subsections |
| `¶ Intro` | The text before the first heading, with its words and beats |
| Post-only | `not in album` and `—`: the album has no section for this heading; [Align](align-sheet.md) can add one |
| Album-only | `◌`, the label in italics, `no heading yet`, its beats, and **Copy heading** |
| Duplicate | `⚠ needs matching` on the second of two headings that read the same; the beats stay with the first |
| No section | Active beats with no usable section |

None of these is a warning. Planning a section before you write it is normal,
and so is prose with no beats. Every state says what it is in words, not only
in color. The caret's section reads `you're here`. Click a count to open that
section's beats: the same rows and actions as below, with Undo. Opening or
closing Outline folds every section back to one line. A title jumps to its
heading. An album-only row jumps to the heading it would go before.
**Copy heading** copies a heading for that section, such as `## Conclusion`,
at the level its siblings use; Bob Prose numbers it on the next format. Bob's
beat problems sit in a **Needs a fix** strip at the top. Parked beats sit in
one line, `Parked · 🌱 2 seeds · ✂️ 1 cut`, that opens the Beats sheet.
Findings come last.

The list joins Bob Prose's outline of the open buffer with bob's report on the
saved file. A heading pairs with a section by its words, as in bob, so a
renumbered heading keeps its section. Sometimes the buffer and the report
disagree, for example after an unsaved heading edit. Then the header shows
`updating…`, and the list keeps the last rows bob agreed with until the next
save. Before Bob Prose reads the note, the rows come from bob's report alone,
with no word counts. When bob holds the binding, Outline shows `⚠ held`
beside the plain outline, never zero beats. A `beats` rule in `cabinets:`
still works: if Outline has no rule of its own, the Beats rule opens Outline.

### Beat rows

In the merged Outline, a section's beats open under it. In the older Beats
cabinet, sections follow the post's outline and read as they do in the post,
each with `placed/active`. Opening that cabinet opens the section your cursor
is in and no other. Click a section's name to jump to its heading; click the
rest of the line to open or close it.

| Row | Shows |
| --- | --- |
| ⚓ Anchor | Its title, then its lead on one dim line |
| 📎 Fold | `title — cue`, under its anchor |
| Placed | One dim line with `✓ placed` |
| Finished section | Folds to `✓` |
| Parked | The last line: seeds, later, and cut, with titles in the tooltip |

In both, problems bob found show in a **Needs a fix** strip at the top, each with
its fix and a link to the record.

Hover a row, or focus it with the keyboard, for its actions: 📌 place, ⏭️ keep
for later, ✂️ cut, and ↗ open the record. On a placed row, ✍️ takes it back to
To write. The row changes at once, then bob writes that one record. If bob
refuses, the row goes back and bob's message shows under it. **Undo** at the
bottom reverses the last change. These actions write the record and its album's
index, never the post.

The card reads the plan from the cached album report, so painting never runs
bob. bob owns the order, nesting, counts, and problems; see
[Album cards](albums.md). Beats needs a bob that reports `prose_albums_v1`.
Without it, or when the binding is broken, the card looks as it does on any
other post, except that a bob with `prose_align_v1` marks a held binding
`⚠ held` in the Outline header.

## Keys

In Live Preview Vim normal mode, `=` opens the Prose editor with Title,
Summary, Lives under, and Section numbers when bob reports
`props_prose_contract_v1`. It opens on the rows; a missing title is an empty
Title row, never a focused YAML input. An older bob opens the generic Property
Editor on its list until that capability is available. `+` still opens the
generic Property Editor, `-` arms the cabinet pick, `-0` toggles Properties,
and `--` takes one ladder step. Outline is rung `1`.
Snapshots takes the top rung when present, so its arrival never renumbers
another cabinet; other cabinets take their places in the fixed stack order. A merged Outline leaves the ladder one
cabinet shorter, because Beats does not mount. A lone Outline cabinet
opens with `--` or `-1`. Bare `_` is Vim's first-non-blank motion. See
[Cabinets](cabinets.md). The card owns only the inline title: every body
heading is a numbered section and stays visible. Cabinet painting never
spawns bob or writes the vault. Source mode, embeds, hover, canvas, print,
mobile, uncertain evidence, failed mounts, and unload keep or restore native
Properties.
