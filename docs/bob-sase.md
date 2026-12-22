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
| Version | 0.2.1 |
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

Bob SASE recognizes open and closed tasks, longer backtick runs, tilde
fences, and a bullet before the opener. A task can own one block. A second
block, ambiguous indentation, or a missing closer prevents projection for
that task. Fences under a note or requirement stay ordinary Markdown.
An opener may name a machine after `sase` (` ```sase @apollo `); any other
trailing text is an invalid SASE block, never an ordinary fence.
Opening a recipe never launches an agent.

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
| `● apollo` | The fence names the `apollo` machine, in its configured hue. |
| `● athena` (dim) | No machine named on an armed task: runs on the default machine. |
| `● name` (dashed) | The fence names an unknown machine. Fix the opener. |
| **Public** | The preview reports public output. |
| **Launch gate** | Command substitution requires explicit confirmation before launch. |
| Orange or red dot | The language server reported a warning or an error. Edit the block to see the underlines. |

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

With the desktop server ready, press `Ctrl+Space` inside the recipe or
type a trigger such as `#`, `%`, `+`, or `{`. Keep typing to narrow the
suggestions. The server chooses the triggers and supplies the matches.

Inside a task recipe, Bob SASE keeps Obsidian's editor suggestions closed
so a vault tag can't take over the completion keys. This also applies on
mobile and when the server is disabled or unavailable. Tag suggestions
still work in prose, on fence markers, and in ordinary code blocks.

| Key | Action |
| --- | --- |
| `Ctrl+N` or `↓` | Select the next suggestion |
| `Ctrl+P` or `↑` | Select the previous suggestion |
| `Tab` or `Enter` | Accept the selected suggestion |
| `Escape` or `Ctrl+[` | Dismiss the list and stay in Vim insert mode |

You can also click a suggestion. Multiline completions keep the fence
indentation. Type over a selected placeholder and press `Tab` to advance
through the remaining fields to the final cursor position.

When a macro completion adds a space for optional arguments, type `(`
immediately after it. The server removes the space it added.

## Apply a quick fix

Place the cursor on a diagnostic and run **Bob SASE: Show quick fixes at
cursor**, or click **Quick fixes…** in its hover card. Use the same list
keys to choose a fix. The server may have no fix for a diagnostic.

Each accepted suggestion, formatting change, or fix is one undoable edit.
Moving the cursor or changing the recipe discards pending suggestions.
Fixes apply only to the current block.

## Desktop connection

In **Settings → Bob SASE**, **Enable language server** defaults to on.
Set **SASE executable** to an absolute path if Obsidian cannot find
`sase`. Bob SASE tries the setting, `~/.local/bin/sase`,
`/opt/homebrew/bin/sase`, `/usr/local/bin/sase`, then the directories
on `PATH`. Mobile and hosts without the executable keep the local fence
lookup available without starting a subprocess.

The first eligible open note starts one local `sase lsp` process. Each
block has its own virtual document containing just the dedented recipe.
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

`app.plugins.plugins["bob-sase"].api` exposes `version: 1`. All methods
are synchronous. Line indexes and CodeMirror UTF-16 offsets start at zero.

| Method | Result |
| --- | --- |
| `fenceAt(view, pos)` | Fence span with `ownerIndex`, `openIndex`, `closeIndex`, `payloadStarts`, `payloadLines`, and dedented `text` for a CM6 payload position. Returns `null` on markers, stripped indentation, or outside a recipe. |
| `isRecipeOpener(view, line)` | Whether Bob SASE handles the opening marker on this line of a CM6 view. Ledger Tools uses this to leave the marker editable. |
| `effectiveProject(path, line)` | Cached display label for a vault-relative path and task or block line, or `null` while unresolved. |
| `isCompletionOpen(view)` | Whether the CM6 view has an open Bob SASE completion popup. |

