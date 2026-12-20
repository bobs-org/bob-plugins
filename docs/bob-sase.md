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
| Version | 0.1.0 |
| Minimum Obsidian version | 1.8.7 |
| Desktop only | No |
| Description | Connect task-owned SASE blocks to the local SASE language server. |
<!-- END GENERATED: facts -->

<!-- BEGIN GENERATED: commands -->
## Registered commands

| Command | Command ID | Default hotkey |
| --- | --- | --- |
| Show documentation at cursor | `show-hover` | — |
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
Opening a recipe never launches an agent.

## Highlighting and help

In Source mode and Live Preview, Bob SASE highlights the recipe between
the fence markers. While the server starts, on mobile, or with the server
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

## Desktop connection

In **Settings → Bob SASE**, **Enable language server** defaults to on.
Set **SASE executable** to an absolute path if Obsidian cannot find
`sase`. Bob SASE tries the setting, `~/.local/bin/sase`,
`/opt/homebrew/bin/sase`, `/usr/local/bin/sase`, then the directories
on `PATH`. Mobile and hosts without the executable keep the local fence
lookup available without starting a subprocess.

The first eligible open note starts one local `sase lsp` process. Each
block has its own virtual document containing just the dedented recipe.
Two panes showing the same note share that document. Changes are sent
after 80 ms of idle time. Removing the block or closing the last pane
closes its document. The process stays available until plugin unload or
a settings change.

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
| `effectiveProject(path, line)` | Cached display label for a vault-relative path and task or block line, or `null` while unresolved. |
| `isCompletionOpen(view)` | Whether the CM6 view has an open Bob SASE completion popup. |

