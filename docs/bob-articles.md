---
title: "Bob Prose"
description: "Format prose notes, extract and inline sections, and toggle section numbers with Bob Prose."
---

Bob Prose keeps Bob prose notes formatted in Obsidian. A prose note is a note
whose body is free-form authored Markdown typed `type: "[[prose]]"`; notes
typed with the legacy `[[article]]` spelling count too. Bob Prose formats each
note's layout and section numbers with `bob prose`, gives it a reading look,
and previews adoption before converting a note.

The [Snapshot sheet](prose-card.md#snapshot-sheet) runs through Bob Prose's
snapshot API, described with the [API](#prose-snapshot-service). Bob Ledger
Tools' shared snapshot service does the work.

The plugin id stays `bob-articles`, as do its existing command ids, settings
keys, and `.bob-article` CSS class. The section gesture is **Ctrl+Shift+E**.

<!-- BEGIN GENERATED: facts -->
## Plugin facts

| Fact | Value |
| --- | --- |
| Name | Bob Prose |
| ID | `bob-articles` |
| Version | 0.6.6 |
| Minimum Obsidian version | 1.8.7 |
| Desktop only | No |
| Description | Format Bob prose notes, preview section extraction and inline, toggle section numbers, and adopt notes as prose. |
<!-- END GENERATED: facts -->

<!-- BEGIN GENERATED: commands -->
## Registered commands

| Command | Command ID | Default hotkey |
| --- | --- | --- |
| Convert note to prose note… | `convert-to-article` | — |
| Extract or inline prose section | `toggle-prose-section` | Ctrl+Shift+E |
| Extract section to prose note | `extract-prose-section` | — |
| Format prose note | `format-article` | — |
| Inline prose note into parent | `inline-prose-note` | — |
| Toggle section numbers | `toggle-section-numbers` | — |
<!-- END GENERATED: commands -->

## Formatting prose notes

Bob Prose keeps prose notes formatted with `bob prose format`. Formatting runs
on save, when leaving the note, or on command:

- **Format prose note** formats the active prose note immediately.
- **Toggle section numbers** turns the active prose note's heading numbers off
  or on. It reads `section_numbers` from the note's frontmatter: `false` turns
  numbering on, and anything else turns it off. bob writes the new
  `section_numbers` value and renumbers or strips the headings in one plan,
  which the plugin applies as one undoable edit. If the installed bob does not
  support `--section-numbers`, the command shows bob's error and changes
  nothing.
- **Convert note to prose note…** previews adopting the active note as a prose
  note and converts it after you confirm. When the note has no summary, enter a
  one-line Summary in the preview; Convert stays disabled until it is filled in.
- **Extract section to prose note** previews moving the heading section under
  the cursor from an area, project, or prose note into a new prose note.
- **Inline prose note into parent** previews folding the active prose note back
  into its parent section.
- **Extract or inline prose section** runs the extraction preview at the cursor.
  If bob reports that the cursor is on a prose link stub, it previews inlining
  that note instead. The preview shows bob's summary, counts, findings, and each
  changed file's diff; the host diff starts open. Extraction includes a Summary
  field and an editable note name, and refreshes the preview as either changes.
  A summary callout directly under a section heading prefills Summary. Extract
  stays disabled while Summary is blank. Press **Enter** to confirm;
  **Esc**, **q**, or **Ctrl+[** closes the preview. `q` types normally in either
  Summary field and in the extract note-name field. Bob remains responsible for
  deciding eligibility and for writing the conversion.
- A one-line section summary is authored as `> [!summary] TEXT` directly under
  its heading. Bob Prose styles that title-only callout as a muted italic dek in
  Reading view and Live Preview, in any note. Callouts with a body, a fold
  marker, or annotation metadata keep their regular callout appearance.
- The commands need the Obsidian desktop app. If the installed `bob` predates
  `prose extract` and `prose inline`, Bob Prose shows **Update bob to extract
  prose sections** once per session. If it supports conversion but predates the
  summary fields, Bob Prose keeps the older modal and shows **Update bob to add
  prose summaries** once per session.
- The save and leave triggers run the same formatter automatically when their
  settings are on.
- The status-bar section item describes the active note only: background tabs
  never paint or clear it, and with the same note open in two panes the active
  pane's cursor wins.

## Settings

Bob Prose is the only plugin in this repo with a settings tab. All five
settings live under **Settings → Bob Prose**:

| Setting | Key | Default | Effect |
| --- | --- | --- | --- |
| Format on save | `formatOnSave` | On | Ask `bob` to format a prose note before saving it. |
| Format when leaving the note | `formatOnLeave` | On | Format the saved prose note after it stops being active. |
| Prose typeface | `articleTypeface` | Serif | Serif body text with the theme's heading face, or keep the theme typeface. |
| Show stale-number hints | `staleNumberHints` | On | After a typing pause, underline section numbers that will change on save. |
| bob path | `bobPath` | Auto (blank) | Find `bob` in its usual install locations or on `PATH`; set an explicit path to override. |

The **Extract or inline prose section** command defaults to **Ctrl+Shift+E**;
the other commands have no default hotkey. Run commands from the palette or
change the binding in Obsidian's hotkey settings.

## Read-only Prose snapshot API

The plugin exposes the cached Bob Prose plan at
`app.plugins.getPlugin("bob-articles")?.api?.prose`, namespace version 1.
Feature-detect `version === 1` before using it. `snapshot(path)` returns
`null` until Bob has remembered a plan for that vault-relative path; reading
the snapshot never starts Bob. A snapshot is frozen and contains `path`, a
monotonic `generation`, `status` (`ready`, `refused`, or `failed`), Bob's `outline` and
`findings`, `refusal` (`{ code, message }` or `null`), and `numbering`.
Refused plans preserve Bob's message and findings, and can have a null outline.
After outline-read retries fail, a `failed` snapshot has a null outline, no
findings, and a refusal with Bob's failure code and message.

Outline reads use a 5-second Bob timeout and retry transient timeout, spawn,
stdin, and invalid-JSON failures up to three attempts, with waits of about one
and three seconds. Format-on-save, format-on-leave, and adopt keep their
1.5-second gesture timeout. Each outline attempt reads the open editor when it
contains text for the note, then falls back to the vault's cached file text. If
Bob reports `not-article` while metadata identifies a prose note, Bob Prose
tries once more from the cached file text within the same three-attempt budget.
It ignores late results and stops retrying after unload, a
newer request, or when no open Markdown view still shows that prose note.

The plugin triggers workspace event `bob-articles:prose-api-changed` after its
API is installed on load and after `api.prose` is removed on unload. The API
namespace stays version 1.

`printSnapshot(path, versionId)` asks Bob for that version's verified Markdown
and returns `{ ok, text }` or a typed failure. `diffSnapshot(path, options)`
runs `bob prose diff -f json` for the Changes views: `options.from` is the
saved version, `options.to` is another saved version, and `options.stdin`
sends the live buffer with `--stdin` so unsaved words count. `--stdin` cannot
be combined with `to`. Both methods spawn Bob only when called.

`subscribe(fn)` calls `fn(path)` after each remembered plan or forgotten path,
and when a reading copy starts or stops printing. It returns an unsubscribe function. Read the snapshot again inside the callback.
Late plans do not replace a newer cached generation. The Prose Card consumes this
API without spawning Bob or writing the note.

## Prose snapshot service

`api.prose` also runs `bob prose snapshot`, on the desktop app only. These
members are additive to version 1; feature-detect each one. Bob Ledger Tools'
shared [`snapshots` service](https://bobs-org.github.io/develop/plugins/plugin-apis/#snapshots-v1) does the
work with Bob Prose's bob path, plan refresh, and repaint. Without Bob Ledger
Tools, previews and writes return
`{ ok: false, code: "needs-ledger-tools", message }`.

| Member | Result |
| --- | --- |
| `snapshotPreview(path, { parent })` | What a snapshot would do now. Writes nothing. |
| `snapshotWrite(path, options)` | Keeps the note's text and, unless `markdownOnly`, prints a reading copy. `options` also takes `label`, `parent`, and `onKept`. With `snapshotId` it prints that kept version instead; `again` allows a second copy. |
| `snapshotBusy(path)` | Whether a write is running or waiting for this note. |
| `snapshotPrinting(path)` | The version ids whose reading copies are being made now. |
| `snapshotAvailable()` | Whether bob lists `prose_snapshot_write_v1`; `null` until bob has read a note. |
| `snapshotRefresh(path)` | Rereads an open note's plan, and so its history, from bob. |

Before a preview or a write, the service saves the open editor and reads the
file back. If the file isn't the editor's text after one retry, nothing runs
and the result is `{ ok: false, code: "not-saved", message }`. The write
passes the file's SHA-256 in `-e`, so bob refuses if it changes again.

Writes run one at a time per note; previews don't wait for them. `onKept`
receives bob's early `version_kept` line while the PDF is still printing.
`ok: true` means the text is kept, and `json` is bob's report: check
`json.reading.state` for the reading copy. A refusal or a lost result is
`ok: false` with a `code` and `message`, plus `kept` when the text was kept
first. Either way the service rereads the note's plan from bob.

## Related

- [Prose notes](https://bobs-org.github.io/prose/) — the prose-note format
  this plugin maintains.
- [Prose Card](prose-card.md) — the property card that reads this plugin's
  snapshot API.
