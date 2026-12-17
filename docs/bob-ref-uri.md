---
title: "Open a reference URI"
description: "Open a reference PDF or its note with a read-only reference URI."
---

Bob Navigation Hotkeys registers the read-only `obsidian://bob-ref` handler.
It reads reference metadata from Obsidian's metadata cache and never writes the
vault.

## URI

```text
obsidian://bob-ref?src=<hash12>&id=<reference-id>[&page=<n>]
```

| Parameter | Rule |
| --- | --- |
| `src` | Optional content hash: exactly 12 lowercase hexadecimal characters. |
| `id` | Optional reference ID. Obsidian passes it percent-decoded; the handler trims it. |
| `page` | Optional positive integer page number. |
| Other parameters | Ignored. Invalid or missing values are ignored. |

## Resolution and landing

The handler resolves the first matching reference note in this order:

1. `src` matches `--<src>/` inside the note's `source_markdown` pointer. This
   content-addressed pointer survives reference renames and remains tied to the
   source used to render the PDF.
2. `id` matches the note's frontmatter `id`.
3. The legacy reference basename and `ref/<id>.md` path are checked.

Only Markdown notes under `ref/` are candidates. Notes under `ref_history/`
are skipped because archived notes keep their old source pointers.

When the reference has `source_pdf`, the handler opens it in Highlights and
passes a valid `page` through for page landing. When there is no PDF, it opens
the reference note in Obsidian.

If no reference matches, the handler shows `Bob: reference not found (<id or
src>)`. No filesystem scan or vault write is performed.

## Related

- [Open notes URI](open-notes-uri.md) — open a batch of notes and optionally land the caret.
- [Open reference PDF in Highlights](highlights.md) — PDF landing behavior.
