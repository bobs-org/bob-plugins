---
title: "Root Card"
description: "Reference for the vault-root title card: identity, LIFE, TIME, and keys."
---

Bob Ledger Tools paints a **root card** in the title slot of vault-relative
`root.md` in desktop Reading view and Live Preview. Identity is the exact
path after `\` and `./` normalization: `projects/root.md` is an ordinary
note, and a `type:` or `parent:` on `root.md` never makes it an Area. The
vault-side contract is [Vault root](https://bobs-org.github.io/reference/vault-format/#vault-root).
When eligible, the card replaces the in-document native Properties block. The
**ROOT** kicker names the species, and the medallion tile carries Lucide
`tree-deciduous` (or `compass` when that icon is missing). A 2px ring around
the tile shows the LIFE hues, or a neutral outline when LIFE is absent.

The title follows the root rule (eligible opening H1, first alias, stem). A
matching H1 hides at render time. The `summary:` line shows in full when
present; a missing summary shows a quiet `＋ Add summary` ghost that opens
focus-or-add on `summary`. Stray `type:` or `parent:` keys paint a lint chip
that opens the Property Editor on that key.

The **LIFE** row lists the top-level areas that hang from `root.md` (depth-1
in the Areas report, the same notes as the root catalog's depth-0 rows). Each
chip is an internal link with a hue pip. A cold or failed report omits the row entirely: never an empty
LIFE row, never a zero. The **TIME** row is All time › ISO year › `Qn` ›
`Ww` › today's daily note. Missing period notes render dashed and
`aria-disabled`. Today's chip uses the day accent. ISO week-year edges
follow Bob's period notes: 28 Dec 2026 and 1 Jan 2027 both land on
`2026-W53`. Quarter is `min(4, ceil(week / 13))`. Daily notes live at
`YYYY/YYYYMMDD.md`.

The kit foot carries `created` (silent when missing) and the Properties
cabinet, where zorg importer keys fold under Managed. Root has no fold, no
walk rail, and no capture route. `--` still toggles Properties. Painting
never spawns bob and never writes the vault.

## Keys

In Live Preview Vim normal mode, `=` focuses `summary` (Add mode prefilled
when missing), `+` opens the generic Property Editor, `-` arms the cabinet
pick, `-0` toggles the Properties cabinet, and `--` toggles Properties when
it is the only rung. Bare `_` is Vim's first-non-blank motion. See
[Cabinets](cabinets.md). Root is an untyped path-canonical hub: the generic
Property Editor covers it the same way it covers any unknown `note_kind`.
Source mode, embeds, hover, canvas, print, mobile, uncertain evidence,
failed mounts, and unload keep or restore native Properties.

## Cabinets

The stack is Areas (live when Bob's Areas report lists a `root.md` catalog),
Branches, then Properties. Top-level areas are `root.md`'s children. The stored
`[!areas]` callout stays in `root.md`; the working Areas cabinet absorbs its
rendered section and reuses the usual Sync and problem handling. Before the
report names `root.md`, that cabinet is absent.

`root.md` stores no `## Albums` catalog. Albums whose `parent:` is `[[root]]`
appear in Branches, including empty albums with zero records, and Area Cards
paint their `🌳 ROOT` slices at render time.

Branches is derived from every direct child whose `parent:` resolves to
`root.md`, except `all_time.md` (shown in TIME), notes whose local `type:` is
`[[area]]` (shown in LIFE), and the shared `_templates/`, `_conflicts/`, and
`done/` path exclusions. A `type: "[[album]]"` child of `root.md` is a Branch
the same way a type note is. Rows sort by folded label (title, else alias, else
stem).
Each shows the child's `summary:` or a `＋ Add summary` action that opens the
Property Editor on that child's `summary`. The header gives the row count and
the child labels; a `no summary +N` chip counts missing summaries. Branches
stands in for no callout, has no Sync action, and never re-parents or writes
notes. Warm data places each direct child in LIFE, TIME, or Branches once;
cold data may leave a child out but never duplicates it.

Properties is always cabinet `0`. Branches is `-1`; when Areas is present it
is `-2`. The shared `--` ladder steps through the mounted stack. Configure
root defaults with `cabinets: root:` in `config.yml`; Branches starts closed
unless that block opens it. See [Cabinet Defaults](cabinets.md#defaults).

## Data and display rules

`root.md` wins species immediately after `bank.md`, before path exclusions.
An accidental Area or Album type does not steal the card. Nested
`projects/root.md` stays whatever species its type claims. Source/cache
parity and confirmed `props_v1` hide Properties; uncertainty restores
native Properties. The minute ticker refreshes TIME at local midnight.

For album and Record cards, see [Album Cards](albums.md) and
[Record Card](record-card.md). For other title cards, see
[Area and Project Cards](area-and-project-cards.md),
[Notebook Card](notebook-card.md), [Prose Card](prose-card.md), and
[Ref Card](ref-card.md). For editing YAML properties, see the
[Property Editor](property-editor.md).
