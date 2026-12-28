---
title: "Bob Chips"
description: "Copy text, run bob commands, or add tasks from a named template with a chip in a note."
---

Use `copy:` for literal text, `run:` for [bob commands](#command-chips),
and `add:` for [task chips](#task-chips). For multiple lines use a
`bob-copy` or `bob-run` fence. `Ctrl+T` [adds tasks from a template](#add-tasks-from-a-template).

<!-- BEGIN GENERATED: facts -->
## Plugin facts

| Fact | Value |
| --- | --- |
| Name | Bob Chips |
| ID | `bob-chips` |
| Version | 0.19.0 |
| Minimum Obsidian version | 1.8.7 |
| Desktop only | No |
| Description | Click `copy:` to copy text, `run:` to run a bob command, or `add:` to add a template’s missing tasks or open the last one. ⌘↵ activates a command or task chip. Ctrl+T previews task templates. Supports `bob-copy` and `bob-run` fences. |
<!-- END GENERATED: facts -->

<!-- BEGIN GENERATED: commands -->
## Registered commands

| Command | Command ID | Default hotkey |
| --- | --- | --- |
| Add tasks from a template | `add-from-template` | Ctrl+T |
| Copy chip at cursor | `copy-on-cursor-line` | — |
| Make or edit chip | `make-or-edit` | Mod+Shift+y |
| Run command chip at cursor | `run-at-cursor` | — |
<!-- END GENERATED: commands -->

## Syntax

| You type | You see | One click copies |
| --- | --- | --- |
| `` `copy: ssh apollo` `` | ⧉ `ssh apollo` (monospace pill) | `ssh apollo` |
| `` `copy[Zoom]: https://zoom.us/j/123` `` | ⧉ Zoom (text-font pill) | the URL |
| a ` ```bob-copy Weekly status ` fence | a titled card with a Copy button | the fence body, byte-exact |

```markdown
launch an agent with
``copy[last-week prompt]: Update the last-week period note (`bob periods show last-week` prints its path)``
```

- An unlabeled chip shows its own text, in monospace: it _is_ the literal text.
- A labeled chip shows the label in the text font: it names a thing, like a link.
- With the plugin off, every chip still reads as legible inline code or a fence.

The inline grammar is `copy [ "[" LABEL "]" ] ":" [ " " ] TEXT` inside a
CommonMark code span, after the span's own normalization:

- `copy` is lowercase and first.
- `LABEL` is one line. `\]` becomes `]`, `\\` becomes `\`, and any other
  backslash stays literal. The label is trimmed; a blank label means no label.
- `TEXT` is everything after the colon and one optional space, verbatim. It
  must contain a non-whitespace character, so `` `copy:` `` and a
  whitespace-only payload are never chips.
- There are no other escapes: `\n` copies two characters, and nothing is
  interpolated.

A longer backtick run holds text that itself contains backticks. Inside a
table cell, write `\|` for a literal pipe.

A `bob-copy` fence is for multi-line text that should read as a titled
card: prompts, emails, addresses. Ordinary code listings keep the native
fence copy button. The info string's language token must be exactly
`bob-copy`; the rest is the optional label, with surrounding `[ ]`
stripped. The body is the payload, joined with LF and never trimmed. An
extra empty body line before the closing fence keeps exactly one trailing
newline. A fence nested in a list item dedents under its opening, and an
unclosed fence runs to the end of the note.

The fence renders as a card in the same copy blue: a lightly tinted
header with the copy glyph in a solid blue well, the label, a meta line,
and a Copy button styled like a chip body, above a plain body in the text
font with `white-space: pre-wrap`. On a narrow card the Copy button (and
the meta, when it no longer fits) wraps to a right-aligned second header
row instead of squeezing the title. The meta reads "N lines · M chars" with tabular
figures, plus "· ends with ⏎" when the payload ends with LF. An unlabeled
fence — or one whose section info is missing, as in callouts and some
embeds — is titled "Copy · N lines". The body folds after eight lines
behind a "Show all N lines" toggle; the fold is session-only. Clicking the
body selects text and never copies. Only the button copies, flipping to
"Copied ✓" for about 1.2 s on success.

## Gestures

| Gesture | Where | Effect |
| --- | --- | --- |
| Click / tap a copy chip | Live Preview, Reading view, embeds, hover previews, Tasks query results | Copy the payload |
| Copy button on a `bob-copy` card | Live Preview, Reading view, embeds | Copy the fence payload, byte-exact |
| Palette "Copy chip at cursor" (`copy-on-cursor-line`) | Editor, Source mode and Live Preview | Copy the chip at the cursor, or the only chip in the cursor's task, and flash it like a yank |
| `gy` (normal mode; mapped in the vault vimrc to `copy-on-cursor-line`) | Editor, normal mode | Copy the chip at the cursor, or the only chip in the cursor's task, and flash it |
| `Mod+Y` then `C` (Copy card) | Copy card | Copy the chip at the cursor, or the only chip in the cursor's task, previewed first |
| Palette "Make or edit chip" (`make-or-edit`), default Mod+Shift+Y | Editor, Source mode and Live Preview | Make or edit a copy, command, or task chip |
| Alt+Click a chip | Live Preview | Edit that copy, command, or task chip |
| Move the cursor into the span | Live Preview | Reveal the Markdown source, like a link |
| Enter / Space on a focused copy chip | Live Preview (span) and Reading view (button) | Copy the payload |

Live Preview never moves the caret on click: `mousedown` is prevented and the
widget ignores events. A copy fires only on a primary-button release inside
the same chip after under 4 px of movement, so a drag never copies. Touch taps
work; secondary buttons, cancellations, and releases outside never copy.

## Cursor rule

`api.copyChips.chipAt({ lines, line, ch, scope? })` uses zero-based lines and UTF-16
character offsets. `from` / `to` are line-relative offsets including the
delimiters, with `to` exclusive, matching `scanLine`:

1. A chip under the cursor wins (`from <= ch < to`).
2. Otherwise the only chip on the cursor line wins.
3. Otherwise the `bob-copy` fence the cursor is on or inside wins as a
   block chip (`form: "block"`), with the whole fence payload. Inline chips
   on the cursor line still win, so example spans inside a fence body never
   resolve on their own.
4. Two or more chips on the line with the cursor on none is `ambiguous`:
   "N chips on this line · move onto one". Never guess.
5. If the cursor line has no chip and the caller supplies a valid task scope,
   the only chip on the task's owned lines wins. A nested `#task` subtree is
   excluded. A `bob-copy` fence touched by the scope counts once; other fences
   and frontmatter contribute nothing.
6. Two or more chips in that task scope are `ambiguous`:
   "N chips in this task · move onto one". Never guess.
7. Zero chips, non-`bob-copy` cursor fences, frontmatter, or invalid input is
   `none`.

`scope` is opt-in: `{ kind: "task", lines }` contains the zero-based lines
owned by the cursor's task and must include the cursor line. Ready and
ambiguous results add `scope: "cursor"` or `scope: "task"`; `none` keeps its
`{ state: "none", count: 0 }` shape. Without a valid scope, resolution stays
line-only. `gy` uses the task step when Bob Navigation Hotkeys exposes
`taskScope`; without that plugin it stays line-only. `Mod+Shift+Y` never uses
the task step.

A block chip carries `{ form: "block", label, text, line, from, to }` where
`line` is the cursor line for a cursor result or the fence opening line for a
task-scope result, and `[from, to]` covers that line, so a missing card still
flashes where the chip lives. Fence detection matches the Copy card's
list-nested backtick and tilde fence handling. The cursor command works in
Source mode and with revealed source as well as rendered Live Preview, and
flashes the card when one is visible.

## Look and feedback

Copy chips pair a white Lucide `copy` glyph in a solid blue well with a
tinted body. Unlabeled text is monospace. Labels use the text font at
weight 500. Live Preview spans and Reading buttons look alike, including
in embeds, hover previews and query results.

- **Hue** defaults to `var(--color-blue)`. Set `--bob-copy-chip-hue` on
  `body` in a CSS snippet to recolor copy chips and cards. Face ink mixes
  30% hue into `--text-normal`. The glyph uses `--text-on-accent`.
- **Geometry** uses `0.1em 0.5em 0.12em` padding, `.92em` type, inherited line
  height, baseline alignment and `cursor: copy`. Long faces wrap without
  truncation or isolated glyphs and end caps. With `box-decoration-break: clone`,
  end padding can overhang the column by half an em.
- **Tooltips** appear on hover or focus after 0.4 s. They say “Click to
  copy” or, for labeled chips, “Copy” with a 120-character preview (⏎ for
  line breaks). Live Preview adds “Alt+Click to edit”. Tooltips use
  `role="tooltip"` and `aria-describedby`. They can clip at the editor's top edge.

| State | Look |
| --- | --- |
| Rest | Blue well, 10% body, 50% border |
| Hover | Body at 17%, border at full ink; a 120 ms color transition |
| Pressed | Body at 24% |
| Keyboard focus | A 2 px outline in the ink, offset 2 px |
| Copied (about 1.2 s) | Green well with a white `check`, green-tinted body and border, one pulse in `--bob-yank-flash-bg` (fallback `rgba(80, 200, 120, .35)`), and a polite "Copied" announcement. No toast. |
| Failed (about 2 s) | Red (`--text-error`) well with a white `alert-triangle`, plus exactly one `Couldn't copy: <reason>` Notice. Failures are never silent. |

Feedback never reflows the line. The glyph slot, border width, padding
and font weight stay fixed. The `bob-copy` card uses the same colors,
an 8% tinted header and a Copy button with 12% fill, 50% border and full
border ink on hover. Its `7.5em` minimum width fits “Copied ✓” and “Copy
failed”. The card turns green or red for the same duration as a chip.
The authoring card uses a matching blue, accent or pink icon for Copy,
Run or Add.
The show-all toggle stays muted until hovered.

Reduced motion keeps glyphs and state colors, removes pulses and transitions,
and shows tooltips immediately. Print and PDF show plain inline code and
unfolded fence bodies without controls.

Payloads stay in `textContent`, closures or a `WeakMap`. No payload-bearing
attributes or HTML means Dataview won't rescan `::` in a tooltip.
Reading uses `<button type="button">` with `aria-labelledby` pointing to
“Copy” and the visible face.

## Syntax fallback and exclusions

With the plugin off, every chip still reads as legible inline code or a
fence. Source mode always shows raw Markdown.

These spans never become chips: link labels, wikilinks, fenced and indented
code, math, comments, frontmatter, physical multiline spans, and empty or
whitespace-only payloads. Dataview `=` / `$=` spans and neighboring Bob marks
are untouched. Rendering and copying never write the vault.

## Exactness contract

The clipboard gets exactly the declared text, byte for byte. Preview and
clipboard never disagree. Copy is awaited inside the gesture and confirmed
only after fulfillment; failures report their reason. Nothing is trimmed,
interpolated, HTML-decoded, or otherwise changed.

## Authoring

**Make or edit chip** (`Mod+Shift+Y`) works on all three kinds. Alt+Click
a Live Preview chip or a `bob-run` card's Run button to edit that exact
occurrence from source.

With the keyboard, the card uses the first match below.

1. Multiple selections give **One selection at a time**.
2. A selection, even reversed or Vim visual, supplies the exact text.
   Focus starts on Label.
3. Edit the enclosing `bob-copy` or `bob-run` fence, chip under the cursor,
   or sole chip on the line. With several, move onto one. There is no
   task fallback.
4. Convert a plain code span's CommonMark-normalized text, subject to
   the exclusions above.
5. Insert at the cursor. The card selects the clipboard prefill, if
   available. A late read never overwrites typing or a closed card.

### Kind

Choose **Copy**, **Run**, or **Add** with a click, ←/→, or Space on the
**Kind** row. All three share the optional **Label**. Copy and Run share
the same text, called **Command** in Run. Add has a separate **Template**
field, so switching back keeps a multiline draft intact.

The starting kind is predictable and never switches on its own:

- Editing a chip keeps its kind, so a copy chip that holds a bob command
  stays a copy chip until you pick Run.
- A selection, a plain code span, or a clipboard prefill starts in Run when
  Command Mode resolves its text as a bob command line, including one
  only another host can run. Text that would resolve once `bob` is added
  (`task reconcile`) also starts in Run and offers **Add bob**.
- Everything else starts in Copy, and so does all new text without Command
  Mode. A late clipboard prefill picks the kind once, unless you already
  picked one.

### Make a task chip

1. Press `Mod+Shift+Y` where you want the chip and choose **Add**.
2. Tab to **Template**. Type part of a name or ID to filter the list, then
   press ↑ or ↓ or click a match to fill in its ID. You can also type the
   exact ID. An unknown ID blocks Save.
3. Check **Tasks** for the titles, destinations, and dependencies. ＋ marks
   what would be added and ✓ marks what already exists. The preview uses
   the same cached list as `Ctrl+T`.
4. Press Enter to save the chip. This edits the note without adding tasks.
   To change it later, Alt+Click it in Live Preview or press `Mod+Shift+Y`
   on the chip. Choose a different kind to convert it.

### Run validation

In Run, a **Steps** row checks each `&&` step or fence line live against
Command Mode's catalog, without running anything:

```text
╭─ ▶ COMMAND CHIP ──────────────────────────────────────────────────╮
│ Kind      [ Copy | ▶ Run | ＋ Add ]                               │
│ Label     [ Sync calendar and inboxes                           ] │
│ Command   [ bob gcal sync -n 2 && bob gkeep pull && bob gmail…  ] │
│ Steps     ✓ Sync Calendar events         writes · preview skipped │
│           ✓ Drain Keep inbox             writes · preview skipped │
│           ✓ Sync Gmail label             writes · preview skipped │
│ Preview   ▶ Sync calendar and inboxes · 3            inline chip  │
│ Markdown  `run[Sync calendar and inboxes]: bob gcal sync -n 2 …`  │
╰─ ⏎ save · ⇧⏎ new step · Tab next field · Esc cancel ──────────────╯
```

| Step mark | Meaning | Save |
| --- | --- | --- |
| ✓ title, effect, note | A catalog command. The note says what a click will do: **runs now**, **preview skipped**, **asks first**, or **opens its output** | Allowed |
| ✗ step and reason | Command Mode refuses it: no `bob`, shell syntax, an unknown or excluded command, or a missing argument | Blocked, with bob's reason |
| ⚠ step and reason | Only another host can run it | Allowed, with a warning: a Mac-only chip may be written on athena |
| · step | Command Mode is missing, disabled, or still loading its catalog | Allowed: the card says the commands can't be checked here |

A trailing or doubled `&&` and other syntax faults also block Save. When a
step lacks its leading `bob` and adding it would make a command, the
**Add bob** button (in the Tab cycle after Command; Enter or Space presses
it) inserts `bob ` before each such step and keeps every other byte. The
card rechecks when Command Mode's catalog changes.

### Preview, keys, and save

The inert preview shows the chip or card, including ⊘ for a refused
command. Markdown shows the exact replacement. Empty or whitespace-only
text, multiline labels, fences in tables, unknown template IDs and ✗
steps block Save. Shift+Enter starts another line in Text or Command,
making a fence. Add always stays inline.

Tab and Shift+Tab cycle through Kind, Label, the current field and **Add bob**
when offered. Esc, Ctrl+[ or q cancels. In text fields q types a q.

Enter or `Mod+Shift+Y` writes one undoable edit and parks the cursor after
the chip. Nested fences retain the list item's indentation. If the note,
editor or captured source changed, **The note changed — reopen the card**
appears and nothing changes. Saving never runs a command or adds tasks.

## Command chip grammar

A command chip is a `run:` code span or a `bob-run` fence that holds a bob
command line. `api.commandChips` exposes the grammar. Live Preview, Reading
view, embeds, hover previews, and Tasks and Dataview results render and run
`run:` spans (see [Command chips](#command-chips)); `bob-run` fences render
as [sequence cards](#the-bob-run-card).

| You type | Parses as |
| --- | --- |
| `` `run: bob task reconcile` `` | Unlabeled chip, text `bob task reconcile` |
| `` `run[Sync]: bob gcal sync -n 2 && bob gkeep pull` `` | Chip labeled `Sync`, one `&&` sequence |
| a ` ```bob-run Morning sync ` fence | Block chip: the body, one step per line |

The inline grammar is `run [ "[" LABEL "]" ] ":" [ " " ] TEXT`. It is the
copy grammar above with a lowercase `run` prefix, so labels, escapes,
longer backtick runs, and `\|` in table cells work the same way. `TEXT` is
verbatim. The grammar never judges the command: Bob Command Mode decides
whether every step starts with the word `bob` and whether the text is free
of shell syntax. Plain `` `bob …` `` spans never become command chips.

A `bob-run` fence follows the `bob-copy` fence rules. The language token
is exactly `bob-run`, and the rest of the info string is the optional
label. The body is LF-joined and verbatim. A fence nested in a list item
dedents under its opening, and an unclosed fence runs to the end of the
note.

One pass finds all three kinds. Command and task chips skip link labels, wikilinks, and
physical multiline spans. The scanner also ignores both kinds inside math
(`$…$`, `$$…$$`), `%%` comments, and HTML comments. An unclosed comment opener shields the rest of its line, and the
⌘↵ rule also skips chips and `bob-run` fences inside multi-line `%%`,
HTML-comment, and `$$` blocks. Dollar amounts such as `$5 and $6` stay
prose.

Serializing writes an inline span for one-line text and a `bob-run` fence
for multi-line text. The fence marker is longer than any fence run in the
body, even an indented one, so a body line never closes the fence early.
A multi-line payload in a table cell is refused with **can't put a bob-run
fence in a table cell**, and a blank one with **nothing to run**.

### Which chip ⌘↵ targets {#which-command-chip-targets}

Command and task chips count together as **action chips**. For example, on
a row with both `` `run: bob plan` `` and `` `add: week-review` ``, move the
cursor onto the one you want. A copy chip never counts here. `gy` sees only
copy chips.

`api.commandChips.chipAt({ lines, line, ch, scope? })` is the pure rule
that decides what ⌘↵ runs. Coordinates match `copyChips.chipAt`:

1. The cursor is on or inside a `bob-run` fence: that fence. Any other
   fence, and frontmatter, is `none`.
2. An action chip under the cursor (`from <= ch < to`): that chip.
3. The cursor is on a link: `none`, so the existing ⌘↵ chain opens it.
   Links are Markdown links and images, wikilinks and embeds, autolinks,
   and bare `http(s)://` URLs outside code spans.
4. One action chip on the line: that chip. Two or more is `ambiguous`:
   **N action chips on this line · move onto one**.
5. The line holds any link: `none`, so the line's own target wins.
6. The only action chip in the task scope: that chip. A touched `bob-run`
   fence counts once, and nested subtasks are outside the scope. Two or
   more is `ambiguous`: **N action chips in this task · move onto one**.
7. Otherwise `none`.

The result identifies a match by `chip.kind` (`run` or `add`). When every
match is a command chip the notice says **command chips**.

### ⌘↵ and the hint

⌘↵ (Meta+Enter) is the vault's binding for Bob Navigation Hotkeys'
Highlights dispatcher. It works in Live Preview and Source mode, in any Vim
mode. The dispatcher asks Bob Chips first, which applies the rule above:

| The rule finds | ⌘↵ does |
| --- | --- |
| One task chip | [Add or open its tasks](#task-chips) |
| One ready command chip | Runs it exactly as a click would, with a brief accent pulse. A chip that is already running opens its live output. |
| Several action chips and no clear target | Asks you to move onto one |
| A chip that bob refuses | Shows one Notice with bob's reason, and nothing else |
| No chip | Runs the existing chain: Highlights, then Gmail, then the link in a new tab |

A refusal never falls through to a link. In a copy-only note, on mobile, or
without Command Mode, ⌘↵ skips command chips. A targeted task chip
explains why it cannot add. The palette command **Run command chip at cursor**
(`run-at-cursor`) has no default hotkey. It uses the same rule, for hosts
where the window manager takes Super+Enter, and it says so when nothing
qualifies.

The focused editor marks the target with a border and soft halo. A line-end
keycap shows the action, such as **⌘↵ Run**, **⌘↵ Output**, **⌘↵ Add 1 ·
starts an agent**, or **⌘↵ Open**. A target elsewhere in the task adds its
label. The chip cue replaces Gmail and Highlights cues.

The keycap follows the live `bob-navigation-hotkeys:open-reference-pdf-in-highlights`
binding (`M-↵` off Mac). It hides without a binding or chip dispatcher,
during selections, or for ambiguous, refused, loading or copy-only targets.
Command tooltips include the bound key.

## Command chips

A `run:` span becomes a pill with a solid accent ▶ run well in Live Preview
and a real `<button type="button">` in Reading view, embeds, hover
previews, and query results. Only Bob Command Mode tokenizes the text,
checks it against bob's catalog, and runs it. There is no shell, and
`confirm` commands always ask first.

| Gesture | Effect |
| --- | --- |
| Click, tap, Enter, or Space | Run it, or copy it in a copy-only note |
| Shift+Click or Shift+Enter | Open it in Command Mode's guarded path |
| ⌘↵ in the editor | Run the chip the cursor targets; see [⌘↵ and the hint](#and-the-hint) |
| Alt+Click | Open the make-or-edit card for this chip (Live Preview); never runs or copies |
| Move the cursor into the span | Reveal the Markdown source (Live Preview) |

A click runs now. A `run` or `preview-first` writer skips its preview, a
`report` opens its output, and a `confirm` command opens its confirm card.
Several `&&` steps run as one Command Mode sequence. Clicking a chip that is
already running opens its live output and never starts a second run. Running
never completes, freshens, or advances the chip's task. Drags of 4 px or
more, secondary buttons, and releases outside do nothing, and a click never
moves the caret. A span that changed since it rendered refreshes and runs
nothing.

The note the chip's text comes from decides whether it may run, never the
note on screen. These chips are copy-only: they wear the copy chip's blue
well, copy glyph, and `cursor: copy`, and copy the payload byte-exact with
the copy-chip feedback.

- Notes under `mail/`, `ref/`, `ref_history/`, `.bob/`, or `_conflicts/`
  (any case), including a note renamed there after it rendered.
- An editor without a note, and query output whose note is unknown.
- Mobile.
- A missing or disabled Command Mode.

### Where a command chip may run

| Chip shown in | Its note is | Click |
| --- | --- | --- |
| Live Preview or Reading view | The open note | Runs, unless that note is copy-only |
| An embed or hover preview | The embedded note, even inside a dashboard | Runs, unless the embedded note is copy-only |
| A Tasks query row's description | The task's note (Tasks 8.6) | Runs, unless the task's note is copy-only |
| A Dataview `TASK` or list item | The item's note (Dataview 0.5.68) | Runs, unless the item's note is copy-only |
| A Tasks group heading, a Dataview table, `LIST`, group header, inline query, or inline field, `dataviewjs` output, or another plugin's block | Unknown: these render with the dashboard's path | Copies: **source note unknown** |
| An embed whose source differs from its link | Unknown | Copies: **source note unknown** |
| Anything Command Mode refuses | — | One Notice with the reason; nothing runs or copies |

A dashboard's own path never lets a result from `ref/` run. Each click
re-reads the note: a span that changed or vanished since it rendered
refreshes and runs nothing.

### What a command chip can never do

The text of a note can only name a bob command that the user could already
run from Command Mode:

- Every `&&` step must start with the literal word `bob`, and Command Mode
  checks every step before the first one starts.
- Only commands in bob's catalog run. Unknown and excluded commands, and
  commands for another host, refuse.
- There is no shell: unquoted pipes, redirects, `;`, backticks, `$(…)`,
  and variables refuse. Quoted text, `~`, and globs stay literal words.
- Note text cannot choose the program, the run options, the policy, or the
  catalog entry. A `confirm` command always asks first, even from a chip.
- Notes in the protected folders above, unknown query sources, mobile, and
  a missing Command Mode only copy. Commands run only on desktop.
- Rendering, hovering, scrolling, export, and catalog refreshes never run or
  copy. Only a deliberate click, tap, or key does.

A command that Command Mode refuses shows ⊘. Refusals cover non-bob steps,
shell syntax, unknown or excluded commands, missing arguments, and other
hosts. A click on ⊘ shows one Notice with the reason.

An unlabeled chip shows its resolved steps in monospace, with each later
step's leading `bob` drawn as a faint `›`. A labeled chip shows its label in
the text font, plus a faint `· N` for N steps. While the catalog loads, and
in copy-only notes, an unlabeled chip shows its payload verbatim.

| State | Well and ink |
| --- | --- |
| Ready | Accent well, white solid ▶, tinted body |
| Loading | Ready look; glyph at 60% opacity |
| Queued | Hourglass in the well; dashed ink border |
| Running | Spinner in the well; sequences add a 2 px segmented bar on the face (done green, current ink, upcoming faint) |
| Completed | Green well and white check for about 1.6 s plus one pulse, then Ready |
| Needs attention | Orange well, black ▶ (`--text-on-accent-inverted`), kept until the next run or reload |
| Failed | Red well, white ▶, kept until the next run or reload |
| Unavailable | Pale well, muted ⊘, dashed border |
| Copy only | Blue copy well, copy glyph, `cursor: copy` |

Every command chip is a two-part capsule like a copy chip: a solid **well**
holding the glyph, beside a lightly tinted **body**. Padding is
`0.1em 0.5em 0.12em`. A CSS snippet may set `--bob-run-chip-hue` (for
example on `body`); `styles.css` never sets it. Live Preview spans and the
buttons in Reading view, embeds, hover previews, and Tasks and Dataview
results compute one look. The host does not wrap between the well and the
face; long faces still wrap. No state changes the line's width or height.
Run state outlives editor rebuilds and Reading re-renders, so a note
rewritten mid-run keeps its live chip, and every copy of one command on
screen shows the same run.

The hover tooltip is DOM text with these lines:

1. The state.
2. The full command lines.
3. One policy line: "Runs now · skips its preview", "Asks first: …", or
   "Opens its output".
4. "Click to run · ⇧Click opens Command Mode", which becomes "Click or ⌘↵
   to run · …" once the ⌘↵ binding is live, plus "· ⌥Click edits" in Live
   Preview.

A failed chip's tooltip carries the first error line. A shared polite live
region announces "Running …", "… finished", "… needs attention", and
"… failed". The accessible name is "Run" (or "Copy") plus the face, via
`aria-labelledby`. Reduced motion drops the spin and pulse. Print and PDF
show every state as plain inline code; a label prints as its text. Rendering, hovering, scrolling, and catalog
refreshes never run or copy anything.

### The bob-run card

A `bob-run` fence holds a sequence, one `bob` command per line:

````markdown
```bob-run Morning sync
bob gcal sync -n 2
bob gkeep pull
bob gmail sync
```
````

It renders as a titled card in Live Preview, Reading view, embeds, and
hover previews:

```text
╭──────────────────────────────────────────────────────────────╮
│ ▶  Morning sync                    3 steps · syncs   [ Run ] │
├──────────────────────────────────────────────────────────────┤
│  1  bob gcal sync -n 2                                       │
│  2  bob gkeep pull                                           │
│  3  bob gmail sync                                           │
╰──────────────────────────────────────────────────────────────╯
```

- The header is a tinted bar with a solid run well, the label (or **Run · N
  steps** without one), a meta line, and a Run button (`min-width: 5.5em`;
  copy-only cards use `7.5em` so Copy / Copied ✓ / Copy failed stay one
  width). On a narrow card the header wraps instead of squeezing the
  title. The meta reads "N steps · EFFECT", where the effect is the
  strongest step's (reads, then writes, then syncs), plus "· asks first"
  when a step is a `confirm` command.
- Steps are numbered and monospace. A line may hold several `&&` steps;
  blank lines are skipped.
- Only the Run button runs. Clicking the body selects text. Shift+Click on
  Run opens Command Mode's guarded path, as on an inline chip, and
  Alt+Click on Run in Live Preview opens the make-or-edit card for the
  fence.
- The card runs exactly as an inline chip with the same text: one Command
  Mode sequence that halts at the first failure, with the same source
  rules, confirm floor, and run state. An inline chip and a card with the
  same steps show the same run.

While it runs, each step carries a mark and the header follows along:

| Mark | Meaning |
| --- | --- |
| ✓ and a duration | Done |
| Spinner, accent text | Running now (an hourglass while queued) |
| ○ | Not run yet |
| ◐ | Needs attention; the sequence continues |
| ✗ with bob's first error line and an **Output** link | Failed |
| ■ or ? | Stopped, or an unknown outcome |
| – | Skipped after a halt |

The meta reads "2 of 3" while step 2 runs, and the Run button reads
**Output**, which opens the live output. Afterward the meta reads "done",
"stopped at 2 · failed", or "finished · needs attention". Completed cards
return to rest after about 1.6 s; failed and needs-attention marks stay
until the next run or reload. An **Output** link opens that step's output
and never runs anything. The button keeps one width, so no state reflows
the header.

- **Unavailable.** When Command Mode refuses the text, the header shows ⊘
  and "Can't run: REASON (step K)", and step K is marked ✗ with the reason.
  Run shows the same reason in a Notice.
- **Copy only.** In a copy-only note, the header wears the blue copy well
  and copy glyph, and the button reads **Copy**. It copies the fence body
  byte-exact.
- **Print.** Print and PDF export show the title over a plain code listing
  of the steps.

## Task chips

On a chore such as `` Review last week `add: week-review` ``, press **⌘↵**
or click the pink chip to add the missing tasks. Press **Ctrl+Enter**
separately when the chore itself is done. A Blocked chore still lets you
add tasks. A stronger border separates the chip from the red row.

A chip names one [task template](https://bobs-org.github.io/task-templates/)
in Bob's local config. The draft and any agent instructions stay there.
`` `add: week-review` `` shows the template name. `` `add[Review]: week-review` ``
shows **Review** instead. Use the same label escapes and table rules as for
copy chips. After the colon, use at most one space and one ID made of
lowercase letters, digits, and hyphens. There is no fence form. With the
plugin off, the chip reads as inline code.

| What you see | What clicking or pressing ⌘↵ does |
| --- | --- |
| ＋ Week review · 2 | Adds both tasks |
| ＋ Week review · 1 of 2 | Adds only the missing task |
| Spinning icon | Waits for the current add without starting another |
| ✓ Week review | Opens the last task. The check means the tasks exist, even if an agent failed. |
| Dashed ⊘ | Explains the problem, such as a missing template |
| Muted ＋ on a done or canceled chore | Leaves the chore alone and suggests `Ctrl+T` |
| Clock | Checks today's templates before acting |

Hover to see each task, its destination, whether it exists, and what it
waits for. **Shift+Click** previews the template in the `Ctrl+T` card.
**Alt+Click** (⌥Click) in Live Preview [edits the chip](#make-a-task-chip).

A task's own route wins. For tasks without one the chip passes its source
note to `bob templates add` as `--into`. Bob checks the destination and its
archive again before writing. A task without a block ID is new every time.

Chips appear in Live Preview, Reading view, embeds, hover previews, and
Tasks and Dataview results. Adding requires desktop Bob Command Mode, a
known source note and an unchanged chip. Chips cannot add from `mail/`,
`ref/`, `ref_history/`, `.bob/` or `_conflicts/`. The chip uses the same
cached list and note index as the card below. Drawing or scrolling chips
runs no command.

## Add tasks from a template

`Ctrl+T` opens a small card with the
[task templates](https://bobs-org.github.io/task-templates/) in Bob's config. It works
on desktop, from any note and from none. The key is `Ctrl` on every system, a Mac too.
Off a Mac it takes the place of Obsidian's **New tab**, unless you set a hotkey for
either one yourself. The same card is the command **Add tasks from a template**.

```text
╭─ ＋ Add tasks ──────────────────────────────────────────╮
│   d  Day summary       ✓ already added                  │
│ ❯ w  Week review       ＋ 1 of 2                        │
│   r  Quarter review    ＋ 3                             │
│                                                         │
│   ✓ Summarize 2026-12-27              gtd_daily         │
│   ＋ Draft the 2026-W52 review   🤖   gtd_daily         │
│      starts after Summarize 2026-12-27                  │
╰─ ⏎ add 1 · starts an agent · e edit config · Esc ───────╯
```

A row says what its template would add now: every task, some of them, or none. A row
with ⊘ can't be added, and the card says why. The lower half shows the selected
template's tasks, the note each one goes to, and what it waits for. 🤖 marks a new task
that starts an agent.

| Key | Effect |
| --- | --- |
| A template's letter, `↑` `↓`, `Ctrl+P` `Ctrl+N`, or a click | Select a template. This never adds. |
| `Enter` | Add the tasks that are missing. When none is missing it reads **open**, and goes to the last task. |
| `e` | Open Bob's config in your editor |
| `Esc`, `q` or `Ctrl+[` | Close the card |

`Enter` runs `bob templates add` through Command Mode, which saves open editors first and
shows the result. When bob refuses, the card stays open and says why. A second `Enter`
right after the first one adds nothing and never reaches the note.

A task without a note of its own goes to the open note when that is an area or project
note, and otherwise to `mac_inbox`. The card always names the note.

### When the card is current

Whether a task exists comes from Obsidian's index, so a row changes as soon as you edit
the note. The list itself comes from `bob templates list`, which runs when Obsidian has
started, when the config changes, after a bob command that writes tasks, and when a new
day starts. Typing, scrolling and moving around in the card start no process.

When the list can't be read, the card keeps the last good one, and says when it is from
and what is wrong. Before it adds, it makes sure that the list is from today.

The add color is Obsidian's pink. A CSS snippet can set `--bob-add-chip-hue` on `body` to
change it.

## Non-goals

Chip text is visible in Git and previews. Copy chips have no variables,
snippet expansion or `obsidian://copy` handler.
