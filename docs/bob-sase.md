---
title: "Bob SASE"
description: "Connect task-owned SASE blocks to the local language server."
---

Bob SASE connects task-owned SASE blocks to the local language server in Obsidian.

<!-- BEGIN GENERATED: facts -->
## Plugin facts

| Fact | Value |
| --- | --- |
| Name | Bob SASE |
| ID | `bob-sase` |
| Version | 0.6.0 |
| Minimum Obsidian version | 1.8.7 |
| Desktop only | No |
| Description | Connect task-owned SASE blocks to the local SASE language server. |
<!-- END GENERATED: facts -->

<!-- BEGIN GENERATED: commands -->
## Registered commands

| Command | Command ID | Default hotkey |
| --- | --- | --- |
| Show documentation at cursor | `show-hover` | — |
| Show quick fixes at cursor | `quick-fix` | — |
<!-- END GENERATED: commands -->

## Write a task recipe

Indent a `sase` fence one level below a `#task` line. The example uses
one tab for the opener, payload, and closer.

````markdown
- [ ] #task Investigate the cache
	```sase
	#plan
	Compare the cold and warm paths.
	```
````

To start one, type the opener under the task and press `Enter` at its end.
Bob SASE adds the closer and leaves the cursor on an empty, indented line
between them, ready for `%` or `#p`. One undo removes both lines. This
covers bullet openers, tildes, longer runs and a machine name. When
Obsidian has already paired three backticks with their closer, its own
`Enter` gives the same result.

`Enter` adds only a plain new line when the block already has a closer, the
task already owns a recipe, the opener is invalid, or text follows the
cursor. The same goes for lines below an opener you did not just type,
because they may be its unfinished recipe. With Vim on, the shortcut needs
insert mode.

Bob SASE recognizes open and closed tasks, longer backtick runs, tilde
fences, and a bullet before the opener. A task can own one block. A second
block, ambiguous indentation, or a missing closer prevents projection for
that task. Fences under a note or requirement stay ordinary Markdown.
An opener may name a machine after `sase` (` ```sase @apollo `); any other
trailing text is an invalid SASE block, never an ordinary fence.
Opening a recipe never launches an agent.

You can also pick a recipe without typing it. The Task Card's
[Agent stage](task-card.md#agent) (`a`) writes the block and launches it.

## Read a recipe

Reading View and Live Preview show a compact card for each task recipe.
Up to six lines stay visible. For longer recipes, the card shows the first
line and a line count. Click the chevron to expand or collapse the rest.

In Live Preview, click a character to put the cursor there in the original
Markdown. Moving the cursor onto either fence marker or selecting any part
of the block also reveals the source. Move outside the block to restore the
card. Source mode always shows the original Markdown.

| Card mark | Meaning |
| --- | --- |
| `↳ demo` | The task inherits the project from its note. |
| `+demo ↗` | The recipe supplies the project. |
| `@apollo` | The fence names the `apollo` machine, in its configured hue. |
| `@athena` (dim) | No machine named on an armed task: runs on the default machine. |
| `@auto` (muted, dashed) | No machine yet. Bob picks one [when the agent can start](agent-waits.md#auto). |
| `@name` (dashed, warning color) | The fence names an unknown machine. Fix the opener. |
| **Public** | The preview reports public output. |
| **Launch gate** | Command substitution requires explicit confirmation before launch. |
| Orange or red dot | The language server reported a warning or an error. Edit the block to see the underlines. |

Machine names come from `agents.machines` in `~/.config/bob/config.yml`, so they
appear even while the language server is off or unavailable. A fence may also use a
name from a machine's `hosts`, such as the one it had before it was renamed. The card
then shows the current name and leaves the fence as it is. A host may be in only one
row: a repeated one, or a malformed `hosts`, makes the whole list invalid. Without a
valid list, or on mobile, the card names no machine.

With Bob Ledger Tools enabled, an unfinished `TODO:` in the recipe gets the same
[highlight](task-todo-marks.md) as elsewhere in the task, on the card and while
you edit the block.

The card checks the saved preview against the recipe text. While the
preview is unavailable or out of date, a leading `+project` still appears.
The Public and Launch gate labels wait for a matching preview. A missing
label on an offline card tells you nothing about visibility or launch
requirements.

## Highlighting and help

Bob SASE highlights the recipe on the card and between the fence
markers while editing. While the server starts, on mobile, or with the server
disabled or unavailable, local highlighting covers `+project`, `#macro`,
`%directive`, and Jinja expressions such as `{{ bob.bead_id }}`.

With a connection, you also see typed arguments, artifact references,
alternations, and project colors from the server's 18-color palette.
Your current highlights follow edits while the server processes changes.
Jinja delimiters and variables keep their local colors where the server
supplies no tokens.

A red wavy underline signals an error. An orange one marks a warning.
Hover for 400 ms to read the message and any documentation or signature
the server supplies. With the keyboard, place the cursor on a token and
run **Bob SASE: Show documentation at cursor**. You can assign this
command a hotkey in Obsidian. Move the cursor or press Escape or
`Ctrl+[` to dismiss the card.

## Complete a recipe

Type inside a task recipe and suggestions open under the word you are
typing. The server chooses the characters that start one, such as `#`,
`%`, `+`, `:` or `{`, and supplies the matches.

- `%` lists directives at once. A bare `#` stays quiet until you type a
  letter, then `#p` lists the matching macros.
- Keep typing or delete to narrow the list. A space closes it.
- Press `Ctrl+Space` to ask anywhere in a recipe, even after a bare `#`
  or on an empty line.
- Pasting, undoing and moving the cursor never open the list.

Each row shows the name in its recipe color with the letters you typed in
bold, then its signature and its kind. Below the list you see up to six
lines of documentation for the selected row, the main keys, and your
position, such as `3 / 95`. The list shows eight rows at a time and loads
100 around the selection. The arrow keys reach every row and wrap at
either end. Near the bottom of the window the menu opens above the line.

| Key | Action |
| --- | --- |
| `Ctrl+N` or `↓` | Select the next suggestion |
| `Ctrl+P` or `↑` | Select the previous suggestion |
| `Tab` | Accept the selected suggestion |
| `Enter` | Accept it, or start a new line if the text is already complete |
| `Escape` or `Ctrl+[` | Dismiss the list and stay in Vim insert mode |

You can also click a suggestion. With no list on screen, these keys keep
their usual meaning in the editor. After you dismiss a list it stays away
from that word until you leave it or press `Ctrl+Space`.

The list stays in place while new matches load. If you accept during that
moment, Bob SASE waits up to a quarter of a second for the current reply.
When your row is no longer there, the text stays as you typed it.

Multiline completions keep the fence indentation. Type over a selected
placeholder and press `Tab` to advance through the remaining fields to the
final cursor position. When a macro completion adds a space for optional
arguments, type `(` immediately after it. The server removes the space it
added.

Inside a task recipe, Bob SASE keeps Obsidian's editor suggestions closed
so a vault tag can't take over the completion keys. This also applies on
mobile and when the server is disabled or unavailable. Tag suggestions
still work in prose, on fence markers, and in ordinary code blocks.

### Limits of older servers

Some suggestions depend on the installed `sase`. An older server offers
nothing after a finished directive on the same line, as in `%m:opal #p`.
It can also list recent files after ordinary text such as `note:`, and
directives after `50%`. Update SASE, then turn **Enable language server**
off and on to start the new version.

## Apply a quick fix

Place the cursor on a diagnostic and run **Bob SASE: Show quick fixes at
cursor**, or click **Quick fixes…** in its hover card. Use the same list
keys to choose a fix. The server may have no fix for a diagnostic.

Each accepted suggestion, formatting change, or fix is one undoable edit.
Moving the cursor or editing the recipe closes the list of fixes.
Fixes apply only to the current block.

## Desktop connection

In **Settings → Bob SASE**, **Enable language server** defaults to on.
Set **SASE executable** to an absolute path if Obsidian cannot find
`sase`. Bob SASE tries the setting, `~/.local/bin/sase`,
`/opt/homebrew/bin/sase`, `/usr/local/bin/sase`, then the directories
on `PATH`. Mobile and hosts without the executable keep the local fence
lookup available without starting a subprocess.

Bob SASE starts one local `sase lsp` process five seconds after Obsidian
finishes loading, or sooner if you open a note with a task recipe. If you
ask for suggestions before the server is ready, **Starting SASE…** appears
and the list follows for the text you have typed. Each block has its own virtual document containing just the dedented recipe.
Two panes showing the same note share that document. Ordinary edits sync
after 80 ms of idle time. Interactive requests first sync the latest text.
Removing the block or closing the last pane closes its document. The
process stays available until plugin unload or a settings change.

Bob SASE asks `sase bob preview` for the owning task's project using the
vault-relative note path and task line. Preview reads the saved note, so
an unsaved edit can briefly show the previous route. The plugin refreshes
on save and reopens the document if the project label changes.

After a crash the plugin retries after 0.5, 1, 2, and 4 seconds. A minute
of stable operation resets the count. After four unsuccessful retries a
single notice appears. Check the executable and toggle the language server
off and on to retry.

## Plugin API

`app.plugins.plugins["bob-sase"].api` exposes `version: 1`. Every method
except `recipes.check` is synchronous. Line indexes and CodeMirror UTF-16
offsets start at zero.

| Method | Result |
| --- | --- |
| `fenceAt(view, pos)` | Fence span with `ownerIndex`, `openIndex`, `closeIndex`, `payloadStarts`, `payloadLines`, and dedented `text` for a CM6 payload position. Returns `null` on markers, stripped indentation, or outside a recipe. |
| `isRecipeOpener(view, line)` | Whether Bob SASE handles the opening marker on this line of a CM6 view. Ledger Tools uses this to leave the marker editable. |
| `effectiveProject(path, line)` | Cached display label for a vault-relative path and task or block line, or `null` while unresolved. |
| `isCompletionOpen(view)` | Whether the CM6 view shows Bob SASE suggestions or quick fixes. `false` during a hidden request and the startup message. |
| `recipes` | Paint and check recipe text that is in no note yet. It has its own `version: 1`. |

### Recipes outside a note

`api.recipes` is for a plugin that composes a recipe before writing it.

| Method | Result |
| --- | --- |
| `paint(el, text, issues)` | Replaces the contents of `el` with the recipe, one row per line, in the same colors as the card. Underlines each of `issues`. |
| `check(text, { project, signal })` | Resolves to `{ state, issues }` for the text as the language server sees it. |

`paint` uses the local highlighting, so it also works on mobile and while the
language server is off or unavailable.

`check` asks the server that is already running, through a virtual document of
its own that closes with the answer. It never starts a server and never touches
the documents of your notes. `project` is a display label, like the one from
`effectiveProject`. If the server does not know it, the check asks again without
a project, as a note does.

| `state` | Meaning |
| --- | --- |
| `ok` | The server answered. `issues` lists every error and warning, and is empty for a clean recipe. |
| `unavailable` | Nothing was checked. The server is off, still starting, lost, on mobile, or silent for two seconds, or `signal` aborted. `issues` is empty. |

Each issue has `from` and `to` as offsets in `text`, a `code` such as
`unknown_macro` (or `null`), a `severity` of `error` or `warning`, and the
server's `message`. The server reports an unknown macro as a warning.

