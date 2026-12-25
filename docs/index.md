---
title: "Obsidian plugins"
description: "Browse Bob’s Obsidian plugins and their generated command references."
---

Browse Bob's Obsidian plugins and their current versions and command defaults.

## Install

Deploy the plugins into a Bob vault with Bob CLI:

```bash
bob plugins sync
```

See [plugin deployment](https://bobs-org.github.io/develop/plugins/deployment/) for
`--repo` and `--no-pull` when working from this checkout.

<!-- BEGIN GENERATED: inventory -->
| Plugin | Version | Minimum Obsidian version | Desktop only |
| --- | ---: | ---: | --- |
| [Block ID Prompt](block-id-prompt.md) | 1.49.1 | 1.8.7 | No |
| [Bob Chips](bob-chips.md) | 0.16.0 | 1.8.7 | No |
| [Bob Command Mode](bob-command-mode.md) | 0.7.3 | 1.8.7 | Yes |
| [Bob Conflicts](bob-conflicts.md) | 0.1.0 | 1.8.7 | Yes |
| [Bob Emoji](bob-emoji.md) | 0.2.0 | 1.8.7 | No |
| [Bob Ledger Tools](bob-ledger-tools.md) | 1.216.0 | 1.8.7 | No |
| [Bob Mail](bob-mail.md) | 0.3.1 | 1.8.7 | Yes |
| [Bob Navigation Hotkeys](bob-navigation-hotkeys.md) | 2.136.0 | 1.8.7 | No |
| [Bob Project Tasks](bob-project-tasks.md) | 1.2.2 | 1.8.7 | No |
| [Bob Prose](bob-articles.md) | 0.6.6 | 1.8.7 | No |
| [Bob SASE](bob-sase.md) | 0.4.0 | 1.8.7 | No |
| [Bob Snippets](bob-snippets.md) | 0.2.0 | 1.8.7 | Yes |
| [Bob Vim Surround](bob-vim-surround.md) | 1.5.2 | 1.8.7 | No |
| [Bob Vim Yank Flash](bob-vim-yank-flash.md) | 0.1.1 | 1.8.7 | No |
| [Task Status Cycler](task-status-cycler.md) | 1.73.0 | 1.8.7 | No |
<!-- END GENERATED: inventory -->

## Shared reference topics

- [Block ID prompt defaults](block-id-defaults.md) — how suggested IDs are formed and accepted.
- [BLOCKS dependency mirrors](blocks-mirrors.md) — when Navigation Hotkeys writes the reverse dependency line.
- [Decay ladder live verification](decay-ladder.md) — real-Obsidian verification of decay cards and their task writes.
- [Task Card](task-card.md) — property editing, previews, scheduling input, and key behavior.
- [Go to task URI](goto-task-uri.md), [Open notes URI](open-notes-uri.md), and [Open a reference URI](bob-ref-uri.md) — read-only links for opening notes and reference PDFs.
- [Open a reference PDF in Highlights](highlights.md) — reading-task PDF handoff.
- [Templater new-note trigger](templater-trigger.md) — how new notes receive the folder template.
