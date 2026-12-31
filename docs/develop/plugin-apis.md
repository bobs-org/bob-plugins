---
title: "Cross-plugin APIs"
description: "Reference for the versioned runtime interfaces shared by Bob plugins."
---

Plugins communicate through a loaded plugin's `api` at
`app.plugins.plugins["<plugin-id>"]` and never import another plugin's
`main.js`. Feature-detect the provider and method; an unloaded plugin is
not a dependency. APIs are additive: check a namespace `version` when
present, and handle failed calls.

## Block ID Prompt

`block-id-prompt.api.pomodoroLinkPicker` is namespace version 1.
`pick(request)` resolves to a selected open Pomodoro
(`{ kind: "existing", entryLine, entryText, title }`), a new
destination (`{ kind: "new", name }`), or `null` when
cancelled, unavailable, or unable to resolve today's Pomodoros. The promise
does not reject. A new choice made from Recent may include the additive
`preserveSpelling: true` field so the caller keeps the catalog's display name.
Navigation Hotkeys uses this picker for successor offers. An optional
`task: { path, line, text, displayText, status }` request member enables
task-aware preselection: `line` is one-based and `text` is the full live
Markdown note. Calls without it keep the generic successor picker. `pick()`
itself does not write a task type. Task-aware picks carry an additive
`themeIntent: { deliberate, retype, shown, tabPick? }` on the committed choice:
`deliberate` is true when the committed row differs from the suggested default
or a query is typed, `retype` is true only for Alt+Enter, `shown` is the
suggestion actually presented (or null), and `tabPick` is the cycled composite
type key after Tab. Ctrl+Shift+Enter consumes that intent in the existing
task-line and ledger edit after revalidating `shown` against a fresh
`suggestFor`. Enter applies `planLanding`'s default merge; Alt+Enter requests
its explicit retype path. A stale shown suggestion skips the type and name
change. Picks without task context keep the legacy shape, and a malformed
optional intent is dropped. The namespace version stays 1.

`block-id-prompt.api.blockIdNaming` is namespace version 1.
`nameLine({ editor, file, line, expectedText })` opens the same Block ID
prompt `Ctrl+6` opens for the given line (zero-based) and returns a promise
that never rejects: `{ state: "named", id }` after the write landed,
`{ state: "cancelled" }` when the prompt closes without a write, or
`{ state: "refused", reason }` without opening a prompt when one is already
open, the file or editor is missing, the line is out of range, the line's
current text no longer matches `expectedText`, the line sits in a fence or
frontmatter, the line is not a list item, or it already ends in `^id`. The
ID lands on the given line even when it has nested children. Feature-detect
with `Number(api?.blockIdNaming?.version) >= 1`.

| Namespace | Version | Contract |
| --- | ---: | --- |
| `taskLinks` | 2 | `fieldAt()` returns UTF-16 prose-field ranges; `open()` returns an indexed session with `rank(query, { scope })` ([Open or Closed](https://bobs-org.github.io/reference/plugins/block-id-prompt/#task-links-in-prompts); no options keeps v1's mixed list; rows an agent ID won add `agentId` and `agentIdMatch`), `linkFor`, `suggestions`, `validate`, `name`, `onChange`, and `close`. Subject tasks are guarded. `name()` rechecks identity and IDs, writes open editors after a preimage check or closed notes through `vault.process`, and returns `{ ok, link, notePath, id }` on success. |
| `blockIdNaming` | 1 | `nameLine({ editor, file, line, expectedText })` names a line's block ID through the Block ID prompt; it never rejects and resolves `{ state: "named", id }`, `{ state: "cancelled" }`, or `{ state: "refused", reason }`. |

## Bob Prose

Bob Prose keeps the plugin id `bob-articles` and exposes
`app.plugins.getPlugin("bob-articles")?.api?.prose`, namespace version 1.
Check `version === 1` before using it. `snapshot(path)` is a read-only lookup:
it never starts Bob and returns `null` until Bob Prose has remembered a
plan for that vault-relative path. A frozen snapshot contains `path`,
monotonic `generation`, `status` (`ready`, `refused`, or `failed`), Bob's `outline` and
`findings`, `refusal` (`{ code, message }` or `null`), and `numbering`.
Refused plans keep Bob's message and findings; their outline may be `null`.
Exhausted outline-read retries produce an additive `failed` status with Bob's
failure code and message, a null outline, and no findings. The outline and
findings are frozen copies of Bob's JSON values.

`subscribe(fn)` calls `fn(path)` after each remembered plan or forgotten
path and returns an unsubscribe function. A consumer reads the snapshot again
inside its callback; responses older than a newer request are discarded before
they can replace the cached generation. The Prose Card uses one subscription
and only filters and rounds these values. Bob Prose triggers workspace event
`bob-articles:prose-api-changed` after installing or removing the API; its
namespace remains version 1. The additive `snapshot*` methods that keep and
print versions are in
[Prose snapshot service](https://bobs-org.github.io/reference/plugins/bob-articles/#prose-snapshot-service);
they run through Bob Ledger Tools' [`snapshots`](#snapshots-v1) service.

## Bob Ledger Tools

The root `bob-ledger-tools.api` is version 3. It shares live
planning data and presentation helpers: `caps`,
`planBudget`, `todayKeys`, `isToday`,
`todayRank`, `isInReview`, `nextBudget`, `pendingBudget`, `reviewBudget`,
`dashboardLaneBudget`, `renderDashboardLaneBadge`,
`readyBudget`, `renderReadyBadge`, and
`renderReviewChip`. With `content` supplied,
`planBudget({ path?, content? })` measures post-write content
synchronously; without it, the API reads the target note asynchronously.
`isToday` uses the task path and Tasks block link; it returns false when
either identity field is missing or the Today ledger cache is not ready.
`todayRank(task)` returns that task's zero-based index in the cached Today
ledger, or `Number.MAX_SAFE_INTEGER` when the task has no rank.

`isInReview(task)` says whether a `[/]` line is in the
[REVIEW lane](https://bobs-org.github.io/reference/plugins/agent-walk/#the-review-lane): its own line links an agent
that waits on Bryan. It reads only `originalMarkdown` and `path`, so a caller can
ask about a line it is about to write. It returns false for any other status and
whenever it cannot tell, and never throws. It does not check whether the lane
shows the task (hidden, blocked, or scheduled later); Tasks queries and the
budgets do that themselves.

`isSnoozedToday(task)` and `isPlannedToday(task)` are additive readers:
Today remains ledger-derived, while planned-today also includes live Asleep,
Due, and Blocked snoozed tasks. `snoozed.rows()` returns snapshots from the
current daily-note cache, `plannedKeys()` returns canonical identity keys,
`nextWakeAt()` returns the earliest live Asleep/Due RFC 3339 instant or
`null`, and `ready(now?)` reports cache readiness. These methods never write
notes. On desktop, Ledger Tools asks `bob snooze wake -q -f json` once per
eligible minute when the open vault's path is known; without that path it
does not spawn. Bob alone performs the wake mutation.
A successful wake into an unnamed Pomodoro still shows the single-task Ready
now Notice, with the destination-name segment omitted.

| Namespace | Version | Purpose |
| --- | ---: | --- |
| `taskSettle` | 1 | Pure settle, guarded editor apply, idle pending scheduler, and optional `onSettled` observer. |
| `stats` | 2 | Append validated review events; `host`, `fetch`, and `bobPath` support Stats and consumers. |
| `logs` | 1 | Read the cached `bob logs list --format json` phrase catalog; `snapshot()` includes the session overlay, `noteUsed(kind, text)` records a successful local write, and `onChange` subscribes to refreshes. |
| `themes` | 1 | Share the Pomodoro theme catalog; `hueFor`, `componentsOf`, `historyRows`, and `similarTo` are synchronous, `fetch` and `snapshot` serve the cached `bob themes list` report, `hide`/`unhide`/`color`/`rename` spawn bob with `--via`, and `onChange` subscribes to updates. |
| `workBadges` | 2 | Return count-to-limit badge tones through `tone` and `todayTone`. |
| `snoozed` | 1 | Read cached Snoozed rows, planned identities, and next wake time; the desktop waker invokes Bob's CLI writer internally. |
| `freshness` | 17 | Read or update freshness, refresh intervals, keep counts, review queue, and unblocked metadata. |
| `noteReady` | 1 | Read per-note Ready-lane counts and render the crowded-note chip. |
| `dashboardCollections` | 1 | Snapshot or render PROJECTS and REFERENCES badges. |
| `laneWalk` | 2 | Serve the Pending/Next/Ready-off-Today walk list behind `]w` / `[w` and `]W` / `[W`. |
| `todayWalk` | 1 | Serve the read-only, memoized Today Walk queue (entries, occupied Pomodoro groups, `ledgerMap`, and counts) behind `]t` / `[t`, `]T` / `[T`, and the `t` walker footer. |
| `agentWalk` | 1 | Serve the read-only, memoized queue of open tasks whose agent needs Bryan, behind `]a` / `[a`, `]A` / `[A`, the `a` count, and the `a` walker footer. |
| `agentStops` | 1 | Name the agents that stop when the given tasks are canceled, for the previews that ask first. |
| `taskAgents` | 1 | List the agents one task line links, most urgent first, say which allow a new run, and open the Agent Card: [`taskAgents` v1](#taskagents-v1). |
| `agentWaits` | 2 | Tell which tasks hold a task's agent, which agents wait for a task, and what a link, a completion or a cancel would do to them: [`agentWaits` v2](#agentwaits-v2). |
| `agentToday` | 1 | Tell where today's note links an agent task, and let Bob add that link: [`agentToday` v1](#agenttoday-v1). |
| `machineCapacity` | 1 | Read how many default agents each machine can start now, and hear when that changes: [`machineCapacity` v1](#machinecapacity-v1). |
| `priorityMarks` | 1 | Model and render priority marks. |
| `blockMarks` | 1 | Classify a canonical Blocked task line and explain its display mark. |
| `dateMarks` | 1 | Model and render canonical date marks. |
| `taskInstants` | 1 | Resolve, place, and remove the `created_at` / `closed_at` minute companions on a task line. |
| `reqInstants` | 1 | Resolve, place, remove, and gate a requirement's `created_at` birth minute. |
| `progressMarks` | 1 | Refresh the display-only In Progress Task Link mark. |
| `unblockedGlyph` | 1 | Refresh the display-only unblocked hand-off glyph. |
| `gapNotes` | 2 | Open the Gap Note card; fetch a line's `bob gaps offer`. |
| `took` | 1 | Open the Took answer card from a provisional Today/ribbon model and merge Bob's `past_record` offer. Additive `snapshot()` returns today's daily path, day, and ledger text. |
| `answers` | 4 | Tell whether a question's answer is filed or its record declined, confirm the answer on the Answer Card, and file it or close without a record: [Answer Card v4](#answer-card-v4). |
| `relationIndex` | 1 | Read the live, source-authoritative task relation index and label suggestions. |
| `relationLabels` | 1 | Read the relation-label catalog, what each label means, and the closest existing label; delegate hide, unhide, describe, and previewed rename writes to bob. |
| `closeAfter` | 1 | Check the relation index and delegate preview and completion of waiting tasks to bob. |
| `taskDemote` | 1 | Preview and return a task to a row or owner through [`taskDemote` v1](#taskdemote-v1). |
| `taskMerge` | 1 | Merge tasks into a task, or file them as notes, through `bob task merge`, and list the places inside a note: [`taskMerge` v1](#taskmerge-v1). |
| `taskRecur` | 1 | Share the recurrence rule and date engine, occurrence-ID mint, pure close and reopen planners, guarded `commitClose` / `commitReopenReversal` writers, archive-ID reader, and `recur.auto_link` reader. |
| `projectLifecycle` | 1 | Cancel, reopen, and settle projects through bob. A `reopen(path)` that bob refuses until someone confirms its TODOs carries the report as `agentTodo`: ask with [`confirmReport`](#agenttodoguard-v2), then call `reopen(path, { agentTodos: digest })`. |
| `captureDraft` | 1 | Render the selected task as a verified capture draft for the Copy card. |
| `attachments` | 1 | Look up recorded image origins and delegate image imports to bob. |
| `refReparent` | 1 | Reparent references: [Reference reparent v1](ref-reparent.md). |
| `bank` | 2 | Fetch cached `bob bank list` / `report` JSON, subscribe mounts, and run guarded acknowledgment and Category card actions. |
| `bankWalk` | 1 | Serve the read-only bank-row walk snapshot, the shared step/day planners, cursor locate, live-buffer identity resolution, the session anchor, and the Category-card busy flag behind `]b` / `[b` and `]B` / `[B`. |
| `periodNotes` | 2 | Open or create a canonical period note through `bob periods ensure`; v2 refuses pre-adoption past targets unless `allowPreAdoption`. |
| `navGroups` | 1 | Resolve derived group and step stops for `[N` / `]N` and `[n` / `]n`. Dispatch is record, then tree, then calendar. `lane` and `stepNone` are additive and null on existing routes. |
| `snapshots` | 1 | Serve the cached `bob snapshots list` history of every note, keep and print versions through `bob snapshots keep`, and run Bob Prose's `bob prose snapshot` writes: [`snapshots` v1](#snapshots-v1). |
| `landingHold` | 1 | Make refresh work wait while a walk opens the next note. `take()` returns a release function that is safe to call twice. Overlapping holds share one deadline, 2.5 s after the first began; then the waiting work runs even if nobody released. It never throws. |
| `taskTags` | 1 | Serve the cached `bob tags` catalog and the effective-clock resolver: [`taskTags` v1](#tasktags-v1). |
| `taskTodos` | 1 | Find the unfinished TODOs of every task in a note's text, or read the count of one task in any note: [`taskTodos` v1](#tasktodos-v1). |

`api.gapNotes` (namespace version 2) never throws. `open({ offer } |
{ date, pin })` resolves `{ ok }`; `offerForLine(line)` resolves
`{ ok, offer, thresholdMinutes }`, `offer: null` when nothing is offered.
A `reason` names failures and skips: `invalid-request`, `invalid-line`,
`unavailable`, `unsupported`, `open-failed`, `fetch-failed`, `dismissed`.
`supported()` probes `bob gaps` once per session; dismissed keys re-prompt
after a full threshold of growth. Saves validate with `bob gaps note -d`,
write twin-guarded, and call `api.logs.noteUsed("gap", text)`.

### `captureDraft` v1

On desktop, `api.captureDraft.render({ text, line, path })` takes the complete
editor buffer, the **zero-based** task line and the vault-relative note path.
It runs `bob capture-draft -f json -l LINE -n NOTE` in the current vault with
the buffer on stdin, a one-based line and a three-second timeout.

The promise resolves to Bob's successful schema 1 report with `text`, the
one-based `line`, `grammar`, `left_out` counts and `raised`, or to
`{ ok: false, code, message }`. A mismatched line, empty text, invalid counts
or an unsupported schema cannot supply clipboard content. The caller owns
the clipboard write and must discard replies for a closed or superseded card.

### Took card v1

`api.took` exposes `open({ provisional, offer, validateRaw? })` and a
synchronous `snapshot(now?)`. The caller opens it with
`provisional: { task: { title, name, clock, hue } }`; it paints the shared
`dayRibbonBuild` model from Ledger Tools' cached Stats report. A caller may
supply `ribbon` or `todayReport` with `day` to seed that first frame.
`provisional.slotLabel` replaces `ending now` until the offer arrives; the cycler
passes `checking today's times` when a timer is open. `offer`
may be the pending dry-run promise or the resolved `past_record`; its arrival
fills Bob's slots and per-digit verdicts, and puts `zero.label` after `0` in the
footer (`no session` when the offer has none). The returned promise resolves
`{ answer }` or `{ cancel: true }`. Before the offer arrives, digit keys still
return their raw digit to Bob for validation. `validateRaw(answer, { showError })`
may return `{ ok: false, message }` to keep a `=` edit open and show Bob's
teaching error inline. The card computes no windows and writes no files.

`snapshot(now?)` never throws. When the Today cache is ready for `now` (local
today, matching daily path) it returns a frozen `{ path, day, text }` of that
daily note's last rebuilt ledger bytes; otherwise `null` (unready, missing
daily path, or stale after rollover). Eligibility scans this text. It does
not use `todayKeys`, `todayLinkDetails`, or `todayRunningEntryLine`, which
deduplicate repeated links and omit timers with no children.

The cycler calls this API for a single eligible desktop `Ctrl+Enter` close
after Mail confirmation. It resolves the task by vault path and block ID,
including from a selected link, and checks for a unique direct live link under
an untimed placeholder today. A live link under an open timed Pomodoro refuses
`running_session`, even beside a placeholder match. It requires both v1 methods
and a matching dry-run `past_record` with `supported` and `eligible` set.
Once a `bob` executable has returned a supported offer, the card opens while the
next one loads. When today has an open timed Pomodoro, that also takes an earlier
eligible offer with `zero`, because an older `bob` refuses every close during a
timer. Until then the cycler waits for Bob, and closes normally on a refusal.
A digit or `Enter` pressed before the offer arrives means that number in Bob's
default slot, and is accepted only when the choice is clean.
An unavailable API or unsupported executable leaves ordinary closing intact.
A cancelled or busy resolved link returns `{ resolved: true, changed: false }`
to its caller so the parent Pomodoro stays open.

After the close and successor picker, the cycler saves agreed buffers and
submits the answer with Bob's window guard to `bob capture -T`. Answer `0`
omits that guard and passes the offer's `zero.guard` as `--expect-took-zero`, also on
a retry, so a changed destination refuses with `took_zero_changed`. Its receipt is
`consumed`, or `joined` with the running Pomodoro's name and window. Only an `already_done` receipt for that identity can arm
same-day take-back. The cycler checks the daily postimage before restoring
the preimage, ahead of ordinary reference and successor restoration.
A failed recording keeps the close and offers Bob's `manual` draft if present.
After navigation settles, only a returned `gap_note.offer` triggers
`api.gapNotes.open({ offer })`.

### Answer Card v4

`api.answers` confirms a question's answer, then files it or closes it without a record.
The calls are separate so that a close can run its other cards between them. v2 added
`question` and `finish`. v3 adds `applied`, `question().declined`, and the `text`, `line`,
`decline`, and `leaveNote` options of `open`. v4 adds `settle`. An older caller gets what it
got before.
[Question tasks](https://bobs-org.github.io/reference/plugins/question-tasks/#answer-card)
covers what the card shows and its keys.

`question({ path, text, line })` says what a task is, without asking bob. `text` is the
note's text and `line` counts from 1. It returns `null` for a task that is not a question,
or `{ title, filed, declined }`. `filed` is true when the question has one answer whose
record link reaches a note in the question album. `declined` is true when it has one answer
that ends in `· ❓ no record` and is not filed. It is synchronous and never throws. A phone
can't read Bob's config, so there the type named `QUESTION` counts, and so does any record.

`open({ locator, title?, note?, text?, line?, decline?, leaveNote?, error?, openingKeys? })`
shows the card. It never writes.

| Field | Meaning |
| --- | --- |
| `locator` | The question, in any form `bob questions file` accepts |
| `title`, `note` | Shown until bob has answered |
| `text`, `line` | The note's text and the task's line, from 1. The card shows the answer in it at once. Without them it waits for bob |
| `decline` | `true` offers to close without a record, with a button and `Ctrl+D`. Not offered for a question that has a record |
| `leaveNote` | `true` when the caller changes the question's note itself. It needs a bob with `bob questions file --leave-note` |
| `error` | A message to open with, such as the `message` of a failed `file` |
| `openingKeys` | `event.key` names held when the card opens. The card ignores them until they are let go |

The promise never rejects. It resolves one of:

| Result | Meaning |
| --- | --- |
| `{ filing }` | Confirmed. Pass the frozen `filing` to `finish` or `file` unchanged |
| `{ cancel: true, error }` | The task stays open. `error` is `null`, or `{ ok: false, code, message }` when bob never gave a form |

A `filing` has `locator`, `request`, `question`, and:

| Key | When |
| --- | --- |
| [`form`](https://bobs-org.github.io/questions/#form) | The answer is to be filed. It is bob's last dry run, so `form.root` is the root the answer files under |
| `declined: true`, `noteEdit` | The question closes without a record. `noteEdit` is the change bob planned |
| `idEdit` | With `leaveNote`, when the question has no block ID yet. Make this change and save the note before `finish`, which then uses the new ID |
| `opened` | With `decline` or `leaveNote`: both options, for a card that opens again |

`noteEdit` and `idEdit` are bob's [note edits](https://bobs-org.github.io/questions/#note-edit),
`{ path, line, before, after }`. Put `after` in place of `before` only when the note still has
exactly those lines. `noteEdit` is `null` when the note needs no change.

`file(filing, { fresh? })` resolves one of:

| Result | Meaning |
| --- | --- |
| `{ ok: true, action, changed, question, form }` | Bob filed the answer. `action` is `filed`, `updated`, or `unchanged`. With `leaveNote` there is also a `noteEdit`, and the question's note is not written |
| `{ ok: true, action, changed, question, noteEdit }` | For a declined record: `action` is `declined` or `unchanged`. Nothing is written |
| `{ ok: false, code, message }` | Bob refused or could not run. The typed text is kept, so `open` with this `message` as `error` shows it again |

A declined filing returns the change that `open` planned. When the note no longer has those
lines, pass `fresh: true` to plan it again. A filing with `leaveNote` always runs bob, so call
it again: it finds the record it wrote and returns the change once more.

`finish(filing, { fresh? })` is `file` for a gesture that can't go back to its first card.
After a failure it opens the Answer Card again with the reason and the same choices, until the
answer is settled or the card is cancelled. It resolves like a successful `file`, or like a
cancelled `open`. The second card can end in the other choice, so read `noteEdit` from the
result.

`settle(filing)` is `finish` that also changes the question's note, for a gesture that closes
the task next. Open the card with `leaveNote: true`. It resolves `{ ok: true, action, question, note }`,
or like a cancelled `open`. `note` is `{ path, text, line }`: the note as it is now, and the
task's line in it, from 1. Lines were added, so go by these and not by what you read before.

1. It saves `idEdit`, so that the record can link to the question.
2. Bob files the answer, or plans the close without a record.
3. The note gets `noteEdit`: in its editor, with an undo step, or through `vault.process` when
   no pane shows it. The note is saved and read back.

An edit elsewhere in the note doesn't matter. When the task's lines have moved or changed, it
plans once more, and accepts the plan only if the root is the same and no record is left to
write. It also does what `applied` does.

`applied(filing)` drops the text typed into the card. Call it after you have made the
`noteEdit`. Until then a card for that question opens with the text again. When bob writes the
note, or there is no change to make, it is dropped for you.

`code` is one of [bob's error codes](https://bobs-org.github.io/questions/#filing-refusals),
a code of the shared process runner, or one of these:

| Code | Meaning |
| --- | --- |
| `invalid_locator` | `open` got no locator |
| `save-failed` | Obsidian could not save an open editor, so bob did not run. From `settle`, also when the note did not take the change |
| `note_changed` | `settle`: the task changed again after the second plan. The card does not open again |
| `panes_differ` | `settle`: two panes show different text for the note. The card does not open again |
| `unsupported` | This bob lacks the command or option, or its form has no `roots` because it files by topic |
| `bad-json`, `bad-shape` | The reply was not JSON, or not one this card can read |

Filing carries the digest of the answer the card showed, and bob's guard for the root and the
record. If the answer has changed since, bob refuses with `digest_mismatch`. If the root or
the record has, bob refuses with `form_changed`. Either way nothing is written.

`open` and `file` save open editors of the question's note before bob reads it, and `file`
also saves those of the notes bob will write. Unless `leaveNote` is set, bob writes the
question's note itself, so an open editor can hold the old text for a moment after `file`
resolves. Read the note from disk, or wait for Obsidian to load the change, before you edit it.

### `taskSettle` v1

See [Task settle v1](task-settle.md).

### `snapshots` v1

`snapshots` is the shared SnapshotService behind every note's kept versions
(bob-cli `docs/snapshots.md`). One cached background
`bob snapshots list -f json` serves every reader. It is read after layout, and
again after a keep, on window focus, when a reference under `ref/` is created
or a reading copy's reference changes, and, after two quiet seconds, when a
file of a subject with history changes. A refresh keeps the last list on
screen, marked `stale`.

Readers are synchronous, never throw, and never start bob, so a card can call
them while painting:

| Member | Result |
| --- | --- |
| `available()` | `true` when bob lists both `snapshots_v1` and `snapshot_write_v1`; `false` on an older bob or mobile; `null` until bob has answered. |
| `state()` | Frozen `{ report, revision, available, stale, refreshing, unsupported, error, generation }`. `revision` changes only when the list does. |
| `subject(path)` | The subject whose history covers a note: the note, or the album whose folder holds a track page or record. `null` without history. |
| `reading(path)` | `{ subject, version, reading }` for a reading copy's reference note, or `null`. |
| `albumFor(path)` | The album note a keep of this note belongs to, or `""`. |
| `busy(path)`, `printing(path)` | Whether a write is running or queued for the note's subject, and the version ids whose reading copies are printing now. |
| `subscribe(fn)` | Calls `fn(state, reason)` when the list changes (`report`) or a print starts or stops (`printing`). Returns an unsubscribe function. |
| `canCompare()` | `true` when the cached list's capabilities include `snapshot_diff_v1`. |

A subject has `subject`, `route`, `kind`, `created`, `versions` (oldest first,
each with `id`, `ordinal`, `captured`, `label`, `mode`, `text`, `store`,
`measure`, `members`, `readings`, `pending`, `reference`, and `recovered`),
`latest`, and `live` (`changed`, `measureDelta`, `members`, and `targets` by
route, each `{ changed, unchangedSince }`), or `live: null`. bob's malformed
subject rows are dropped one by one.

Writers run bob on the desktop app only and resolve a frozen typed result:
`{ ok, state, code, message, kind, exitCode, json, kept, subject, target,
version, reading, readingState, sync, warnings, disclosure }`. `state` is
`kept`, `unchanged`, `previewed`, `refused` (nothing kept), or `failed` (no
answer). `ok: true` means bob answered with a version; check `readingState`
for the reading copy. A lost answer after bob announced the version keeps
`kept` and names its subject.

| Member | Runs |
| --- | --- |
| `keep(note, options)` | `bob snapshots keep NOTE -w -f json`. `options`: `label`, `markdownOnly`, `parent`, `again`, `closed` (`-C`), `showHidden` (`-U`), and `onKept(event)`, called with bob's `version_kept` line as soon as the version is verified. |
| `retry(note, versionId, options)` | The same with `-s VERSION`: prints a kept version and reads nothing. |
| `preview(note, options)` | `bob snapshots keep NOTE -f json`: what a keep would do now. It doesn't wait for a running keep. |
| `refresh(reason)` | Reads the list now, after any read already running, and resolves with the state. |
| `prose.preview`, `prose.write` | Bob Prose's `bob prose snapshot` preview and write, with its contract unchanged. Bob Prose passes its bob path, plan refresh, and repaint. |

Two readers run bob for an open version sheet only, never while a card
paints. They read kept bytes, write nothing, and resolve `{ ok, text }` or
`{ ok, report }`, else `{ ok: false, code, message }` with bob's refusal line:

| Member | Runs |
| --- | --- |
| `show(note, versionId, { file })` | `bob snapshots show NOTE VERSION`, with `-F PATH` for one kept file such as an album record; resolves the exact kept text. |
| `diff(note, { from, to, stdin })` | `bob snapshots diff NOTE [FROM] [TO] -f json`, after checking `canCompare()`; resolves the `snapshot_diff_v1` report. Without `to` it compares the live note; `stdin` passes an unsaved single-file buffer with `-s`. |

Before a single-note keep or preview, the service saves the note's open editor
and reads the file back; a write passes its SHA-256 in `-e`. Before an
album-family keep, it saves every open editor on `<album>.md` or under
`<album>/` whose text isn't on disk yet. A file that won't save refuses with
`not-saved` and bob never runs. Writes run one at a time per subject, so an
album's track pages and records share the album's queue. A printing version
stays marked until the reread list shows its copy. Without both capabilities
every writer refuses with `unsupported`, and an older bob is asked again at
most every ten minutes. When bob can't be run at all, the refusal names that
failure instead, such as `bob-not-found` or `timeout`.

`logs.fetch({ force? })` resolves `{ status, catalog, fetchedAt }`, where
`status` is `ok`, `stale`, `unavailable`, `unsupported`, or `error`. A cached
catalog is returned immediately while it revalidates; malformed replies keep
the last good catalog. `snapshot()` is synchronous and returns `null` before
the first successful fetch. The session overlay is capped at 50 phrases per
kind and schedules a fresh bob scan after a write. Mobile returns
`unavailable`; an older bob without `logs` returns `unsupported` for that bob
executable until Ledger Tools reloads.

`relationIndex.ready()` reports whether the chunked initial scan is complete;
`generation` increases whenever a complete pair of forward and reverse maps
is published. `outgoing(path, blockIdOrLine)` accepts a block ID, a 1-based
task line number, or the source task's line text, and returns its relation
rows, including unresolved targets. `incoming(path, blockId)` returns
only rows whose target path and block ID resolve. Each row contains `source`
and `target` task records (`path`, `blockId`, `line`, `text`, and `status`),
the optional `label`, relation line number and raw text, plus `resolved`,
`archived`, `embedded`, and `struck` flags. `labelSuggestions(prefix?)` returns
case-insensitively deduplicated `{ label, count }` rows ordered by count, then
Unicode code point. `onChange(callback)` subscribes to atomic map publications
and returns an unsubscribe function. Task text and status prefer the Tasks
cache and fall back to indexed note text, including read-only `done/` notes.

The index scans relation-bearing files in idle chunks and updates from
metadata, vault, and editor events. It publishes at most one not-ready and
one completed snapshot; a pending rebuild flushes on any v1 read so calls
observe fresh maps. Targets resolve with Obsidian's resolver and cached IDs;
consumers render from this index, not the generated `LINKED FROM` mirror.

`relationLabels.rows(query?, { hidden })` and `hiddenCount()` expose the
catalog and folded hidden preferences. A row carries `key`, `name`, `count`,
`hidden`, `inverse`, `description` (the label's sentence, or `null`), and
`undescribed` (`true` for a visible label that links use but nobody described).
An unused label has a row only when it is hidden or described. `onChange`
reports catalog and journal changes; the journal is read again when the window
regains focus. `meaning(label)` returns one label's sentence or `null`, without
building the catalog, and includes the labels only bob writes (`recurred from`,
`recurred to`), which have no row.

`standing(label, { effects? })` and `closest(label)` mirror
[bob's RV11 rules](https://bobs-org.github.io/task-relations/#rv11-describing-a-label):

- `standing` returns `fixed`, `described`, `known`, or `new`. Pass the labels
  that `config.yml` gives an effect as `effects`; Ledger Tools does not read
  them. It returns `null` for a blank label, and for one it cannot find while
  the journal or the label index is not fully read. Ask for a sentence only
  when the answer is `new`.
- `closest` returns `{ label, key, reason, flips_direction }` or `null`, and is
  meant for a `new` label. `reason` is `inverse`, `start`, or `near`. When
  `flips_direction` is `true`, using the label also means turning the link
  around.

`hide(name)`, `unhide(name)`, `describe(name, sentence, { via? })`, and
`rename(from, to, { dryRun?, merge?, via? })` resolve `{ ok, code?, message?,
report? }` without rejecting. Writes spawn bob with `--via` and refresh the
read-only journal fold; rename previews return the dry-run report without
writing. Bob checks the sentence, so show its `message` on a refusal. A bob
without the command resolves as `unsupported`, and mobile as `desktop_only`.

### `taskAgents` v1

`taskAgents` tells a task's own surface about its agents. All of it but `log` is
read-only and synchronous, and it never throws.

| Member | Result |
| --- | --- |
| `forTask({ path, text })` | A frozen list with one entry per agent the task line `text` links, or an empty one. `path` is the note that holds the task |
| `open(entry, { path, text, onClose })` | Opens the [Agent Card](https://bobs-org.github.io/reference/plugins/agent-chips/#agent-card) for an entry and returns the modal, or `null` when nothing opened. `onClose()` runs once when that card closes, even if no note changed |
| `log(entry, { path, text })` | Files the run of an entry with `logs` in the task's [Agent Log](https://bobs-org.github.io/reference/plugins/agent-log/) through bob, after saving the open editors of its note. The recipe stays on the task. Resolves to `{ ok, shown, message }` and never rejects: `shown` is false when an open editor has not caught up yet, and `message` is why the run was not filed |
| `stopping({ path, contents, line })` | The runs in the Agent Log of the task on the zero-based `line` of `contents` whose machine has not confirmed that they are over, as `{ name, machine }`. The next run waits for them |
| `subscribe(listener)` | Calls `listener()` after an agent note changes, and returns an unsubscribe function. Read `forTask` again inside it |

Only links into the configured `agents.folder` count, and links in inline code do
not. A note linked twice is listed once. Closed tasks are read too: the caller
decides what to offer on them.

The most urgent agent comes first: needs you, failed, review, held, then running or
queued, then settled or unreadable, and last the runs that a newer one replaced. The
later link wins a tie, so the first waiting entry is the one `]a` lands on.

| Field | Meaning |
| --- | --- |
| `stem`, `pathPart` | The agent note's name, and its path as linked. `pathPart` identifies the entry |
| `name` | The bead, or else the agent's name |
| `origin` | `dispatch`, `bind`, or empty |
| `readable` | False when the note is missing, not indexed yet, or damaged. The entry is still listed |
| `state` | The note's `state`, or empty when it cannot be read or this version does not know it |
| `text`, `tone`, `mark`, `tooltip` | The [agent chip](https://bobs-org.github.io/reference/plugins/agent-chips/) as text. `mark` is the pencil that already ends `text`, or `null` |
| `machine` | `{ name, kind, color }`, or `null`. `kind` is `named`, `default`, or `unknown` |
| `modeLabel`, `size`, `duration`, `status` | As on the Agent Card; empty when there is nothing to say |
| `progress` | `{ text, done, total }`, or `null`. `done` and `total` are `null` unless `text` ends in `n/m` with `n` at most `m` and `m` above 0 |
| `canRunAgain` | Whether this run is over and allows a new one: in `review`, `review_thin`, `failed`, `declined`, `dropped`, or `accepted`, or already logged, and neither `superseded` nor `redoPending` |
| `logs` | Whether `log` can file this run. Always false while `agents.run_log` is off |
| `superseded` | A newer run took over (`next`) |
| `redoPending` | Bryan requested changes and the next run has not started. `state` keeps the old word, and `text` says `Changes requested` |
| `actions` | IDs of what the Agent Card offers for this run with the current settings: `accept`, `request-changes`, `drop`, `open-note` |
| `gateReady` | Whether the Agent Card can offer the answers to this run's question on this device |

A new run is safe only when the list is not empty and every entry has `canRunAgain`.
Dispatch still has the last word. Every string comes from a note that an agent can
write, so render it as text, never as HTML or Markdown.

### `agentWaits` v2

`agentWaits` tells which tasks hold a task's agent, by the rule of
[agent wait labels](https://bobs-org.github.io/task-relations/#24-agent-wait-labels). It
is read-only and synchronous, it never throws, and it reads unsaved edits.

| Member | Result |
| --- | --- |
| `labels()` | The labels that hold an agent, as the config spells them. Empty when the feature is off or the config can't be read |
| `forTask({ path, text })` | What a task waits for, tagged or not. `null` when no label holds an agent, when there is no such task, or while a note is still being read |
| `forLink({ label, source, target })` | v2: What a link from `source` to `target` means, whether it is written yet or not. `null` when the label holds no agent, when either end is no task, or while a note is still being read |
| `waitingOn({ path, text })` | The open tagged tasks that still wait for this task. Empty when there are none |
| `startedBy(tasks, { unblocked })` | v2: The tagged tasks whose agents start once `tasks` are checked off, whether or not their notes say so yet. `unblocked` names tasks that the same gesture frees from Blocked |
| `strandedBy(tasks)` | v2: The tagged tasks whose agents can never start once `tasks` are canceled. A canceled task that links its replacement strands nobody |
| `subscribe(listener)` | Calls `listener()` after any wait changes, and returns an unsubscribe function |

Every task may also be `{ path, blockId }`. A line that occurs twice in its note names no
task. After a `null` for a note that is still being read, ask again on
`relationIndex.onChange`.

`forTask` returns:

| Field | Meaning |
| --- | --- |
| `ready` | Nothing holds the agent. Dispatch still has the last word |
| `chip` | `{ text, amber }`, the words of the waiting chip, or `null` when `ready` |
| `waits` | One entry per link, in link order, finished ones too |

Each entry of `waits` has bob's own `label`, `state`, `reason`, `locator`, `title` and
`through`, and also:

| Field | Meaning |
| --- | --- |
| `words` | The reason in plain words, such as `Its agent failed` |
| `working` | v2: What an active agent is doing, such as `running 12m` or `queued`, or `""` |
| `path`, `blockId`, `text` | The task that was judged and its line, or `null` when the link finds none |

`forLink` returns:

| Field | Meaning |
| --- | --- |
| `tagged` | The source has the tag. An untagged one waits only once it has it |
| `blocked` | The source is Blocked |
| `wait` | An entry as above, for this link |
| `others` | The titles of the other unfinished tasks that hold a tagged source |

`startedBy` and `strandedBy` return one frozen `{ path, line, text, blockId, title }` for
each waiting task. `waitingOn` adds to that:

| Field | Meaning |
| --- | --- |
| `path`, `line`, `blockId`, `text`, `title` | The waiting task, in every list. `line` is zero-based, and `blockId` may be empty |
| `state` | How this task holds it: `waiting`, `not_started`, `needs_you` or `refused` |
| `startsNext` | Checking this task off is all that the agent still needs. False while the waiting task is Blocked or waits for another task too |

Titles and lines come from notes, so render them as text, never as HTML or Markdown.

### `agentToday` v1

`agentToday` tells what tagging a task with `#agent` does to today's note, by the rule of
[today links](https://bobs-org.github.io/agents/#today). It mirrors `bob agents today`
and runs the same test vectors. Only Bob writes the link.

| Member | Result |
| --- | --- |
| `forTask({ path, line, text })` | What happens to the task on the one-based `line` of `text`, the whole note. Read-only and synchronous, and it never throws. `null` while today's note is still being read |
| `link({ path, blockId })` | A promise of the same answer after `bob agents today -w -t` ran for that task. `null` when Bob could not run or refused, and always on mobile. It never rejects |

Save the note before you call `link`: Bob reads the tag from disk. Link several tasks one
after another, because they can share one new Pomodoro.

| Field | Meaning |
| --- | --- |
| `outcome` | `linked`, `present`, `blocked`, `deferred`, `settled`, `closed` or `missing` |
| `reason` | Why a link is `deferred`, or `null` |
| `pomodoro` | The Pomodoro that has or gets the link. `null` when it has no name |
| `created` | The link goes into a new Pomodoro |
| `snoozedUntil` | `HH:MM` when the task is snoozed until later today, or `null` |
| `text` | The line to show, such as `🍅 links under FIX`, or `null` when there is nothing to say |

Pomodoro names come from the daily note, so render them as text, never as HTML or
Markdown.

### `machineCapacity` v1

`machineCapacity` hands out the rows of [`bob agents
capacity`](https://bobs-org.github.io/agents/#capacity), which writes every word and
number in them. The Task Card's Agent stage shows them beside the chosen machine.

Nothing asks bob until somebody listens. `rows()` never starts a request. The first
`onChange` listener starts one, after the next frame is painted, and the rows stay
fresh for as long as anyone listens: once a minute while the window is visible, and
when it shows again. After the last unsubscribe no request or timer is left.

| Member | Result |
| --- | --- |
| `rows()` | One frozen row per machine, in `agents.machines` order, as it holds right now. Synchronous. `[]` until a first listener has had an answer, on mobile, with no machines, and with a bob that is too old |
| `onChange(listener)` | Keep the rows fresh, and call `listener(rows)` after anything but `asOf` and `staleAt` changed, by a new answer or because a number got too old. Returns its unsubscribe. Call that as soon as the rows are off screen |

| Field | Meaning |
| --- | --- |
| `name`, `label`, `hue` | The machine's row in `agents.machines` |
| `status` | `live`, `stale` or `unavailable` |
| `tone` | `room`, `none`, `blocked` or `unknown`. Test this, not `glance`, to tell whether there is a number |
| `glance`, `headline`, `detail`, `note` | Text to show, such as `1`, `1 free`, `6.25 of 8 in use` and `Update SASE on athena`. `detail` and `note` may be `null` |
| `fill` | The free share from 0 to 1, or `null` without a gauge |
| `used`, `limit`, `free`, `room`, `queued` | The counts, or `null` while `tone` is `unknown` |
| `asOf`, `staleAt` | When the reading was taken and when it runs out, in epoch milliseconds, or `null` |

A row that ran out already reads as `unknown`, so callers need no clock. The counts
inform; they never decide whether a launch is allowed.

### `closeAfter` v1

Bob Ledger Tools accepts task references shaped as `{ path, blockId }`.

- `mayClose(tasks)` checks the last published reverse index and cached label
  settings synchronously. It follows replacement links. An empty setting
  returns false. While the index is loading it returns true so bob can decide.
- `linkMessage(sources, target, label)` returns a promise for the sentence
  under the selected label. It reads `relation_updates[].close_after_message`
  from a `bob task relate` dry run. For one open task without a block ID it
  asks `bob capture-complete` for `relation_close_after.message` using the
  other task's ID. An unavailable sentence leaves the badge in place.
- `preview(task)` runs `bob task close-after --dry-run -f json`, which can
  model an open task as Done. The Agent Card displays the dry run's optional
  `accept_message` above Accept. `apply(tasks)` runs the offline writer once for
  the distinct locators. Both wait for walk holds, save open Markdown views
  and check command support on desktop. They return a promise for
  `{ ok: true, report }` or `{ ok: false, code, message }`.
- The schema 1 report includes `closed`, `held`, `waiting` and bob's
  `message`. Apply checks the written paths, their SHA-256 hashes and each
  reported line before exposing a receipt. Only `closed` carries the
  `before` and `after` lines for undo.
- `closing(tasks)` lists open tasks that will likely close once `tasks` are
  Done, as `{ path, blockId }`. It answers synchronously from the cached labels
  and the last published index. A task is listed when its only close-after link
  points straight at one of `tasks`; replaced tasks and chains are left out.
  It returns `[]` while the index is loading or the rule is off. This is a hint
  for choosing a walk landing, because bob can still hold a listed task.
  Feature-detect it: older v1 builds have no `closing`.
- `related(tasks)` returns indexed source rows for matching receipts to
  members of a batch and naming linked Done tasks after restart. It grants
  no authority to edit a task.

### `taskDemote` v1

`preview(source, into)` runs [`bob task demote`](https://bobs-org.github.io/task-demote/#json)
with `--dry-run`. `apply(source, into)` writes offline with a ten-second
lock wait. The source is `{ path, blockId }`. A target of `{ path, line }`
picks the exact row with `--row` (one-based), and `{ path, blockId }`
picks the owner with `--into`.

Both resolve `{ ok: true, report }` or `{ ok: false, code, message }`.
A refusal includes bob’s `error` with `merge_works`. A partial write also
includes the report for Undo. A timeout leaves the outcome unknown.
Mobile returns `desktop_only`.

### `taskMerge` v1

Every call resolves `{ ok: true, … }` or `{ ok: false, code, message }` and never
rejects. A bob refusal keeps bob's own code and message, and mobile resolves
`desktop_only`.

`preview(sources, into, { picks? })` is the dry run, and
`apply(sources, into, picks)` writes. Both resolve `report`, the
[`bob task merge` JSON](https://bobs-org.github.io/task-merge/#9-command-line). A
source is `{ path, blockId }`, or `{ key }` with bob's stable key for a task that has
no block ID. When one source can't be named, the whole call is refused.

| `into` | Destination |
| --- | --- |
| `{ path, blockId }` | A task, or a note inside a notebook |
| `{ path, blockId, drawer }` | A drawer of that task |
| `{ note }` | A notebook, or a record's Notes |
| `{ note, section }` | A section, created when it is missing; `'"Title"'` keeps the spelling |

A failed `apply` that still wrote notes has a `report` too. After the code `timeout`,
nobody knows whether bob wrote.

`capability()` says whether this bob can file. Only `{ path, blockId }` for both ends
works with a bob from before that; anything else resolves `unsupported`.

`places({ source, note, place, text })` lists what is inside one note through
`bob capture-complete`: H2s for `place: "section"`, tasks and drawers for `"task"`. The
rows are `report.candidates`. One bob runs at a time, and a waiting request that a newer
one replaces resolves `superseded`.

Navigation Hotkeys calls this through `checkTaskMerge` and `runTaskMerge` in
`src/429d-task-merge-run.js`. They save the open notes and build an Undo of every file
that bob wrote. Use them rather than calling `apply` directly.

### `taskRecur` v1

`api.taskRecur` is the shared JavaScript twin of bob-cli's recurrence grammar,
date engine, ID mint, and occurrence planners. Check `version === 1` before
using it. Rule and planner methods are pure and do not write notes:

| Member | Result |
| --- | --- |
| `parseRule(text)` | Parsed `{ kind, whenDone, canonical }`, or `null` when the spelling is unsupported. |
| `normalizeShorthand(text)` | Canonical Tasks recurrence text, or `null` for unsupported shorthand. |
| `describe(rule)` | Short display label for a rule string or parsed rule, or `null`. |
| `nextDates(rule, dates, gestureDay)` | `{ ok: true, dates: { start, scheduled, due } }` or `{ ok: false, kind, message }`; absent dates are `null`. |
| `upcoming(rule, dates, gestureDay, count)` | `{ ok: true, runs }` or the same handled failure shape as `nextDates`. |
| `firstOnOrAfter(rule, dates, day)` | The first run after the supplied day as `{ ok: true, dates }`, or a handled failure. |
| `planClose(input)` | `{ ok: true, postimage, summary }` or `{ ok: false, kind, message }`. It accepts `contents`, zero-based `taskLine`, `kind` (`done`, `skip`, or `stop` with an optional reason), a gesture `at` or `clock`, `autoLink`, and `usedIds`. |
| `planReopenReversal(input)` | `{ state: "pristine", postimage }`, `{ state: "spawn_edited" }`, or `{ state: "no_spawn" }`; accepts `contents`, zero-based `closedLine`, and a gesture `at` or `clock`. |
| `mintOccurrenceId(description, existingId, date, usedIds)` | A stable occurrence block ID, or `null` for an invalid date. |
| `commitClose({ editor \| file, line, kind, reason, clock })` | Plans, settles, and writes one recurring close as one CM6 transaction (one undo) or a preimage-checked `vault.process`. Returns `{ ok: true, summary, notice }` or a handled `{ ok: false, code, message }`. Callers must not fall through to Tasks or a local `[x]` rewrite. Codes: `recurring_rule_unsupported`, `recurring_undated`, `recurring_not_open`, `recurring_block_changed`. A per-gesture guard keyed on the block preimage swallows repeats. An unsupported or undated refusal quotes the rule and names Task Card `r`. |
| `commitReopenReversal({ editor \| file, line, clock, expected? })` | Reverses a pristine next occurrence in one write. With `expected`, the note text you showed the user, any other text is refused as `recurring_block_changed`. An edited spawn reopens the closed row only and returns `code: "recurring_spawn_edited"` with a notice that the next occurrence was left alone. |
| `formatCloseNotice(summary, kind, clock)` | The one-line close notice (`Done · next tomorrow`, recipe and record suffixes, Skip/Stop variants). |

`planClose` returns a complete note postimage without applying it. Managed
editor closes call `commitClose` so the spawn, carried recipe, record, chain,
`closed_at`, and settle land atomically. `planReopenReversal` returns a
postimage only when the next occurrence still matches the pristine carry;
`commitReopenReversal` leaves an edited spawn intact.

The two readers are the only methods that access the vault or shared config:

| Member | Result |
| --- | --- |
| `archiveUsedIds(file)` | Promise of sorted, unique block IDs in the paired `done/` note, or `[]` if the source, archive, or read is unavailable. `file` may be a path or an object with `path` and optional `contents`/`content`; pairing follows `done_tasks:` frontmatter, then `done/<parent>/<stem>_done.md`. |
| `autoLinkScope()` | `"smart"`, `"all"`, `"non_checklist"`, or `"off"` from Bob's `recur.auto_link` config; missing or invalid config defaults to `"smart"`. |

All methods are additive members of the v1 namespace; the root Ledger Tools API
version does not change.

`attachments.origin(vaultPath)` resolves to `{ ok, schema_version, path,
origin, warnings }`; `origin` is a recorded source and state or `null`.
`attachments.import(path, { via })` resolves to `{ ok, schema_version,
attachments }`, with bob's saved path, embed, reuse result, and source details.
Both methods return `{ ok: false, code, message }` on failure and refuse to
spawn bob outside the desktop app.

`bank.fetch(options)` returns cached, generation-guarded `list` / `report`
documents. `subscribe(spec, subscriber)` registers a mount's date or month
requirements and calls it again only when something that mount shows changes.
`invalidate(reason)` is for use after a bank action: it tells every mount at once
and reads again. Vault events, focus, and note switches follow the quieter
[bank report rules](architecture.md#bank-reports).
`monthPaths()` lists existing canonical month notes from the file catalogue,
`locateHeading(source, month, date)` resolves a real day heading, and
`recognize(path, source, line)` classifies a canonical bank row. Actions are
`ensureOpenDay(day, options)`, `ackDayAtCursor(editor, view)`,
`ackIds(ids, options)`, and `toggleIdLessRowAtCursor(editor,
expectedLineText)`; acknowledgment submits only the drawn snapshot's IDs and
ID-less toggles verify the exact row before flipping one byte. Version 2 adds
`claimRowClose(editor, view)`, which is synchronous and never throws: `true`
when ledger-tools takes Ctrl+Enter (opens or focuses the Category card, or
swallows the post-landing lock) and `false` when the cursor is not a waiting
bank row. `setCategory(editor, view)` opens the same card on any bank row
without advancing or changing its checkbox. Task Status Cycler
feature-detects `api.bank.version >= 2` and `claimRowClose` on waiting rows
only; a missing, v1, false, or throwing claim falls back to today's
`[ ]`↔`[x]` flip. Ticked rows never delegate. Version 3 adds `claimRowFlag(editor,
view)`, `toggleRowFlagMark(editor, view)`, and `stagedFlagSummary()`;
`bob-navigation-hotkeys` delegates plain `Alt+F` (`advance === false`) to
`claimRowFlag` when the cursor is neither a `#task` nor a Task Link.

`bankWalk` is namespace version 1. `snapshot()` returns a frozen
`{ available, reason?, generation, scope, counts, entries, days, files }`
document (WAITING while any row waits, else ALL) and never throws; `plan()` is
the pure step/day planner, `locate()` classifies the cursor, `resolve()`
replays identity at the payee start, and `busy()` is true while the Category
card is open. All readers share one snapshot and planner. The top-level ledger
api version is unchanged.

`periodNotes` v2 adds a `pre-adoption` refusal on past targets whose ISO
week-year has no week note (`allowPreAdoption` bypasses it). `navGroups` v1
`resolve({ path, content, lazy? })` is synchronous and never throws. Dispatch
is record, then tree, then calendar. Calendar notes get derived step and
group stops (`exists` / `creatable` / `ghost`; pre-adoption past targets are
ghosts; missing dailies in adopted years and the future are creatable), and
year and `all_time` set `none`. Tree notes (`route: "tree"`, kind
`area`/`project`/`notebook`/`prose`) return sibling-ring step stops and
parent-tour group stops; `lane` is `"open"`/`"closed"` for projects and
otherwise null; `stepNone` carries the no-sibling reason. Tree group stops
carry `shortLabel` as the parent label, matching calendar and record group
stops. `lazy: true` is for paint callers: a cold tree index answers
`none: { reason: "indexing" }` and builds nothing; without `lazy`, a cold
index is built synchronously once. Existing calendar and record answers stay
byte-identical except for the two null fields `navGroupsOk` gains (`lane`,
`stepNone`). The namespace stays version 1. The adopted-year cache
invalidates on week-note create, delete, and rename.

- Register `vault` `create` / `modify` listeners inside `workspace.onLayoutReady`,
  because Obsidian replays `create` for every vault file (PDFs included) during load.
- Never `read` / `cachedRead` non-Markdown files from a vault event.

The read-only `readyBudget()` returns
`{ count, cap, over }`; unavailable Tasks data or an unready cache
returns a null count. `dashboardLaneBudget(lane)` returns
`{ section, lane, cap, over, today }` with null section/lane when
unavailable. Here `next` selects status symbol `*`, while `review` and `pending`
split Tasks status `IN_PROGRESS` by `isInReview`. `review` adds `groups`, its
section count per agent-walk group, or `reason` when Bob refuses the `agents:`
config. The section count excludes Today; badges use it
for color and turn over only when `section > cap`. Whole-lane pressure remains
in the tooltip. The no-argument `pendingBudget()` and `nextBudget()` keep
whole-lane counts for existing callers, and `pendingBudget()` leaves out REVIEW.
`reviewBudget()` is REVIEW's whole lane, with a null count while it is
unavailable. `renderDashboardLaneBadge` takes the same three lanes and returns that
lane's badge. Render helpers accept a host and
optional source-path/component context so mounted views can refresh with their
lifecycle.

On one host `renderDashboardLaneBadge` draws two badges: the Work row of `dash.md`, an
element with the class `dashboard-badges` and the label `Work badges`, with `dash.md` as
the source path. There, asking for `pending` also draws REVIEW right before it unless the
row already has one, and asking for `review` as well never adds a second. The call still
returns the badge it was asked for. Any other host gets one badge per call.

`laneWalk.queue()` returns `{ available, reason?, date?, entries, counts? }`
with `entries` in walk order and `counts` per lane. Each entry carries its
key, path, line, text, block ID, lane, and ranks. PENDING / NEXT share the
lane-budget gate, so REVIEW rows are in no lane here; READY adds the freshness gate, so entry counts match the
budgets on the same snapshot. The call reports `reason` when unavailable,
memoizes on Tasks, date, Today, agent-note, and freshness identity, and never
throws. The reason is `agents` while the startup wait for agent notes lasts.

`todayWalk.queue()` returns `{ available, reason?, date?, dailyPath?, entries,
groups, ledgerMap, counts }` (frozen; `{ available: false, reason: "tasks" |
"today" | "error" }` when Tasks or `todayCache` is unready) and never throws.
`entries` follow first-occurrence ledger order of unique open `#task` lines
linked under today's open Pomodoros (applying `running_behavior =
running_entry`); `groups` list occupied open Pomodoros with theme hue, exempt,
and running metadata; `ledgerMap` indexes `linksByLine` and `entrySpanByLine`
for daily-note `## Pomodoros` cursor resolution; and `counts` include `total`,
`groups`, `runningGroupIndex`, `linksCount`, `linksCap`, `linksOver`,
`offClockLinks`, `hasSection`, `unresolved`, `snoozed`, and `nextWakeAt`. The
call memoizes on `tasks`, date, `todayCache`, snoozed stamp,
`pomodoroThemesGeneration`, plan caps, and open editor buffers without triggering
a freshness scan.

`agentWalk.queue()` returns frozen `{ available: true, entries, counts, tier,
label, indexing }` and never throws. `entries` holds one entry per task, in walk
order: `needs_you`, `failed`, then `review`, newest `stateSince` first. Each has
the lane walk's key, path, line, text, and block ID; its `group`, `groupLabel`,
and ranks; and the winning link's `linkPath`, `linkCh`, `stem`, `agent`,
`machine`, `state`, `reason`, `stateSince`, `summary`, and `origin`. `linkCh` is
the UTF-16 column inside that link in `originalMarkdown`, or 0 for the line's
first agent link. `counts` is `{ tasks, needs_you, failed, review }`, `tier` the
most urgent occupied group, and `indexing` how many linked notes have no metadata
yet: an empty queue is clear only when it is 0. Otherwise the call returns
`{ available: false, reason }` with `"tasks"` (Tasks is not warm), `"config"`
(Bob refuses the `agents:` config; `message` is Bob's wording), or `"error"`.

`agentStops.forTasks(tasks)` returns a frozen list of the
[agents that a cancel stops](https://bobs-org.github.io/reference/plugins/agent-stops/),
read from the metadata cache, and never throws. Pass only tasks that are open and
about to be canceled, as `{ path, text }`: `text` is the task line, or its
description as bob's project-cancel report gives it. Each unfinished dispatch run is
listed once, in line order, as `{ name, status, state, machine }`. `name` is the bead,
`status` is ready to show (`running 12m`, `queued for apollo`), and `machine` is empty
when none can be named. Finished runs, manual binds, and unreadable notes are left out.

The `freshness` namespace advertises
`trackerReview`, `checklistTiers`, `checklistStages` (stage fields on PRE/POST
entries and normalized lists in `config()`), `recurringTier`, and, from v15,
`gmailTier`: `queue()` may hold the `gmail` group between `pre` and `new`,
`counts()` has `gmailDue` and `byTier.gmail`, each entry's `baseTier` names the
group its answers follow, and `mail` is `{ note, who, turnSince, reply }` in
GMAIL, else `null`. From v16, `inReviewTier`: `queue()` may hold the `in_review`
group, labeled REVIEW, between `projects` and `pending`, and `counts()` has
`inReviewDue` and `byTier.in_review`. Its entries are due PENDING rows whose
agent waits, so `pendingDue` no longer counts them and `baseTier` is `pending`.
`decide` is `false` on them, and on a `gmail` entry from `pending` whose agent waits.
`agent` is `{ note, name, group, since }`, with `group` one of `needs_you`,
`failed`, or `review`, and `linkCh` is that agent's column, as in `agentWalk`;
both are `null` in other groups. From v17, `refTier`: `queue()` may hold the `ref`
group between `in_review` and `pending`, and `counts()` has `refDue` and
`byTier.ref`. Its entries are the due reading tasks that `gmail` and `in_review`
leave, from `new`, `pending`, `next`, `tickler`, or `rotten`; `baseTier` says which,
and those groups' counts no longer hold them. `state` and `bucket` ignore all three
groups; `rank` follows the walk, so a query sorted by it lists their tasks
earlier. Its methods include `config`,
`stampLine`, `setRefreshLine`,
`keepLine`, `markUnblockedLine`,
`state`, `returnedBy`, `bucket`,
`reviewModel`, `isDue`, `tier`,
`rank`, `intervalFor`, `intervalForLine`,
`queue`, `counts`, `lints`, and
`reviewEntryView`. These calls are synchronous and do not throw;
`keepLine` is the sole helper that increments the keep streak.
Generic freshness stampers clear that count. A counted keep saturates at 999
and increments only when the line has a valid `[fresh::]` date before today;
same-day freshness does not add to the streak, and an uncounted keep preserves
it. A line with no readable date (missing, or only malformed or future dates)
increments only as WIP (`[/]`) or Next (`[*]`), whose lanes are due without a
stamp; a Ready line stamps without counting.

Navigation Hotkeys exposes `freshnessDecayCard.version >= 2` as a capability
for the approved decay decision card. Ledger Tools shows the decision-card
leaf and `Alt+F to decide` hint only when that capability is present and decay
is enabled. Without either condition, freshness marks use counting-only
wording.

Navigation Hotkeys, Task Status Cycler, and Block ID Prompt delegate freshness
placement to Ledger Tools with
`api?.freshness?.stampLine?.(line, dateText) ?? line` when the Ledger Tools
root API is version 3 or later. They do not place `[fresh::]` themselves.

`noteReady` provides `snapshot(now?)`,
`forNote(path)`, `counted(task)`,
`inCrowdedNote(task)`, `groupLabel(task)`, and
`renderCrowdedChip(host, options?)`. It reads the area/project
note's Ready lane against the shared cap and is synchronous.

`themes` shares the Pomodoro theme catalog (namespace version 1). Every
picker uses it; no plugin keeps its own hidden list or history scanner.
`available()` is false on mobile, where pickers stay today-only but colors
(hash, area, and journal pins from the vault `.bob/themes/` fold) still
render. `fetch()` resolves `{ report, stale, error }` with stale-while-
revalidate single flight over `bob themes list -a -f json`;
`snapshot()` returns the last report without spawning, including Bob's
`configured_themes`, `counts.configured`, and per-row `configured` fields
when the vocabulary is present. `isConfigured(key)` returns `true` or
`false` when that snapshot has a configured vocabulary, and `null` when it
does not. `hueFor(key, name)` returns `{ hue, hue_source, configured }`
and never throws; `hue_source` preserves `config` and `unconfigured`.
`componentsOf(name)` returns `{ raw, key }` rows, `historyRows({ query,
limit, exclusions })` ranks visible configured themes per PT7 group B then D
when configured themes exist (including never-used names in config order),
and `similarTo(name)` returns up to 2 visible configured near-duplicate
names. `hide`,
`unhide`, `color`, and `rename` spawn bob with `--via bob-ledger-tools`,
then refresh; they resolve `{ ok, code?, message? }` and never reject —
an older bob without the writers resolves `code: "unsupported"`.
`onChange(callback)` subscribes to catalog changes and returns an
unsubscribe function. The `--bob-hue-*` tokens in the ledger stylesheet are
the single source for theme color; later picker surfaces reuse them. The JS
mirrors of the hue rule, the journal fold, the PT7 ranking, and the D4–D8
routing planners are pinned by
`scripts/fixtures/pomodoro_themes/vectors.json`, copied byte-for-byte from
bob-cli. See the [Pomodoro themes contract](https://bobs-org.github.io/pomodoro-themes/)
for the shared catalog, hue, and menu rules.

The `themes` v1 namespace also exposes synchronous task-type helpers:
`suggestFor({ path, line, text? })`, `taskThemeOf(text)`,
`setTaskTheme(text, name)`, `clearTaskTheme(text)`, `isKnownTheme(key)`,
`effectiveTypeFor(request)`, and the pure agreement and routing planners.

`suggestFor` uses a vault-relative path, one-based line, and optional live note
text. Without `text`, it reads only a matching open editor. It returns the
Rust-compatible `ThemeRef` plus `source` and `label`, or `null`; it never
substitutes another note or stale Tasks metadata. `taskThemeOf` returns
`{ state: "none" }`, `{ state: "set", value, key, fields }`, or
`{ state: "repair", repair, fields }`; spans are UTF-16 offsets. The parser
accepts `type` and legacy `theme` fields in bracket or parenthesis form.
`setTaskTheme` writes canonical `[type:: NAME]` text in its returned string
and removes both spellings; these helpers never write the vault.

A suggestion from `suggestFor` or `effectiveTypeFor` carries `question: true` when
its task is a [question](https://bobs-org.github.io/reference/plugins/question-tasks/).
The flag is absent otherwise. It is the only thing a caller needs to know about
questions: never compare a type name with the config. A line that moves to another
note takes that note's default type, so read the flag at the source first.

`effectiveTypeFor({ path, line, text?, asIfOpen? })` applies the same
suggestion cascade. Done and cancelled tasks return `null` unless
`asIfOpen: true` requests their stored or inherited type. `typeComponentsOf`
returns `{ name, key, isType }` rows; `typeAgrees` checks the shared entry
invariant. `agreeEntry` returns `{ name, added, removed, unrepaired }`;
`settleClosed` narrows a closed entry to its worked components.
`agreeLedgerEntries({ path, content, entryLines? })` asynchronously returns
reconciled text and entry reports without writing; unresolved or ambiguous
links remain unknown and prevent type removal.

The pure planners are `planLanding`, `planRetype`, `planSplit`,
`mergeNames`, `narrowClosed`, `shed`, `planPlacement`, and `planRelocation`.
They return the selected type or placement action, split partitions, or an
unusable-input result without spawning Bob or writing. `planRetype` is
`planLanding` with `retype: true`. Pass a suggestion as `effective` and both honor
its `question` flag: a retype returns `merge` with the grown name instead of `set`
or `clear`, and a landing under MEET returns `keep`, which changes neither the name
nor the type. Callers that name an entry must handle both. Full cascade, parser,
and planner rules are in the [Pomodoro Themes contract](https://bobs-org.github.io/pomodoro-themes/).

Explicit `[theme:: NAME]` / `(theme:: NAME)` fields render as PT13 pills in
Live Preview, Reading view, and Tasks/Dataview task rows through the same
canonical mark model. A Dataview `theme | NAME` chip is replaced only when it
is an explicit task-line field; `task.theme` inherited from page frontmatter
is not enough. Hover tooltips resolve `suggestFor` lazily from the originating
note, never from a dashboard path, and never put `::` in `aria-label` or
`title`.
`dashboardCollections` provides `snapshot()` and
`renderChip(host, options?)` for live PROJECTS/REFERENCES badges. Both counts leave
out every note that Obsidian's **Settings → Files and links → Excluded files** hides,
because Bases leaves those notes out of its tables. The check uses Obsidian's
undocumented `metadataCache.isUserIgnored(path)`. If that method is missing or throws,
only notes in a `_conflicts/` folder are left out.

`priorityMarks` exposes `model(value)` and
`render(host, value, { decorative?, inheritColor? })`.
`blockMarks.model(lineText, { path })` returns the frozen mark model for an eligible
Blocked `#task` line, or `null` when the line is ineligible or its prerequisite state
cannot be proven from the Tasks cache. `blockMarks.render(host, model,
{ decorative? })` appends one listener-free `span.bob-block-mark` carrying the same
`data-bob-block`, `data-bob-block-family`, and `data-bob-block-more` attributes as a
marked row and returns it, or `null` for invalid input, a disabled gate, or an
unavailable DOM. Meaningful miniatures get `role="img"` plus the model tooltip as
`aria-label`; `decorative` miniatures get `aria-hidden="true"`. The renderer accepts
synthetic digit models (for example a Task Card `{ key: "p2", family: "waiting" }`)
and never requires a source task. Every function is synchronous, display-only, and
never throws.
`dateMarks` exposes `model(field, dateText, { time? })` and
`render(host, field, dateText, { decorative?, inheritColor?, time? })`;
its fields are `created`, `scheduled`,
`completion`, and `cancelled`. The additive `time` option is a strict
`HH:MM` minute for `created`, `completion`, or `cancelled`: the mark
reads `+ 19:15` on its own day, its tooltip says `at 19:15`, and the
element carries `data-time`. A non-canonical `time`, or one on
`scheduled`, is ignored and the plain day renders. The version stays 1
and `fields` is unchanged. These glyphs are display-only.
`taskInstants` is the JavaScript twin of the task-instants contract in
bob-cli `docs/task-instants.md`.
`resolve(line)` returns `{ created, closed, issues }`: `created` is
`{ date, minute }`, `closed` is `{ status, date, minute }` with `status`
`done` or `cancelled`, and each issue is `{ key, code }`. Dates are
`YYYY-MM-DD` and minutes `YYYY-MM-DDTHH:MM`; `minute` is `null` unless the
companion is valid. `parseMinute(value)` returns the strict minute or `null`.
`place(line, key, minute)` returns `{ line, changed, refused }` and writes the
companion in canonical order (`[closed_at::] [created_at::]` after the
freshness group, before the Tasks suffix), or returns the line unchanged with
the resolver's issue code. `remove(line, key)` strips every occurrence.
`keys` lists `closed_at` and `created_at`. Writers must place companions
through `place`, never by appending them. Every member is synchronous and never
throws.
`reqInstants` is the requirement side (bob-cli `docs/task-instants.md`
§Requirements) over the req-instants twin. `resolve(line)` returns
`{ minute, issue }`; `peel`, `place(line, minute)`, and `remove` mirror the
task helpers; `stamp(head, minute, reference, ownerRecurring,
inCreationSession)` is the write gate, and `gate(contents, parentIndex, head,
minute, { inCreationSession })` resolves R from the note first (`context`).
Writers in other plugins stamp a req only while this namespace is loaded.
`progressMarks` exposes `expect(entries)`,
`refresh()`, and `isEnabled()`; the
`unblockedGlyph` namespace exposes `refresh()` and
`isEnabled()`.

### `taskTags` v1

`taskTags` is the `%o:` tag catalog cache behind the Task Card Tags stage
(bob-cli `docs/capture.md#tags`). `fetch()` resolves
`{ report, stale, error }`: a live report returns immediately as stale while
one background revalidation refreshes it; a miss spawns
`bob tags -f json` on desktop. At most one spawn is in flight and the call
never rejects. `snapshot()` is synchronous and never null: the live report,
else the persisted last-good report (`persisted`), else the reserved-five
fallback (`fallback`). `onChange(callback)` subscribes to catalog changes
and returns an unsubscribe function. `available()` reports desktop
readiness. The last-good report persists into plugin data and restores once
per session; an unknown `schema_version` is ignored. An old bob without the
`tags` subcommand resolves `unavailable` with the persisted or fallback
catalog: nothing is persisted and no notices are shown. Every member is
synchronous except `fetch`, and none throws. `effectiveClock(path, line)`
wraps the `taskEffectiveOffClock` resolver and returns
`{ clock: "on" | "off", source: "tag" | "note" | "default", sourceName }`,
where `sourceName` names the declaring note when the clock is inherited.
The vault never parses `capture.tags`: the plugin renders only what bob
reports.

### `taskTodos` v1

`taskTodos` finds the [unfinished TODOs](https://bobs-org.github.io/task-todos/)
in a note's text. `scan(text)` is synchronous, reads only the text you pass,
and never throws. The **Toggle task TODO marks** setting doesn't affect it.
Pass the whole note, because parents, fences, and comments above a line decide
whether it counts.

`scan` returns one record per task, in document order:

| Record field | Meaning |
| --- | --- |
| `line` | One-based line of the task in `text` |
| `blockId` | The task's block ID without `^`, or `null` |
| `count` | Number of TODOs. Always `0` for a closed task |
| `armed` | Whether the task is open and its own line carries a live `#agent` tag |
| `closed` | Whether the task is done or cancelled |
| `items` | The counted TODOs, in document order. Empty for a closed task |
| `faded` | The TODOs of a closed task. Empty for an open one |

| Item field | Meaning |
| --- | --- |
| `kind` | `title`, `req`, `note`, `checklist`, or `sase-block` |
| `line` | One-based line of the TODO in `text` |
| `header` | The marker as written, such as `TODO:` or `TODO(bryan):` |
| `headerSpan` | `[from, to]` of the header |
| `bodySpan` | `[from, to]` of the text that belongs to it |
| `paintSpans` | The `[from, to]` parts of the body to color |
| `body` | The whole body as written |
| `excerpt` | The body as plain text, at most 120 characters |

Spans are half-open offsets from the start of the item's own line, in UTF-16
code units: the units of JavaScript strings and CodeMirror positions. The
bob-cli vectors use UTF-8 bytes. A recipe line keeps its indentation, so its
offsets need no mapping either.

Keep these results apart:

| Result | Meaning |
| --- | --- |
| `[]` | The scan worked, and the text has no tasks |
| Every `count` is `0` | The scan worked, and no task has an unfinished TODO |
| `null` | The scan failed, so the count is unknown. Show nothing, never `0` |

Records, items, and spans are frozen. Every task has a record, including the
ones with a count of `0`. The last text scanned is remembered, so repeated
calls with the same string are cheap.

`countFor(path, target)` returns the count of one task in the note at `path`. It
is synchronous and never throws. It answers from the text of an open editor,
saved or not, and otherwise from the saved note. `target` names the task by one
of these, in this order:

| `target` field | Finds |
| --- | --- |
| `blockId` | The task with this block ID, without `^`. A missing or repeated ID finds nothing, even when you also pass `line` |
| `text` | The one task without a block ID whose source line is exactly this text, wherever it moved. Two such tasks find nothing |
| `line` | The task on this one-based line of the note's current text |

| Result | Meaning |
| --- | --- |
| A number | The count now. `0` is a verified zero, and the result for a closed task |
| `null` | Unknown: the note isn't read yet, or `target` finds no single task. Show nothing |

The first call for a closed note returns `null` and starts one read of the file.
Subscribe before you ask, and ask again when the listener runs:

```js
const { taskTodos } = app.plugins.plugins["bob-ledger-tools"].api;
const paint = () => show(taskTodos.countFor("dev.md", { blockId: "fix" }));
const unsubscribe = taskTodos.onChange(({ paths }) => {
  if (paths.includes("dev.md")) paint();
});
paint();
```

`onChange(listener)` returns an unsubscribe function. It calls the listener with
`{ paths }`, the notes whose counts may have changed, shortly after an edit, a
save, a rename, a deletion, or a finished read. Only notes that someone asked
about are followed. A task without TODOs that moves or gets an ID doesn't call
the listener.

Both came after `scan` in v1, so check that they exist if your plugin can run
with an older Ledger Tools.

Turning Ledger Tools on or off while Obsidian is running triggers the workspace
event `bob-ledger-tools:task-todos-api`, so another plugin can repaint. It
doesn't fire at startup, when plugins load before any pane.

## Bob Navigation Hotkeys

The root `bob-navigation-hotkeys.api` is version 3:

| Namespace or method | Version | Purpose |
| --- | ---: | --- |
| `reviewWalk` | 4 | Capture a review landing with `capture(editor)`, then continue it after a gesture with `continue(origin, outcome)`. v2 parks and lands on `outcome.follow`. v3 adds read-only `answers()` returning frozen `{ day, inFlight, refs: [{ key, text, at }] }`. v4 adds read-only `timings()`: how long each of the last 50 landings took. |
| `inboxRoute` | 1 | Test an inbox path and prompt or commit a route. |
| `quickRoll` | 1 | Preview the `Alt+P` roll for a review row. |
| `taskLinkLane` | 1 | Match a Pomodoro Task Link and toggle its Next/In Progress lane. |
| `taskScope` | 1 | `at({ lines, line })` returns the frozen task owner and its owned zero-based lines, or `null`. |
| `logRecall` | 1 | Attach the USED BEFORE phrase band to a host-owned text field and record successful Work Log writes. Additive `links: true` delegates to `proseField`. |
| `proseField` | 2 | Attach the controller that owns USED BEFORE and the LINK band for `[[` notes mode plus `((` tasks mode (list + in-band NAME) in prose prompts. |
| `notice` | 7 | Show the Unblocked card; v2 `keep_moving`, v3 `relation_successors`, v4 `offer_closes`, v5 a trailing `↗ “S”` jump line, v6 `req_outcomes`/`req_met`, v7 `agent_starts`, counted on the receipt line. |
| `successors` | 5 | Ask which offered successor links to add; v2 accepts `keep_moving`, v3 accepts the `relation` group, v4 resolves verdict closes, and v5 stages a `Ctrl+J` jump pin. |
| `mailCloseGuard` | 1 | Classify task close targets as Gmail Tasks and show the Mail Close Card before a navigation-owned close. |
| `agentTodoGuard` | 2 | Ask before a write arms a task that has TODOs, and recheck at the write; v2 checks one write of a batch at a time: [`agentTodoGuard` v2](#agenttodoguard-v2). |
| `parentPicker` | 1 | Restricted home picker as a choose-only API: `list(sourcePath, query?, limit?)` ranks homes through the Change parent model and `choose(sourcePath, { candidatePath? })` validates headlessly or opens the panel choose-only. Never writes; bob validates the committed `setting.set parent`. |
| `taskSplit` | 2 | Carry one task requirement into its own task through `carryReq`; v2 asks once about several through `confirmCarries`. |
| `blocks` | 1 | Open the reverse Blocks stage or remove a dependent. |
| `relations` | 0 | Remove a LINKS edge (`removeLink`). `openStage` opens the Links direction; the reverse direction settles `{ ok: false }` until both stage directions ship. |
| `highlightsCue` | 1 | Synchronous `claimsCursor(state)` and the cue `field` so Gmail yields whenever ⌘↵ would open or explain Highlights. |
| `openReferencePdf(path)` | Additive member | Open a vault-relative PDF in Highlights; resolves `{ ok, reason? }`. |
| `openFileInActiveLeaf(file)` | Additive member | Save and verify the current note before opening a Markdown file in the active leaf; reports `{ ok, reason? }` and checks for a clobbered landing. |
| `openDependencyStage(ref)` | Root method | Open the task's dependency stage. |
| `removeDependency(parentRef, target)` | Root method | Remove the requested prerequisite. |
| `claimReviewWalkCompletion(editor)` | Root method | Claim completion handoff for a landed review row. |
| `recordJump(from, to)` | Additive member | Record one origin→destination transition on the same file-aware Vim jump history `Ctrl+O` uses. Synchronous, never throws, returns `true` when recorded. Feature-detect the method; the root `version` stays 3. |
| `landOnTask(target, options?)` | Additive member | Re-find a task by identity (`{path, blockId?, text?, line?, description?, label?}`). Resolves `{ok, reason?, line?}`. Records a Vim jump and flashes the line. Never stamps or touches the walk. |

`api.highlightsCue` is namespace version 1. It is frozen and never throws.
`claimsCursor(state)` is synchronous and returns true when the cue field holds
a claim (any non-`none`, non-yielded Highlights target) anchored on the line of
`state.selection.main.head`. `field` is the CM6 `StateField` so a consumer can
rebuild in the same transaction the claim lands. Feature-detect the namespace;
the root `version` stays 3. Bob Ledger Tools' `⌘↵ Gmail` capsule yields when
it claims, matching the key chain Run > Highlights > Gmail.

`mailCloseGuard.classify(targets)` resolves to the target rows that are Gmail Tasks.
Each target is `{ path, line, lineText?, before, after }`: `line` is one-based,
`before` is an open checkbox status, and `after` is `x`, `X`, or `-`.
Classification follows the shared Mail Close Card predicate, resolving the task's
own links and direct link-only children against mail-note frontmatter.
`mailCloseGuard.confirm(targets, { context?, openingKeys? })` resolves to
`{ confirmed, guarded, token }`. It returns immediately with `confirmed: true`
when no target is a Gmail Task. A guarded close opens one card; only `y` confirms.
The `token` names confirmed identities and covers subsets when lines shift; pass
it as `context.mailCloseConfirmed` so one gesture prompts once. Both methods settle
without throwing. The root API remains version 3 because this is additive.

`inboxRoute.isInboxNote(path)` is synchronous and never throws. `prompt(request)`
resolves `{ kind: "move", path, name }`, `{ kind: "stay" }`, or
`{ kind: "cancel" }`; `commit(request)` resolves
`{ ok, name, count, notice, handledRefs, destinationAnchor, reason }`. Neither
promise rejects. `destinationAnchor` is additive and present on success only: the
first routed task's settled place in its new note as a frozen
`{ path, line, blockId, text }` with a one-based `line`, or `null` when it is
unknown. Older v1 providers omit it, so feature-detect the field.
After unload, prompt resolves `stay` and commit resolves unavailable.
The shared route rules are in the [Task Dependencies contract](https://bobs-org.github.io/task-dependencies/) §9.

`quickRoll` provides `keyLabel` (`Alt+P`) and
`preview({ content | lines, line, tier })`. The synchronous, non-throwing
preview returns `{ ok, kind, line, compact, detail, parts }` or
`{ ok: false, reason }`; `parts` reconstruct `compact`, and kinds are `roll`,
`decay`, `cancel`, and `assign`. Unprioritized tasks preview; PRE/POST rows
and lines without a recommendation refuse. After unload it returns unavailable.

`taskLinkLane.matches({ content, line, path })` is synchronous and
`toggle(args)` settles to a result object. `logRecall.attach(...)` provides
`handleKeydown`, `backOut`, `isRecalling`, `setKind`, and `detach`; its
`noteUsed(kind, text)` forwards successful writes to Ledger Tools. With
`links: true`, it delegates to `proseField`. `proseField.attach` accepts
`inputEl`, `bandHost`, `sourcePath`, `recall`, `links`, `tasks`, `subjects`,
`mode`, `minOffset`, `density`, `ownKeys`, and `scope`. Its v2 handle adds
`isTaskOpen`, `isNaming`, and `setSubjects`; completion inserts text only.
Feature-detect `api.proseField.version >= 1`.

`successors.pick(model)` resolves to a picker result or `null`. Rows may carry
snapshot-bound task identities for nested retargeting; that picker never edits
a task field. Additive destination `themeIntent` is retained only when valid,
then revalidated against a fresh type suggestion before a caller changes the
task or Pomodoro name. Successor versions 2–6 add keep-moving and relation
groups, close verdicts, jump pins, and requirement outcomes. Results can carry
`picks`, `closes`, `jump`, or `reqs`; close-only, jump-only, and requirement-
only commits are non-null. Offer each group only when the corresponding
`api.successors.version` is supported. The [Task Dependencies contract](https://bobs-org.github.io/task-dependencies/)
defines group and receipt behavior (sections 12.13, 12.15, 12.18, 12.22,
12.24, and 12.25).

`taskSplit.carryReq({ notePath, line, expectedLine?, expectedOwnerPreimage? })`
resolves `{ ok: true, task, moveMap, restores, notice, cursor }` or
`{ ok: false, code, message, failedPaths? }`; it never rejects. The one-based
`task.line` is in `{ path, line, blockId, text }`; `moveMap` contains source and
destination paths plus one-based line moves. `restores` holds exact before /
after snapshots and `created` flags for guarded Undo. The expected line digest
and exact owner preimage refuse stale requests as `split_stale_ref`; missing
owners (`split_owner_missing`), non-requirements (`not_a_req`), rows whose block
ID is on another row too (`split_duplicate_id`), and unavailable writes
(`split_unavailable`) return typed refusals. It does not navigate or
show a notice. Feature-detect `Number(api.taskSplit?.version) >= 1`.

A carry into another note repairs links to the moved rows, so `restores` can
name any note. `notice` ends with each
[changed ID](https://bobs-org.github.io/task-split/#block-ids).

A carry that would arm an `#agent` task with TODOs opens the
[TODO card](#agenttodoguard-v2) and refuses as `split_todos_kept` on a no. To
carry several requirements under one question, call v2's `confirmCarries` before
the first write and hand each carry its own approval:

```js
const { confirmed, approvals } = await api.taskSplit.confirmCarries({
  notes, // The current text of each note, by path.
  // In write order. Each gets the notes as the carries before it leave them.
  carries: rows.map((row) => (texts) => requestFor(row, texts)),
});
if (confirmed) for (const [index, row] of rows.entries()) {
  await api.taskSplit.carryReq({ ...requestFor(row, await readNotes()), approval: approvals[index] });
}
```

A callback returns the request it will pass to `carryReq`, or `null` when its
requirement is gone. `confirmCarries` writes nothing, never rejects, and resolves
`{ confirmed, asked, approvals }`. An approval is `null` for a carry that arms
nothing. A carry with an `approval` key never opens a card: one whose TODOs the
approval does not cover refuses as `split_todos_changed`.

`blocks.openStage(ref)` and `blocks.removeDependent(ownerRef, target)` settle
to result objects. `relations.removeLink(sourceRef, targetRef)` removes the
authored edge and best-effort updates its mirror;
`relations.openStage({ path, line, direction })` opens the owner's Links stage
for `to` and otherwise returns unavailable. `notice.showUnblocked(model)`
handles successor receipts; versions 2–6 add keep-moving, relation, close,
jump, and requirement outcomes. Their payload details follow the same Task
Dependencies contract.

`cancel` v1 exposes the pure
`planCancel(content, targets, { date, reason, stamp })`.
Targets
contain the source `line` and `rawLine`; blank reasons use `🤷 no reason given`
only when a Cancel Log already exists. `date` writes `[cancelled::]` as
`YYYY-MM-DD`. Optional `stamp` is the Cancel Log write minute
(`YYYY-MM-DD HH:MM`); when it is absent or blank, the plugin samples the clock
once per call so older callers still write a stamp. When the stamp falls on
`date` and bob-ledger-tools' `taskInstants` is loaded, its minute is also
written as `[closed_at::]`. A present but invalid
stamp is refused. Callers write its returned content through their own
transaction.

Navigation methods settle to result objects or `null`, not rejected promises.
`reviewWalk.capture(editor)` returns `null` without a current landing;
`continue(origin, outcome)` resolves the advance result, with v2 parking then
landing on `outcome.follow`. After a Done answer whose next stop is in the `ref`
tier, it asks Ledger Tools' `closeAfter.closing` for likely matches and lands
past them when it can. The result, counts and journal don't change.
`reviewWalk.timings()` returns frozen rows, oldest
first: `{ at, noteChanged, openTabs, answerMs, openMs, paintMs }`. `at` is the
local time of day, and the milliseconds count from the key or click. `answerMs`
is `null` when the walk moved without an answer, and `paintMs` is `null` until
the paint or when the window was hidden. The rows live in memory until a reload
and hold no note names or text. The additive `walkMode` namespace persists the
selected family and attention: v4 adds bank walk, v5 lane walk, and v6 paints
selected-family attention as letter ink and other attention as a dot. v7
`links({path, content})` stays v7: it already returns `prevGroup`,
`nextGroup`, `group`, `groupNone`, and `groupConflict`, plus `source`,
`state`, and `ghostReason` on step stops, and additively returns `route`,
`kind`, `lane`, `parent` (the provider's `step.parent`), and `stepNone`,
each null when absent. v8 adds the `t` today-walk family: `current()` returns
`"s" | "t" | "w" | "n" | "b" | null`, and `select("t")` switches to `t`. v9
lets `setAttention` mark `t`. v10 adds the `a` agent-walk family to `current()`,
`select`, and `setAttention`, and an optional `count` on every mark.
`setAttention(type, { tier, label, count? } | null)` sets or clears one of
`"s" | "t" | "w" | "a" | "b"` and leaves the others, the selected family, and the
walk-mode doorbell alone; `"n"` returns `{ ok: false, reason: "invalid-type" }`,
and so do `"t"` before v9 and `"a"` before v10. A positive integer `count` draws
beside the letter (`99+` past 99) in place of the dot; any other `count` is
dropped and the mark kept.
Ledger Tools sends `t` `{ tier: "over" }` only while the TODAY badge is red, and
`a` the agent queue's `tier`, `label`, and `counts.tasks`.
Feature-detect the required `walkMode.version` before using each family.

### `agentTodoGuard` v2

`agentTodoGuard` asks before a write adds a live `#agent` tag to a task that has
[TODOs](https://bobs-org.github.io/task-todos/#asks). Use it for any deliberate
write that can arm a task. No method throws or rejects.

```js
const guard = app.plugins.plugins["bob-navigation-hotkeys"].api.agentTodoGuard;
// Your own edit: find the task in this version of the note and tag it.
const plan = (before) => {
  const { after, line } = tagTask(before);
  const at = { path: file.path, line };
  return {
    gesture: "arm",
    before: { [file.path]: before },
    after: { [file.path]: after },
    targets: [{ before: at, after: at }],
  };
};

const { confirmed, approval } = await guard.confirm(plan(await app.vault.read(file)), {
  openingKeys: ["Enter"],
});
if (!confirmed) return; // Keep the draft open. Write nothing.
await app.vault.process(file, (current) => {
  const request = plan(current);
  return guard.verify(approval, request) ? request.after[file.path] : current;
});
```

A request describes one gesture:

| Field | Value |
| --- | --- |
| `gesture` | `arm`; `reopen` when the write reopens a closed task; or `split`, `carry`, or `promote` when it makes a task out of text that has the tag. It picks the [card wording](https://bobs-org.github.io/task-todos/#wording) |
| `before`, `after` | The complete text of each note by path, as it is and as the write leaves it |
| `targets` | One `{ before, after }` per task, each side `{ path, line }` or `null`. `line` is one-based. `before` is `null` for a new task, and the paths differ for a move |

| Method | Result |
| --- | --- |
| `check(request)` | The review at once, without a card: `ask`, `armedCount`, `total`, `tasks`, and `copy`. `null` if the request can't be read |
| `confirm(request, { openingKeys?, recipe? })` | A promise of `{ confirmed, asked, approval }`. It opens the card only when a newly armed task has a TODO. Otherwise it is `confirmed` at once with `asked: false` |
| `verify(approval, request, { partial? })` | `true` when the approval still covers this write. Synchronous, so call it inside the editor transaction or the `vault.process` callback. With `partial: true` (version 2), the request may hold only some of the approved tasks in a note |
| `confirmReport(report, { gesture?, openingKeys? })` | A promise of `{ confirmed, asked, digest }` for the `agent_todo` report of a `bob` dry run. Pass the `digest` to [`--agent-todos`](https://bobs-org.github.io/task-todos/#confirm) |

- **Always call `verify`,** even when `asked` is `false`. A TODO can arrive between
  the check and the write. When it returns `false`, treat the task as changed and
  skip that note.
- Find each task's line again in the text you pass to `verify`. A line from the
  earlier text can point at another task.
- An approval covers the tasks, titles, and markers the user saw, not their line
  numbers. Verify each note of a batch on its own with the same approval. If you
  write the tasks of one note one at a time, pass `partial: true` for each write.
- `openingKeys` names the keys that can open the card, so a key still held down
  doesn't answer it. `recipe: { before, after }` adds a recipe change to the card.
- `possible: true` in a review means Bob Ledger Tools is missing or older. The
  counts are then `null`, and the card says `possible TODOs`.
- The root API stays at version 3. Feature-detect
  `api.agentTodoGuard?.version >= 1`.

## Task Status Cycler

`task-status-cycler.api` is version 8:

- `recoverBlockedDependents(identities, context?)` runs the same
  dependent recovery as task completion without retiring references. It
  resolves to `{ reopened, failures }`; tasks with a strictly
  future `scheduled` date remain Blocked.
  Each identity has `path` and at least one of
  `blockId` or `taskId`. The method never throws; failures are returned in
  the result.
- `completeTaskAtCursor(editor, options?)` completes the cursor task. Recurring
  rows go through ledger-tools `api.taskRecur.commitClose` so Bob writes the
  next occurrence, recipe, chain, `closed_at`, and settle as one undo step;
  they never run Tasks' `set-status-symbol-to-x`. Other rows still complete
  through that Tasks command and never write `[x]` directly. It returns
  `{ ok: true, lineDelta, successorNotice, notice? }` or
  `{ ok: false, reason }` and does not stamp the task. An unconfirmed Gmail
  Task close returns `{ ok: false, reason: "mail-close-kept" }` after the
  Mail Close Card (nav `api.mailCloseGuard` v1); pass
  `options.context.mailCloseConfirmed` to skip a second prompt in the same
  gesture. A question whose answer was not filed returns
  `{ ok: false, reason: "answer-not-filed" }`.
  With `options.successorJumpTarget === "return"`, a compatible
  pinned successor is returned as `jump` for the walk owner to follow.
  `completeTaskLineText` still refuses recurring lines (`reason: "recurring"`);
  the write path for those rows is `commitClose` or `completeTaskAtCursor`.
- `completeTaskLineText(lineText, { date, minute }?)` returns a frozen result.
  Completable open tasks return `{ ok: true, unchanged: false, lineText }`
  with the exact local-fallback bytes (`[x]` plus `[completion:: date]`,
  defaulting to today) and no freshness stamp. `minute`
  (`YYYY-MM-DDTHH:MM`) is the caller's close minute: on `date` it adds
  `[closed_at:: minute]` through bob-ledger-tools' `taskInstants`; `null`
  writes the date alone; omitted, the cycler samples its clock, still only on
  `date`. Already-closed tasks return
  `{ ok: true, unchanged: true, lineText }`; recurring and non-task lines
  return `{ ok: false, reason: "recurring"|"not_completable", lineText }`.
  Complete-label writers compose the rewrite with their LINKS edit in one
  transaction. It never throws.
- `finalizeClosedTasks(identities, context?)` runs the post-Done pass
  Ctrl+Enter runs after its write: dependent recovery, embed retirement,
  the Unblocked notice, and the successor picker. It resolves to
  `{ reopened, retired, recoveryFailures, retirementFailures, successors,
  successorNotice, jump? }` and never throws. Managed Done close gestures
  capture requirement forests before their write and include them in the
  same successor card when Navigation Hotkeys exposes picker v6 or newer.
  The capture includes idless owners with Pending requirements. Their close
  identity is the note path, pre-close 1-based line, and canonical `task_key`;
  the cycler never mints a block ID to open the requirement-only pass. An
  idless close with no Pending requirements stays on the no-extra-scan path.
  The card defaults Pending requirements to Met, applies explicit Drop/Carry/
  Carry plus pull-in choices, and resolves a requirement jump after all writes.
  Callers that own the close write can pass pre-close snapshots as
  `context.reqCloseOwners`; cancellation, parked, automated, and offer-close
  verdict paths do not open a requirement audit. A normal caller's pinned offer
  lands after retirement and its notice; a walk owner opts into
  `context.successorJumpTarget: "return"` and receives the jump to park and
  follow. A caller that still has a walk landing or other writes to finish
  passes an empty `context.closeAfterBatch` object and calls its optional
  `run()` once afterwards. Status cycles can share that object across Done
  and Cancelled passes. The same option works on `completeTaskAtCursor`
  and on cancellation through `recoverBlockedDependents`.
- `captureReqCloseOwners(identities, { preCloseNotes?, activePath?, editor? }?)`
  is the read-only pre-close capture for external managed Done writers. It
  returns opaque owner snapshots in identity order; pass the result to
  `finalizeClosedTasks` as `context.reqCloseOwners`. When `preCloseNotes` is
  supplied, it maps vault-relative paths to the exact pre-write text. An
  idless identity supplies `{ path, line, task_key }`, where `line` is
  1-based and `task_key` is the canonical key produced by
  `reqCloseStableTaskKey`; the owner forest is still captured from the
  pre-close text. If an idless owner is the only closing row,
  `finalizeClosedTasks` calls the requirement-only successor pass with an
  empty close list, so it does not plan recovery, retirement, or successor
  links for that owner.
- `questionCloseRefusal(closes)` is for a writer that finishes tasks as a side effect,
  such as a relation. It takes the targets of `api.mailCloseGuard` with the note's `text`
  on each: `{ path, text, line, lineText, before, after }`, with `line` counted from 1. It
  returns `null`, or a notice that names the questions that must be settled first.
  Write nothing in that case. Consumers feature-detect the method (v8).
- `offerParkedSuccessors(identities, { slot, successorJumpTarget?, successorJumpBox? }?)`
  plans relation-only successor offers for Pending (`[/]`) tasks that have no
  live Task Link left on today's daily note. It presents the nav picker with
  `event: parked`, applies picks, and shows the notice. `slot` is the removed
  link's `{ entryLine, bulletLine, entryDeleted }`. With
  `successorJumpTarget: "return"` and a `successorJumpBox`, it returns the jump
  through the box instead of landing, so the inbox-route move can land after.
  Older cyclers ignore the return fields and land immediately. The method never
  throws; it resolves `{ offered, picked }`. Still-linked, non-Pending, and
  empty identities are silence (`{ offered: 0, picked: 0 }`). Consumers
  feature-detect `api.version >= 4` and the method.
- `describeOfferCloses({ rows, gesture }?)` reports per-row Done/Cancel
  eligibility for the project-promotion successor card. Each row is
  `{ key, text, notePath, status, selectable, line, rawLine, blockId? }`
  with promotion-minted keys (`path#^id`, `path@digest~n`). It resolves to
  `{ descriptors: { [key]: { complete, cancel, why?, completeConsequence?,
  cancelConsequence?, scopeNote?, unblocks } }, supported }`. `supported`
  is false when nav speaks older `successors`/`cancel` namespaces; in that
  case `descriptors` is empty and the card stays pull-in-only. ID-less keys
  are translated to the engine's digest per call, so the shared validators
  keep refusing look-alike neighbours. The method never throws.
- `applyOfferCloses({ closes, expectedLines, rows? }?)` runs the guarded
  verdict step for the promotion card: revalidates each close against its
  card preimage line, applies root-only Done / Task-Card-parity Cancel
  writes, then runs one recover-only cascade over the joint closed set. It
  resolves to `{ offer_closes, offer_close_refused, undo: { restores }?,
  resolved?, failures? }` for the `api.notice` v4 receipt. Both methods are
  queued like the other public cycler methods. Consumers feature-detect
  `api.version >= 5` and the method.

## Bob Command Mode

`bob-command-mode.api.commandMode` is namespace version 1. Feature-detect
the plugin and namespace first:

```js
const commandMode = app.plugins.plugins["bob-command-mode"]?.api?.commandMode;
if (commandMode?.version >= 1) {
  const result = await commandMode.run(["plan"]);
}
```

`run(argv, opts)` settles to `{ ok, runId, outcome, exitCode, reason? }`
and does not reject. `openOutput(runId)` opens a run in the pager;
`activeRuns()` lists live records; `catalog()` and `lastRun()` read the
cached catalog and newest record. `onRunStarted`, `onRunState`,
`onRunFinished`, and `onCatalogChanged` subscribe to lifecycle changes and
return unsubscribe functions. Feature-detect each additive member before use.

`read(argv, { timeoutMs })` gives another plugin the output of one read-only bob command,
such as `["templates", "list", "-f", "json"]`. It leaves no run record, shows no toast,
and saves no editor. It settles `{ ok, code, exitCode, stdout, stderr, reason }` and never
rejects. `code` is `null` when bob exited 0, and otherwise:

| `code` | Meaning | bob started |
| --- | --- | --- |
| `loading` | No catalog yet. Try again after `onCatalogChanged`. | No |
| `unknown` | This bob has no such command | No |
| `refused` | The command writes, is excluded, or there is no local vault | No |
| `missing` | bob was not found | No |
| `timeout` | No answer in `timeoutMs` (15 seconds by default) | Yes |
| `exit` | bob failed. `stdout` still has its JSON error. | Yes |

### Command-chip members

These command-chip members never throw or reject.

`resolve(text)` is pure and synchronous over the cached catalog; it never
spawns bob or starts a catalog load. Steps split at unquoted `&&`
and at line breaks; blank lines are skipped, and a line break right after
`&&` continues the chain. Quotes and escapes follow the sheet's typed-argv
tokenizer; `~` and globs stay literal. It returns a frozen
`{ ok, state, signature, steps, reason, step }`:

- `state` is `ready`, `invalid` (syntax, unquoted shell syntax such as `;`,
  `|`, `||`, a lone `&`, `>`, `>>`, `<`, a backtick, `$(`, `${`, or
  `$NAME`, an empty step, a first word other than exactly `bob`, an excluded
  or unknown command, or a missing argument), `unavailable` (host-restricted
  command, or bob missing or unreadable), or `loading` (no catalog yet).
  Syntax faults win, so a malformed chip is `invalid` even while loading.
- `steps` (ready only) holds frozen `{ index, text, argv, entryId, entry_id,
  title, effect, policy, presentation, hasPreview, confirm }`. `index` is
  1-based, `text` is the trimmed authored step (quotes kept, for faces),
  `argv` is alias-resolved without the leading `bob`, and `confirm` is the
  confirm prompt or `null`.
- `signature` is the engine's canonical sequence signature (the same one
  the sheet's sequences use), or `null` when not ready.
- `reason` and the 1-based `step` name the first failure, or are `null`.

`runText(text, { source, onState })` reads only those two options; the
trigger is always `chip`. It re-resolves at activation. A `loading` verdict
waits up to 5 s for a catalog load already in flight, never starting one.
A verdict that is not ready settles `{ ok: false, outcome: "refused", stage:
"refused", state, step, reason }` without spawning. Otherwise it settles
`{ ok, stage, outcome, runId, sequenceId, reason? }` plus the runner's or
sequence driver's existing fields, where `stage` is:

| `stage` | When | `outcome` |
| --- | --- | --- |
| `run` | One step, run now with preview-first skipped | the run's outcome |
| `sequence` | Several steps through the sequence driver | the summary outcome; `runId` is the focus run and `stoppedAt` the halting step |
| `output` | A report runs into the sheet's output stage, or the signature is already live (`duplicate: true`, its output opens) | the run's outcome, or the live state |
| `confirm`, `review` | A `confirm` policy opens its card for one step or several | `opened`; `runId` is `null` and nothing ran |

`onState` receives frozen `{ state, kind, signature, runId, sequenceId,
step, total, outcome, reason, exitCode, stoppedAt }`, with `kind` `run` or
`sequence`. `queued` and `running` come from the runner for each run that
really queues and spawns; `step` reports each settled sequence step with its
outcome and first error line; one `finished` closes every activation that
reached execution, carrying the outcome, `reason`, and `exitCode` for failed
ink. A sequence's `finished` is separate from its steps' `step` events.
Refusals and card stages send no events, and a throwing or rejecting
callback never affects the run.

`openText(text, { source, onState })` is the guarded path: a preview-first
command opens its preview (`stage: "preview"`, whose fields describe the
dry run and send no `onState`), a report runs into output as in `runText`,
and anything else opens the review card (`confirm` or `review`).

`activeRun(signature)` returns a frozen `{ kind, state, runId, sequenceId,
step, total, … }` or `null`. Sequences match on their immutable steps, so
the lookup still succeeds between two steps; there `state` is `running` and
`runId` names the last finished step's run. `activeRun(text)` keeps the
shipped record shape. A dry-run preview never counts as the command running.

`catalogInfo()` returns a frozen `{ state, status, ready, loading,
fingerprint, generation, token }`. A cached startup catalog is ready at once.
`onCatalogChanged` fires on the first usable catalog of a session and on
every catalog-content or binary-fingerprint change, even when the catalog
JSON is identical. Its payload is `{ catalog, bobVersion, fingerprint,
generation, token, reason }`. Drop cached chip verdicts when `token` changes.

Run records carry `trigger` and optional `{ path, line }` source
provenance: `path` survives only as a vault-relative string of at most 512
characters (no leading slash, drive, or `..`), and `line` only as a
non-negative integer. Each finish also triggers
`bob-command-mode:run-finished` with `{ runId, argv, entryId, outcome,
effect, invalidates, trigger, source }`; start and state updates use
`bob-command-mode:run-started` and `bob-command-mode:run-state`, and catalog
changes use `bob-command-mode:catalog-changed` with the `onCatalogChanged`
payload.

## Bob Emoji

`bob-emoji.api` is version 1. It serves the same tiered search the editor
`:shortcode:` menu uses, plus label suggestions and catalog browsing for the
shared Emoji Slot. Feature-detect the plugin and `api.version >= 1` before
calling it; the api exists even when `EditorSuggest` is unavailable, because
the index builds anyway. Every method is total: it returns empty arrays or
`null` and never throws.

```js
const emoji = app.plugins.plugins["bob-emoji"]?.api;
if (emoji?.version >= 1) {
  const rows = emoji.search("white check mark", { limit: 10 });
}
```

Rows are `{ emoji, name, alias, aliases, category, keywords, matchTier }`
where `name` is the gemoji description, `alias` is the primary alias,
`category` is the gemoji category, and `keywords` are CLDR English keywords
plus TTS names deduped against aliases and tags. `matchTier` is the search
tier (0–6) or `null` for browse, info, and recents rows.

- `search(query, { limit, boost })` ranks with multi-token AND, tiered
  matching, VS16-insensitive single-glyph lookup, and conservative fuzzy.
  `boost` is an array of glyphs (or `{ emoji }` rows) that reorder only
  within a tier.
- `suggestForLabel(label, { limit, exclude })` ranks catalog entries by
  matched label tokens, then tier. `exclude` is an array of glyphs to skip.
- `categories()` returns the 9 gemoji category names in catalog order.
- `browse(categoryId, { limit, offset })` lists one category in catalog
  order. `categoryId` matches case- and punctuation-insensitively.
- `info(glyph)` returns one row for a glyph (VS16-insensitive) or `null`.
- `recents({ limit })` returns the persisted recent rows, newest first.
- `remember(glyphOrRow)` maps a glyph to its primary alias, shares the
  editor's persisted recents, and returns `true` when remembered.

## Bob Chips

`app.plugins.plugins["bob-chips"].api.copyChips` is namespace version 2.
It is frozen and never throws. Feature-detect the plugin and namespace
before calling it. During the transition, Bob Navigation Hotkeys checks
`bob-chips`, then the retired `bob-copy-chips` id; Bob Chips disables a
loaded old plugin after layout ready without changing the enabled list.

```js
const plugins = app.plugins.plugins;
const copyChips = (plugins["bob-chips"] ?? plugins["bob-copy-chips"])?.api?.copyChips;
const nav = app.plugins.plugins["bob-navigation-hotkeys"]?.api;
if (copyChips?.version >= 2) {
  const task = nav?.version >= 3 && nav.taskScope?.version >= 1
    ? nav.taskScope.at({ lines, line })
    : null;
  const hit = copyChips.chipAt({
    lines,
    line,
    ch,
    ...(task ? { scope: { kind: "task", lines: task.lines } } : {}),
  });
  if (hit.state === "ready") await copyChips.copy(hit.chip.text);
}
```

Coordinates are zero-based lines and UTF-16 offsets. An inline chip's
`from` / `to` are line-relative, include the delimiters, and end exclusive,
matching `scanLine`. A ready inline chip is frozen
`{ form: "inline", label, text, line, from, to }`. A ready block chip from a
`bob-copy` fence is frozen `{ form: "block", label, text, line, from, to }`
where `line` is the cursor line for cursor results or the opening line for a
task-scope fence; `count` is the number of eligible chips on the resolving
line or in the task. Ready and ambiguous results add `scope: "cursor"` or
`scope: "task"`; `none` keeps its exact shape. A v1 provider ignores
`scope`, so feature-detect version 2 before passing it. Invalid inputs yield
`{ state: "none", count: 0 }`. Non-`bob-copy` fenced lines stay `none`.

| Member | Contract |
| --- | --- |
| `version` | `2` |
| `parse`, `scanLine`, `serialize` | Existing grammar behavior |
| `parseFenceInfo`, `fencePayload` | Existing additive helpers |
| `fencePayloadFromSource(source)` | Processor `source` to payload, verbatim |
| `chipAt({ lines, line, ch, scope? })` | Frozen none/ambiguous/ready result above |
| `copy(text)` | Promise of `{ ok, reason? }`, never throws/rejects |
| `copyChip(chip, { view? })` | One clipboard write plus success/failure feedback |
| `flash(chip, { view? })` | Boolean success feedback shown; no write |

`copyChip` locates the matching widget in the supplied editor view; two
identical payloads at different positions stay independent. A revealed source
span uses a short-lived `StateEffect` / mark-decoration flash in
`--bob-yank-flash-bg`. A failed visual lookup never turns a successful
clipboard write into a false failure.

### Command chips

`app.plugins.plugins["bob-chips"].api.commandChips` is namespace version 1,
beside the unchanged `copyChips` v2. It is frozen and never throws. The
grammar members are pure. The editor-bound `targetAt` and `runAtCursor`
are additive; detect them with `typeof`.

```js
const commandChips = app.plugins.plugins["bob-chips"]?.api?.commandChips;
if (commandChips?.version >= 1) {
  const task = nav?.version >= 3 && nav.taskScope?.version >= 1
    ? nav.taskScope.at({ lines, line })
    : null;
  const hit = commandChips.chipAt({
    lines,
    line,
    ch,
    ...(task ? { scope: { kind: "task", lines: task.lines } } : {}),
  });
  if (hit.state === "ambiguous") new Notice(hit.message);
}
```

| Member | Contract |
| --- | --- |
| `version` | `1` |
| `parse(content)` | `run:` grammar over normalized span content: frozen `{ label, text }` or `null` |
| `scanLine(line, { table? })` | Frozen command chips only, `{ from, to, raw, label, text }`, the copy `scanLine` shape |
| `parseFenceInfo(info)` | `bob-run` info string: frozen `{ label }` or `null` |
| `fencePayload(bodyLines)` | Body lines joined with LF, verbatim |
| `serialize({ label, text }, { table?, indent? })` | Frozen `{ ok: true, form, markdown }` or `{ ok: false, reason }`; a multi-line payload in a table cell is refused |
| `chipAt({ lines, line, ch, scope? })` | The ⌘↵ target rule in [Bob Chips](https://bobs-org.github.io/reference/plugins/bob-chips/) |
| `targetAt(view)` | ⌘↵'s target in a CM6 view, `Editor`, or `{ editor, file }`, from cached verdicts: frozen `none` (`skipped` names a copy-only context), `ambiguous`, `blocked` with `reason`, or `ready` with `chip`, `via`, `running`, `loading`, `key` |
| `runAtCursor(view)` | Promise of frozen `{ handled, outcome, stage, reason }`: `none` is unhandled, a refusal shows one Notice, and `ready` activates the chip, settling after the run |

`chipAt` returns one of three frozen shapes:

- `{ state: "none", count: 0 }`;
- `{ state: "ambiguous", count, via: "line" | "task", message }`;
- `{ state: "ready", count, via: "fence" | "cursor" | "line" | "task", chip }`.

An inline chip is `{ form: "inline", label, text, line, from, to }`, with
the copy-chip coordinates. A `bob-run` block chip adds
`fence: { open, close }`, the zero-based opening and closing lines. `close`
is `null` for an unclosed fence. `line` is the cursor line for a `fence`
result and the opening line for a `task` result, and `[from, to)` covers
that line. `count` is the line's command-chip count for `cursor` and `1`
for other ready results. `scope` is `copyChips.chipAt`'s
`{ kind: "task", lines }`; one that does not own the cursor line is
ignored. Bob Navigation Hotkeys' ⌘↵ dispatcher calls `runAtCursor` first
and stops on `handled`; its `commandChipDispatch = 1` flag gates the keycap
and the `⌘↵ Gmail` yield.

### Command-chip runtime (internal)

Bob Chips fragments share this runtime; it is not part of
`api.commandChips`. `plugin.commandChipRuntime` holds one
`CommandChipRunStore`, one resolve cache, and one
`bob-command-mode:catalog-changed` subscription.

- **Policy.** `commandChipEligibility(app, ctx)` returns frozen
  `{ mode: "run" | "copy", reason, sourcePath, engine }`. Copy wins for a
  root `mail/`, `ref/`, `ref_history/`, `.bob/`, or `_conflicts/` note (any
  case); for an absolute, `..`, malformed, or missing path; for a `query`
  origin without `sourceVerified: true`; on mobile; and without an enabled
  Command Mode 0.4+. `ctx.resolveSourcePath()` wins over `ctx.sourcePath`.
- **Painting.** `commandChipPaintModel(plugin, chip, ctx)` returns frozen
  `{ face, mode, reason, verdict, key, snapshot, armed, sourcePath }` with
  no side effects. `face` is `copy`, `queued`, `running`, `completed`,
  `attention`, `failed`, `loading`, `unavailable`, `armed`, or `ready`.
  Verdicts are cached per engine, catalog token, and payload; `loading` is
  never cached. Repaint from `commandChipOnCatalogChanged(plugin, fn)` and
  `store.subscribe(key, fn)`; both return unsubscribe functions.
- **Store.** Keys are the canonical signature, or `text:` plus the payload
  while loading. `snapshot(key)` is frozen `{ state, kind, runId,
  sequenceId, step, total, steps, outcome, reason, exitCode, stoppedAt, … }`.
  `state` is `idle`, `pending` (paint as resting), `queued`, `running`,
  `completed` (idle after 1.6 s), `attention`, or `failed`; the last two
  persist until the next run. `setArmed(target)`, `armedTarget()`, and
  `isArmed(identity)` serve keymap. A target is `{ key, sourcePath, form,
  line, from, to, fence? }` in `chipAt` coordinates (block chips match on
  `fence.open`), so equal commands in two notes share run state but arm
  separately.
- **Activation.** `commandChipActivate(chip, ctx)` settles frozen
  `{ action, ok, stage, outcome, reason, runId, sequenceId, signature }`.
  `ctx` carries `plugin`, the source path, zero-based `line`, `origin`,
  `view`/`element`, `shift`, `alt`, `edit()`, `refresh()`, and stale evidence:
  `checkSource()`, a Live Preview `range: { from, to, raw }`, or
  `readSource()` plus a line-relative `snapshot`. Copy contexts copy byte-exact.
  Otherwise it resolves afresh and takes a per-key latch (≥ 400 ms,
  through acceptance) before any await. Then it rechecks the source, policy,
  and verdict, and calls `runText` or (Shift) `openText` with only
  `{ source, onState }`. A live key opens its output once per latch window;
  a pending one swallows the gesture. Invalid, unavailable, and refused
  activations show one Notice. Cards and previews restore the prior ink;
  failures never retry. Alt calls `edit()`. Nothing calls task or walk APIs.
- **Face.** `commandChipBuildInline(doc, chip, { interactive })` builds the
  shared `.bob-run-chip`: a `<button type="button">`, or a focusable
  `role="button"` span. `commandChipPaint(host, paint)` repaints it in place.
  `commandChipMount(plugin, host, chip, { context, paint?, gestureHost?, editable? })`
  subscribes to the run key and catalog changes and wires gestures; the
  `bob-run` card passes its painter and Run button. `context()` returns
  fresh evidence without `plugin` or `element`. `commandChipUnmount(host)`
  never touches the run. Live Preview reads the note from its own
  `editorInfoField`. When set, `plugin.commandChipRunHotkey` adds the key to
  the tooltip.
- **Reading.** The one post-processor mounts `run:` buttons with one
  `MarkdownRenderChild` per pass. `context()` reads the button's ancestors
  each call: `li.plugin-tasks-list-item` with `.task-description`, or
  `li.dataview.task-list-item`/`task-list-basic-item`, is a verified `query`
  row whose render `sourcePath` is the owner; other `block-language-*` or
  `.dataview` output is unverified. Embeds and popovers keep their render
  path. Detached buttons without section info stay copy-only until
  `onNodeInserted`. Section info yields `snapshot`; otherwise `checkSource()`
  needs the span somewhere in the note.

## Bob SASE

`bob-sase.api` is version 1. [Its reference](https://bobs-org.github.io/reference/plugins/bob-sase/#plugin-api)
lists the methods that look up a recipe in a note.

### `recipes` v1

`api.recipes` paints and checks recipe text that is in no note yet. It is
additive and frozen, and `check` never rejects.

```js
const recipes = app.plugins.plugins["bob-sase"]?.api?.recipes;
if (recipes?.version >= 1) {
  recipes.paint(el, text, []);
  const { state, issues } = await recipes.check(text, { project: "bob-cli", signal });
  if (!signal.aborted && state === "ok") recipes.paint(el, text, issues);
}
```

- `paint(el, text, issues)` replaces the children of `el` with one
  `.bob-sase-row` per line, using the token classes of the note's card. It adds
  the class `bob-sase-recipe`, which carries the styles, and leaves the font size
  to the caller. It is synchronous and needs no language server. An issue outside
  `text` is not marked, and an error wins over a warning on the same characters.
- `check(text, { project, signal } = {})` resolves to `{ state, issues }`.
  `state` is `"ok"` or `"unavailable"`. Each issue is
  `{ from, to, code, severity, message }`, with UTF-16 offsets into `text` and a
  `severity` of `"error"` or `"warning"`.
- `unavailable` means that nothing was checked, never that the recipe is fine. It
  covers a server that is off, starting, lost or silent for two seconds, mobile,
  and an aborted `signal`.
- An unknown macro is a `"warning"` with the code `unknown_macro`. A caller that
  must not launch one has to test the code, not the severity.
- Calls may overlap. Each owns a single-use document and closes it, so an answer
  always belongs to its own text. Only the caller knows whether that text is still
  the current one.

## Bob Snippets

`app.plugins.plugins["bob-snippets"]?.api?.snippets` is namespace version 1
and frozen. Feature-detect the plugin and `snippets.version >= 1` before
calling it. Every method is total: failures return `null` or `[]` and never
throw or reject, and listener errors never break the API. The plugin
triggers the workspace event `bob-snippets:api-changed` on load and unload.
Catalog refreshes notify `onChange` listeners.

```js
const snippets = app.plugins.plugins["bob-snippets"]?.api?.snippets;
if (snippets?.version >= 1) {
  const hit = snippets.resolveAt(lineText, caretCh);
  const rows = snippets.rankPicker("fe");
  const stop = snippets.onChange(() => render(snippets.snapshot));
}
```

- `snapshot` reads the warm catalog (`wordMap`, longest-first
  `suffixEntries`, `canonicalRows`, `revision`, `tabMode`, `source`).
- `status.kind` reports catalog health (`ok`, `stale` after a failed reload,
  `fallback` when only the built-in `word--` entry is live).
- `resolveAt(lineText, caretCh, context = {})` returns the prose-safe
  trigger at a UTF-16 caret or `null`; the plugin merges its live settings.
- `rankPicker(query)` ranks `canonicalRows` (exact trigger, trigger prefix,
  case-insensitive body/description substring) and returns `[]` on failure.
- `isSessionActive(view)` reports whether the caret of a CM6 view sits in an
  expanded snippet with tabstops, paused or not. Bob SASE leaves `Enter`
  alone there.
- `openPicker(options = {})` opens the Snippet Picker, or `null` when it
  cannot open.
- `reload()` refreshes the snapshot from `snipstop` and resolves the store
  result.
- `onChange(fn)` subscribes to snapshot changes and returns an unsubscribe
  function; a non-function subscribes nothing and returns a no-op.

## Related

- [Block ID Prompt](https://bobs-org.github.io/reference/plugins/block-id-prompt/)
- [Bob Ledger Tools](https://bobs-org.github.io/reference/plugins/bob-ledger-tools/)
- [Bob Navigation Hotkeys](https://bobs-org.github.io/reference/plugins/bob-navigation-hotkeys/)
- [Task Status Cycler](https://bobs-org.github.io/reference/plugins/task-status-cycler/)
- [Bob SASE](https://bobs-org.github.io/reference/plugins/bob-sase/)
- [Bob Snippets](https://bobs-org.github.io/reference/plugins/bob-snippets/)
- [Plugin architecture](architecture.md) — generated sources and module boundaries.
- [Bob Command Mode](https://bobs-org.github.io/reference/plugins/bob-command-mode/)
