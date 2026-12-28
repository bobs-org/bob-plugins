---
title: "Reference reparent v1"
description: "bob-ledger-tools.api.refReparent and openRefReparent: the reference home picker over bob ref reparent."
---

`refReparent` is a callable namespace (version 1, additive; the root api stays
v3). `refReparent(notePath, route, { dryRun })` runs
`bob ref reparent <notePath> <route> -f json` with the resolved bob binary and
the vault's `BOB_DIR`, adding `-d` for a preview; `preview(notePath, route)`
and `apply(notePath, route)` are shorthands. Applies use bob's normal online
sync, never `-o`. Calls resolve and never reject. On mobile they resolve
`status: "unavailable"`, `code: "desktop_only"`, and spawn nothing. A path
already known to lack the capability resolves `code: "unsupported"` without
spawning, and an older bob's usage error reads the same way. A second apply
for the same note while one runs resolves `busy`.

Each result keeps bob's full schema-1 report in `report` (and its matching
`references[]` entry in `reference`), even when bob exits nonzero with
`ok: false`. `status` is `previewed`, `unchanged`, or `applied` (with
`ok: true`); `refused` when bob wrote nothing; `partial`, `uncommitted`, or
`sync_failed` when files were applied but bob could not finish; `unknown`
after an apply whose outcome cannot be read, such as a timeout or unreadable
output; or `unavailable`, `invalid`, `busy`, or `failed`. `applied` and
`committed` mirror bob's booleans. `refresh` is true whenever anything may
have changed, and `nothingWritten` is true only when nothing was. Callers
refresh visible data on `refresh` and never retry or restore over it.
`moveBack` (`{ label: "move back", route }`) names the old parent after an
applied move; it is a new reparent, not an exact undo. `describe(result)`
returns report-driven `{ tone, headline, lines, toast, refresh, moveBack }`
wording; success reads "X now lives under Y."

## Availability and candidates

`available()` is synchronous and never spawns. It returns
`{ available, status, message }`, available only when the current bob path
confirmed `props_ref_reparent_v1`. The capability settles on the same
per-bob-path cache and lifecycle `bob __catalog --protocol 1` probe as the
property contracts. A reference note's `props show` report adds positive
evidence. Transient failures stay unconfirmed without revoking a confirmed
path, and a binary without the feature is re-probed only a bounded number of
times. `probe()` is for explicit gestures: it resets that bound and resolves
the availability after one catalog probe.

`candidates({ force })` loads residence candidates on explicit open from one
cached `bob capture-targets -f json` per bob path. The cache is reused while
fresh, and a failed reload keeps the last good rows. `candidatesSnapshot()`
returns `{ status, targets, all, error, stale, loading }` without spawning,
and `invalidateCandidates()` marks the cache stale. Candidates are the inbox,
vault-root areas, and non-terminal vault-root projects. Notebooks, records,
the vault root (`root.md` / `vault.root_file`), and nested routes are excluded. Bob's dry run stays the authority
for every other refusal. `rows(snapshot, { currentParent, query, limit })`
ranks cached rows without spawning. It pins the current parent first as a
disabled `current` row, even when it is no longer eligible, then lists that
parent's direct project children (by each target's `parent`), then the
remaining matches in bob's order.

## Home picker

`openRefReparent(notePath, options)` (version 1, additive; the root api stays
v3) opens the one shared reference home picker every entry point routes
through: `Ctrl+Shift+-` on a library ref note, `Ctrl+Shift+M` on its managed
reading-task embed, and the Ref Card's Lives under row. It is synchronous and
never throws, returning the picker modal or a falsy value when the gesture
cannot start. The picker reuses the Lives under row presentation and debounces
dry runs per selection with generation tokens scoped to the note, route,
picker instance, and bob path. Enter commits only the current validated
selection — one mutation per gesture — and closing cancels pending work. Open
views on affected paths are saved before a CLI preview or apply, and the
source note is revalidated afterwards; nothing restores an editor snapshot
after a CLI write. After any reported apply the visible reference, task, and
property data refreshes. `q` and `Ctrl+[` delegate to `Esc` (`q` stays
typeable in the search field), and cancellation restores the invoking focus.

The Property Editor YAML excursion captures that task-owned `parent:` span
and, on Done, offers an explicit `refReparent` apply when it changed. Enter
never auto-commits. Esc, `q`, and Ctrl+`[` restore only those bytes behind a
preimage guard. A CLI refusal keeps the offer; `refresh` results are never
YAML-rolled; missing capability is put-back-only.
