---
title: "Bob Snippets"
description: "Reference for Bob Snippets in Bob's Obsidian setup."
---

Bob Snippets expands Snipstop text snippets with nested tabstops in desktop
Obsidian Markdown editors (Source mode and Live Preview). Each scope gets
a cached UTF-16 JSON snapshot of `snippets.yml`
from `snipstop check --scope <scope> --strict` and `snipstop export --scope
<scope> --format json --offsets utf16`. Both scopes refresh together and
retain their own last good export on validation failure. Direct `Tab` never
spawns a subprocess or scans the vault.

<!-- BEGIN GENERATED: facts -->
## Plugin facts

| Fact | Value |
| --- | --- |
| Name | Bob Snippets |
| ID | `bob-snippets` |
| Version | 0.2.0 |
| Minimum Obsidian version | 1.8.7 |
| Desktop only | Yes |
| Description | Expand Snipstop text snippets with nested tabstops and a searchable picker in Obsidian. |
<!-- END GENERATED: facts -->

<!-- BEGIN GENERATED: commands -->
## Registered commands

| Command | Command ID | Default hotkey |
| --- | --- | --- |
| Expand snippet at cursor | `expand-at-cursor` | — |
| Insert snippet… | `insert-snippet` | — |
| Open snippets.yml | `open-config` | — |
| Reload snippet catalog | `reload-catalog` | — |
<!-- END GENERATED: commands -->

## Tab and Shift-Tab

Direct `Tab` follows a fixed precedence ladder: open suggest popups, IME, or
non-Insert Vim mode yield to native `Tab` first; `bob-ledger-tools` owns
lone `-` at `Prec.highest`; then Bob Snippets expands a prose-safe trigger
at `Prec.high`; then an active tabstop session advances; otherwise native
`Tab` runs.

Inside a session, `Tab` jumps to the next stop and `Shift-Tab` retreats to
the previous one. `Shift-Tab` at the first stop keeps the selection there
without outdenting. A trailing `$0` exits the session and clears the status
capsule. Undo restores the trigger text and its parent session in one step;
redo never resurrects stale stops. Expansion depth stops at 8 nested
sessions; the 9th expansion is refused while every outer session stays
intact.

Ranged `${1:default}` placeholders accept a selection: typing replaces the
default. When `cb` or `cbb` creates a fence, its stops advance inside the
fence. The final `Tab` exits past the closing fence.

## Task recipes

Inside a task's direct-child `sase` block, both `Tab` and the Picker use
the `sase` scope, including global snippets. Everywhere else they use
`obsidian`. The opening and closing lines, nested blocks, duplicate blocks,
and unclosed fences stay outside the recipe. When [Bob SASE](bob-sase.md)
has completion open, `Tab` accepts its suggestion first.

For example, place the caret after `bd` in this task and press `Tab`.

````markdown
- [ ] #task Review the change
    ```sase
    +demo
    bd
    ```
````

With `bd` defined as `the #{project}-$1 bead`, the caret lands just after
`demo-`. A leading `+project` works even without Bob SASE. Otherwise Bob
Snippets uses Bob SASE's cached project for the task. If neither is available,
the Picker hides project snippets and explains why. Trying one with `Tab`
shows a brief status hint. Other unresolved variables and calls stay hidden.
Use a line of its own for multiline triggers such as `forw`.

## Prose Guard

Only task recipe payloads bypass the code-node check. Direct `Tab` is
blocked in YAML frontmatter, other fenced code, inline code, math, HTML
comments, links, tags, and URLs (AST nodes when CodeMirror exposes them, with a line-lexical fallback
otherwise), inside `[[…]]`, block refs, Dataview fields, Bob sigil tokens
starting a whitespace-delimited token, and — when enabled — Markdown tables.

Word triggers need a word boundary on both sides; suffix triggers such as
`--` need an attached left neighbor that is not `-` or `<!`. Bare `--`,
`--3`, `---`, and `<!--` never expand on direct `Tab`, while `word--`
expands to `word—` and coexists with `bob-ledger-tools` lone `-` → `—`.
Multiline snippets (`cb`, `cbb`) expand on direct `Tab` only from an
otherwise empty line; use the Picker everywhere else. `Direct Tab mode` and
the local denylist/allowlist (see Settings) further restrict direct `Tab`
without removing anything from the Picker.

## Vim two-stage Esc

With Vim enabled and Insert mode active, `Esc` (or `Ctrl-[`) drops to Normal
mode and pauses the session instead of clearing it: the status capsule dims
until the next keystroke. A one-character line-local left grace keeps the
session alive across the Insert→Normal cursor stepback. `Esc` in Normal mode
(or with Vim disabled) clears the session.

## Snippet Picker and Ctrl+G leader

`Bob Snippets: Insert snippet…` opens a fixed 5-row searchable Picker over
the warm catalog. An empty query lists every entry alphabetically; typing
ranks exact trigger, then trigger prefix, then case-insensitive body and
description matches. An uppercase-initial query (`Fe`) flips rows to their
capitalized alias (`For example`); `Shift+Enter` inserts the capitalized
variant from any query. Rows show the trigger, a one-line `↵`-marked
summary with a quiet `picker only` pill when `direct_tab` is false, and a
`⇥ N` stop count. A plain-text preview well renders the full body with
amber `$1` / `${1:default}` badges and faint `$0`; it never renders embeds
or Markdown.

`Enter`, `Tab`, or a row click inserts at the saved caret with a preimage
check: when the note changed underneath, the Picker refuses with an inline
banner and writes nothing. `ArrowUp`/`ArrowDown` and `Ctrl+N`/`Ctrl+P`
move, `Ctrl+E` opens `snippets.yml`, and `Esc`, `Ctrl+[`, and `q` close
through `Esc`'s own dispatch (`q` types inside the search field and closes
from anywhere else; `q` is never bound to another action).

When `Enable Ctrl+G S leader` is on, `Ctrl+G` then `S` opens the Picker and
`Ctrl+G` then `R` reloads the catalog from Markdown Insert or Normal mode
(never Visual mode, modals, prompts, or popups). The leader shows a delayed
whisper hint and cancels cleanly on `Esc`, `Ctrl+[`, `q`, or any unbound
key.

## Settings

Find settings under Settings → Bob Snippets. The read-only status banner
shows entry count, scope, revision, quarantine skips, or `Stale · reload
failed` / `Fallback (-- only)` with `Reload` and `Open snippets.yml`
buttons; it never prints snippet bodies.

- `Snipstop executable path`: absolute override; empty resolves
  `~/.cargo/bin/snipstop`, `~/.local/bin/snipstop`, `~/bin/snipstop`,
  Homebrew paths, then `PATH`.
- `snippets.yml config path`: override; empty uses `$SNIPSTOP_CONFIG` or
  `${XDG_CONFIG_HOME:-~/.config}/snipstop/snippets.yml`.
- `Direct Tab mode`: `Follow snipstop config` (default), `Suffix and
  allowlist only`, `Picker only`, or `Off`.
- `Local direct-Tab denylist`: comma-separated triggers that stay
  Picker-only on direct `Tab`.
- `Local direct-Tab allowlist`: word triggers allowed on direct `Tab` in
  suffix-and-allowlist mode.
- `Enable Ctrl+G S leader` (default on), `Skip direct Tab in Markdown
  tables` (default on), `Show tabstop hints` (default on), `Show expansion
  shimmer` (default on, 180 ms unless `prefers-reduced-motion` asks
  otherwise).

Changing a path override or any setting persists via `saveData` and
refreshes the catalog and decorations immediately.

## Troubleshooting

- `Stale · reload failed`: the last-good snapshot stays live. Run
  `snipstop check --scope obsidian --strict` or, for a recipe,
  `snipstop check --scope sase --strict` in a terminal, fix the
  reported `snippets.yml` error, then `Bob Snippets: Reload snippet
  catalog`.
- `Fallback (-- only)`: no `snipstop` binary or config was found, so only
  the built-in `word--` → `word—` suffix entry is live. Install `snipstop`
  or point the executable and config paths at the right files, then
  reload.
- `Tab` does nothing on a trigger: check the Prose Guard position
  (fences, links, tables, sigils), `Direct Tab mode`, and the denylist;
  the trigger stays available in the Picker.
- Status notices never include snippet bodies, only counts, revisions,
  triggers, and error categories.
