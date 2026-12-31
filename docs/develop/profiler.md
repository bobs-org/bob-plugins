---
title: "Real Obsidian profiler"
description: "Run and interpret isolated Obsidian gesture and background profiles."
---

## Real Obsidian gesture profiler

`scripts/obsidian-perf.cjs` copies a private vault snapshot, launches an
owned Obsidian Electron process on an independent Xvfb display inside a
bubblewrap network namespace, and measures startup, idle, and editor
gestures. The live vault is copied read-only; Obsidian opens only that
scratch copy. The runner always deletes its private scratch root
(notes, config, profile, and raw CPU data), including on error, timeout,
SIGINT, and SIGTERM. It ignores `BOB_E2E_KEEP_SCRATCH`. A cleanup
failure is a failed measurement.

Prerequisites on athena: `xvfb-run`, `bwrap` with `--unshare-net`, the
Obsidian Electron binary (the Snap CLI shim is refused), a real `bob`
binary, and Node 22+ (Node 20 needs `node --experimental-websocket`).
The npm wrapper supplies the independent Xvfb display and WebSocket flag:

```bash
npm run profile:obsidian -- \
  -v ~/bob \
  -e /snap/obsidian/current/app/obsidian \
  -b <bob-binary> \
  -o /tmp/obsidian-perf.json
```

Public options (`-h` for the full list, alphabetical with short aliases):
`-g/--background-only`, `-B/--big-note` (see below), `-b/--bob-binary`, `-e/--executable`,
`-f/--fixture-date`, `-h/--help`, `-i/--idle-ms` (default 1000 ms, finite positive
values up to 300000 ms), `-l/--lane-trace` and `-n/--landings` (see below), `-o/--output`,
`-p/--plugin-root` (install managed builds from another bob-plugins checkout;
default is this repository),
`-r/--runs`
(default 10, minimum 1), `-s/--scenario`, `-v/--vault` (required),
`-w/--warmups` (default 3). The default matrix is three independent
copies of one snapshot:

1. `all-enabled` — every currently enabled community plugin, with current
   managed builds installed.
2. `without-metadata-menu-and-copy-chips` — the same set minus
   `metadata-menu` and `bob-copy-chips`.
3. `third-party-only` — third-party plugins only. Bob walk, close, and
   dependency-edit gestures are marked unsupported with a reason string.

The input snapshot and effective fixture date are frozen once per profile. An explicit
`--fixture-date YYYY-MM-DD` pins the daily note across midnight; without it, the run
fails if the local day changes during profiling. Each scenario starts from an independent
copy of that same Markdown and configuration snapshot. The runner sets
`prettyRenderInlineFieldsInLivePreview=true` and records the source-input, effective
configuration, and fixture fingerprints. It gives the scratch-only `switcher:open`
command a Ctrl+O binding and the dependency editor
(`bob-navigation-hotkeys:edit-task-dependencies`) Ctrl+Shift+D, clears a copied
`delete-current-file` binding so that chord cannot delete a scratch note, records these
under `fixtureOverrides.hotkeys`, and preserves the remaining source hotkeys. The
private Bob config never copies the user's: gesture profiles define only the
`dependsOn` bullet property the dependency picker needs (recorded as
`fixtureOverrides.bobConfig`), and background-only profiles use an empty config. The source vault is mounted read-only inside the sandbox,
and the run refuses to start if it is writable. Concurrent edits to the live vault, such
as git sync commits during a long run, never reach the frozen copy; the report records
them as `input.sourceChangedDuringProfile`. Drift in the frozen input fails the profile.

`--background-only` runs only the `all-enabled` scenario. It measures cold startup,
the separately labelled census reload, and idle, then exits before gesture fixtures,
gesture setup, or gesture execution. Reports set `profileMode` to `background-only`,
state that gesture coverage was not requested, and contain no three-scenario gesture
matrix. For both profile modes, `startup.idleWindowRequestedMs` records the requested
duration and `startup.idleWindowActualMs` records the elapsed sampling window;
`startup.idleWindowMs` remains the requested duration for existing consumers.
Background-only samples keep `startup.indexMilestones` as numeric-or-null times for
metadata-cache clean, Dataview index ready, and Tasks Warm. Additive
`startup.indexReadiness` evidence labels each signal `ready-before-window`,
`ready-in-window`, `not-observed-ready`, `absent`, or `unavailable`; it records the
installation-to-window-start interval explicitly. Readiness comes from the running
plugin API. A missing or throwing API is unavailable, never ready. A transition exactly
at the half-open window end is outside the window. Metadata cache clean and an installed
Dataview index must be affirmatively ready for complete-index eligibility; Tasks Warm
remains informational. The report gives eligibility and its settling interval. The
matched burst scorer rejects any unknown or late signal, less than 10 seconds of
settling, or sample without 19 enabled, expected, and loaded plugins. The metadata
`resolved` hook and 200 ms poll are disposed after collection.

`--lane-trace` attributes idle Long Tasks to `bob-ledger-tools` burst-refresh lanes
from outside the plugin; it works with and without `--background-only`. After the
census pass and before the idle window starts, the runner wraps the live
`burstRefreshCoordinator.run`. `run()` is the only entry point for lane work, so the
wrapper sees sliced, direct, and bypass runs alike. It replaces each `work` function
with a timer that records `{ lane, startMs, durationMs }` in a bounded renderer buffer
(50,000 runs; overflow is counted as `droppedRuns`). An idle-window Long Task is
lane-attributed when a traced lane run of at least 50 ms overlaps it (open intervals:
touching edges do not overlap); the lane with the largest overlap owns it. Each
scenario's `laneTrace` reports the idle Long Task count, total, and max; the
lane-attributed count with `byLane` counts; the unattributed Long Tasks, including how
many overlap only lane runs under 50 ms; and per-lane `runs`, `totalMs`, `maxMs`, and
`over50Ms` (runs strictly over 50 ms) for runs that start in the idle window. Lane keys
are plugin-internal identifiers. A key that does not look like one is reported only as
`unrecognized-lane`. A missing plugin or coordinator, as on a build that never sets up
the coordinator, reports `laneTrace.status: "unavailable"` with a reason and still
counts idle Long Tasks; it never fails the profile. `configuration.laneTrace` records
the mode.

For background-only lane traces, every idle Long Task is also labelled `pre-index`,
`post-index`, or `unknown` against the metadata-cache-clean milestone. Classification
uses the task's start time; a task starting exactly at the milestone is post-index.
Reports include counts by phase and sanitized subsystem bucket. If metadata never
becomes clean inside the window, all idle tasks are `unknown`.

Each idle Long Task is also bucketed to the sanitized subsystem sampled inside its
interval, using the idle-window CPU profile the run already records. The runner records
`performance.now()` in the renderer when the CPU profile starts and checks it against
the idle window start marker (`profileClock.aligned`, tolerance 2000 ms). Sample
timestamps are profile-start plus cumulative CDP time deltas; a sample belongs to the
task when its end time falls in the half-open `[start, end)` interval, so tasks at
window edges align exactly once. For each task the report keeps the top bucket plus the
top three with their milliseconds, and per sample it records bucket counts and totals.
A bucket is an owner plus, for managed bob-plugins frames only, a function: owners are
a managed bob plugin id, a third-party plugin id, `obsidian`, `program`, `gc`, or
`unknown`; functions appear only for managed frames (`(anonymous)` for unnamed), and
any name that fails a strict identifier pattern is dropped (owner to `unknown`,
function to owner-only). Freshness memo work lands in `bob-ledger-tools` buckets.
The repeat aggregate reports per-bucket median Long Task counts for both builds, and
the matched comparison reports per-bucket medians plus excess (final minus baseline).

A fresh scratch profile indexes the copied vault from scratch, and Obsidian keeps
parsing thousands of notes after the workspace, plugins, and Tasks report ready. Before
the first gesture, the runner therefore waits (untimed, bounded to 20 minutes) until
`metadataCache.isCacheClean()` holds, and records the wait as
`startup.metadataIndexWaitMs` (also in the Markdown summary). Gestures never run
mid-index: unindexed notes would be missing from task pools, and measured windows would
absorb indexing CPU. Background-only profiles skip this wait.

Each supported operation records one first-use sample, then the warmup
count, then the measured repetitions. Shared operations across all three
scenarios are open-today, type, switch-note, and save. The first two
scenarios also measure `]s` walk, Ctrl+Enter close, and a Ctrl+Shift+D dependency
edit. Percentiles are
nearest-rank: `sorted[ceil(p*n)-1]`, with sample count in the report.
The default full matrix is bounded to 180 minutes.

Open-today and switch-note use Obsidian's public quick switcher and verify the exact
target note and editor focus. Walk samples send three real `]s` gestures after setup,
then wait for the expected settled landing, including cross-file movement. Close uses
Ctrl+Enter on the prepared target and verifies its persisted completion even if the walk
moves to another note. Dependency edit starts on a fixed synthetic task in the daily
note, opens the real Depends on picker with Ctrl+Shift+D, types the marker of a fixed
synthetic task in `profiler-other.md`, waits until that row is selected, and commits
with Return. It succeeds only after the persisted source note carries the `dependsOn`
projection and managed Depends-On link and the persisted target note carries its `id`
projection with the BLOCKS mirror below it. Reset restores both rows and removes the
mirror before the next sample, and untimed setup then waits until the Tasks cache holds
the canonical target row, because the picker's pool comes from a Warm Tasks cache. A
selection failure reports sanitized stage diagnostics: query, pool, cache, and index
counts and flags plus `bob-cnp-` row classes, never row text. Save makes a unique fresh edit in the active daily note, sends
Ctrl+S, and confirms the new bytes through the vault adapter; Obsidian autosave remains
enabled. Setup and reset work stay outside each timed gesture. Failed gestures fail the
profile rather than using an internal helper or checkbox rewrite as a successful sample.
Each step's key input and its postcondition share one 20-second budget. CDP
acknowledges a key only after the renderer runs its handlers, so a key that starts
several seconds of main-thread work (a live-vault `]s` walk sometimes holds the thread
for about 4 s) is measured as a slow sample with its Long Task reported, instead of
failing a separate, shorter input deadline. A failure names its scenario, operation,
phase, sample, and stage (setup, gesture, or reset); an input timeout also reports how
long the renderer took to answer and the Long Tasks near the dispatch.

The JSON report is schema v1. It records host/OS/Node/Obsidian/Bob
versions, Bob executable hash, plugin source SHA and build hashes, tool source hash, a
dirty-state indicator, source and effective config fingerprints, fixture counts and
fingerprint, the frozen fixture date and augmentations, scenario enablement, supported and
unsupported operations, instrumentation coverage, first-use and
steady-state min/median/p95, leaf-frame CPU self-time attribution, Long
Tasks strictly over 50 ms, and registration/active-instance census. The
dirty-state indicator is `git status --porcelain` run by the unsandboxed parent with
the caller's git configuration, so it matches a developer's own `git status`: files the
caller's global excludes ignore, such as Python bytecode, do not count. The sandboxed
child has a private HOME and cannot see those excludes, so it receives only the
parent's verdict and refuses to profile without one. The
Markdown summary is rendered from that JSON and uses the same stem as
`-o`. CPU samples are leaf-frame self time in milliseconds; Long Tasks are
classified by task start time into non-overlapping, half-open windows. Startup CPU
profiling stops at the cold workspace-layout milestone; the instrumented renderer
reload and census are reported separately. Script IDs and verified plugin script URLs
attribute managed and third-party frames to `plugin:<id>`; unknown frames remain in an
explicit `unknown` bucket.

The reports contain no note names or text, account identifiers, absolute
private paths, unsanitized errors, script source, screenshots, or raw
profiles. Run a sentinel scan on the JSON and Markdown before publishing.
Athena numbers are a baseline versus a repeat of the same machine plus
the plugin-ablation matrix. Later Mac memory-pressure work uses its own
measurements. Incomplete instrumentation hooks are listed in the report
(`editorExtensions` and `viewPluginFactory` on the current tree) and
remain incomplete evidence. Live-vault notes that paint property or home
cards are focused by clicking a body line below those overlays; the
runner also enables CDP focus emulation so the Xvfb window can hold
editor focus. Direct workspace opens prepare and reset fixtures outside the measured
interval. Overlay Escape and setup mouse clicks treat
`Input.dispatchKeyEvent` / `Input.dispatchMouseEvent` timeouts as
best-effort because Chromium can stall those RPCs on Xvfb before a
markdown editor is presented. A public walk is successful only after the navigation
plugin settles on the expected focused editor and task. The profiler operates only in
its network-disabled scratch vault, not in the live desktop session.

`--landings N` times one thing: how fast the review walk opens the next note after an
answer. It runs only the `all-enabled` scenario and skips the census and the gestures.

- It adds N + 2 due rows to the private copy, each in its own area or active project note
  with nothing else due. The rows are P2, scheduled for January 2020, so the walk takes
  them in order and Alt+P rolls each one with no question asked.
- It opens five tabs: one that walks and four that stay hidden, the last in Reading view.
- It presses Alt+P N times and waits 3 seconds after each landing, so a landing is charged
  for the report checks its write starts.

The report gives the median and the worst landing. "Next note" is the frame after the one
that drew the next row. The clock starts at the roll's notice, which appears 0.1 s or so
after the key. The rows for the key and the write show the same landing from other starts.
Editor updates count as hidden when their tab is. The report also carries the plugin's own
`reviewWalk.timings()`. Its paint is the same or a little later, because it waits for the
cursor to settle.

To compare two builds, copy the vault once to a private directory and pass that copy as
`-v` to both runs, with `-p` naming each checkout. Put the copy and `TMPDIR` on a disk:
athena's `/tmp` is memory. A run takes about four minutes, most of it indexing.

```bash
TMPDIR=<private-dir> npm run profile:obsidian -- \
  --landings 10 \
  --plugin-root <checkout> \
  --vault <private-copy> \
  --executable /snap/obsidian/current/app/obsidian \
  --output <private-dir>/landings.json
```

Two runs of ten landings per build on athena on 2026-12-26, with 9,547 notes, Obsidian
1.16.2, and other work using about a third of the machine:

| Per landing | `fb6fde07`, median / worst | Finished build, median / worst |
| --- | ---: | ---: |
| Notice to next note | 3.01 s / 3.84 s | 0.51 s / 0.73 s |
| Key to next note | 3.13 s / 4.06 s | 0.67 s / 0.89 s |
| `bob` processes | 14 / 15 | 4 / 6 |
| Updates to the shown editor | 138 / 146 | 54 / 63 |
| Updates to hidden editors | 476 / 516 | 96 / 116 |
| Repaints of the hidden Reading view | 15 / 17 | 2 / 2 |

The target is a median under 0.5 s and a worst landing under 1 s, from the notice. The
median still misses by about 0.01 s. A CPU profile of ten more landings shows the largest
cost left: one vault-wide freshness rebuild, about 0.14 s of each landing. The opening
note's card and its Ready headings ask for counts, and that forces the rebuild before the
note shows.

`--big-note NOTE` times the keys that a large note slows down. `NOTE` is a path in the
vault, such as `sase.md`. It runs only the `all-enabled` scenario, twice: once with the
note as it is, and once with its parked tasks moved to a second note. A parked task is
Blocked with one priority. `^prj`, recurring, `#agent`, and `#ref` tasks stay.

- Both copies get the same rows ahead of the first task under `## Tasks`: one to type in,
  and one overdue P2 row for each roll. In the split copy, block links to the moved tasks
  point at the second note.
- Each round types 12 characters 0.1 s apart, saves one more with Ctrl+S, and rolls one
  row with Alt+P. `-r` and `-w` set the measured and warmup rounds.
- "Key to screen" ends once the frame that shows the edit is drawn. "Editor updates" is
  the time the shown editor spent applying changes, which is where every plugin's editor
  extensions run. Obsidian writes a roll 2 seconds after it, so "key to written" is mostly
  that wait.

The report gives the note's size but never its name. A run with `-r 8 -w 2` takes about 15
minutes. Compare two builds the way `--landings` does, and start them together so they
share the same machine load. The numbers for `sase` and `bob` are in
[Big notes, whole and split](editor-performance.md#big-notes-whole-and-split).

Offline coverage is `node --test scripts/test-obsidian-perf.cjs`,
`scripts/test-obsidian-perf-landings.cjs`, and `scripts/test-obsidian-perf-big-note.cjs`
(all part of `test:unit`). Repeat-driver checks are in
`scripts/test-obsidian-perf-repeat.cjs` (`test:unit`). The synthetic-vault smoke
(`node scripts/test-obsidian-perf-smoke.cjs`) is a real Obsidian run
with `--runs 1 --warmups 0`; it is not the live-vault baseline.

For two comparable athena matrices, use the checked-in repeat driver after the synthetic
smoke. It copies the vault once to a private 0700 snapshot, fixes the fixture date, and
uses that same input for both full three-scenario runs. Before each run, the 1-minute
host load average must stay below 5 for three checks 60 seconds apart; waiting is
bounded to 120 minutes. Each matrix uses ten samples and three warmups, and a mismatch
in source/config/build/Bob/Obsidian identity or sample count aborts publication. Reports
are written only after both runs pass and private-data checks succeed:

```bash
node scripts/run-obsidian-perf-repeat.cjs \
  --vault ~/bob \
  --executable /snap/obsidian/current/app/obsidian \
  --bob-binary <bob-binary> \
  --output-dir /tmp/obsidian-perf-repeat \
  --fixture-date YYYY-MM-DD
```

The output directory receives `obsidian-perf-repeat-1.json/.md`,
`obsidian-perf-repeat-2.json/.md`, and `obsidian-perf-repeat-comparison.json/.md`.
The Markdown comparison reports per-operation median variation, cold startup versus
instrumented reload, idle CPU, Long Tasks, the actual plugin-set difference, top
steady-state CPU buckets, and the unknown fraction. It does not infer a speedup from
the ablation. A full pair can take several hours; keep the command under the SASE monitor
so owned processes and private input are cleaned up when it ends.

For a five-sample all-enabled startup/background baseline, use the same driver with
`--background-only`. It freezes one private input snapshot and fixture date for all five
independent Obsidian launches, requests a 70000 ms idle window in each by default, and rechecks the
below-5 load gate before every run. It rejects mismatched input, plugin build, Bob,
Obsidian, source, or profiler-tool hashes. The sanitized aggregate reports raw samples,
median, and nearest-rank p95 for cold startup and census reload duration and CPU self
time, idle CPU self time, actual idle duration, CPU milliseconds per actual idle second,
and Long Task count and duration. With five startup samples, nearest-rank p95 is the
maximum and is labelled as such. The repeat driver's load gate is bounded to 120 minutes
per sample; run the whole command under `/sase_monitor`.

```bash
node scripts/run-obsidian-perf-repeat.cjs \
  --background-only \
  --vault ~/bob \
  --executable /snap/obsidian/current/app/obsidian \
  --bob-binary <bob-binary> \
  --output-dir /tmp/obsidian-perf-background \
  --fixture-date YYYY-MM-DD \
  --idle-ms 120000
```

`--idle-ms` (`-i`) applies only with `--background-only`; it accepts a finite positive
duration up to 300000 ms. The requested window is part of the shared comparison
identity, so repeat samples with different windows cannot aggregate or compare.

This mode writes `obsidian-perf-background-repeat.json` and `.md` only after all five
runs pass, the private snapshot stays unchanged, and the aggregate passes the path and
fixture privacy scan. Use `sase artifact create` to publish the sanitized reports; never
publish the private snapshot or raw CPU profiles.

For a matched baseline-versus-final background comparison, reuse the same driver with
`--background-only`, `--plugin-root` pointing at reconstructed pre-runtime-change
plugin builds, and `--compare-plugin-root` pointing at the final checkout. The
driver freezes one private snapshot, records five samples per checkout, and
writes `obsidian-perf-background-baseline.json/.md`,
`obsidian-perf-background-final.json/.md`, and
`obsidian-perf-background-comparison.json/.md`. Plugin source SHA and managed
build hashes may differ; frozen input, Bob, Obsidian, fixture date, and profiler
tool hashes must match. Reconstruct the baseline checkout with `git worktree`
from this repository's history. Do not rewind the shared checkout or deploy
baseline builds.

```bash
node scripts/run-obsidian-perf-repeat.cjs \
  --background-only \
  --plugin-root <baseline-worktree> \
  --compare-plugin-root <final-checkout> \
  --vault ~/bob \
  --executable /snap/obsidian/current/app/obsidian \
  --bob-binary <bob-binary> \
  --output-dir /tmp/obsidian-perf-background-compare \
  --fixture-date YYYY-MM-DD
```

The comparison Markdown reports median and p95 for cold start, census reload,
idle CPU, Long Tasks, and per-plugin self time. It also reports metadata-cache-clean,
Dataview-ready, and Tasks-Warm milestone medians and p95s for each build, plus the count
of samples whose metadata cache became clean inside the window. Noisy or unchanged metrics stay
in the table. Deterministic publication, config-read, minute-timer, inactive-chip,
and burst-lane counts are package-test gates, not live-profile inferences.

Add `--lane-trace` to forward it to every sample. The mode is part of the shared
identity (`configuration.laneTrace`), so traced and untraced samples never aggregate
or compare. Traced samples append `idleLongTaskCount` and `laneLongTaskCount` after the
existing metrics, in each sample, the aggregate, and the matched comparison table,
with median and p95. `laneLongTaskCount` is `null` (`n/a`) in every sample whose trace
is unavailable, such as a coordinator-disabled control; samples that disagree on
availability fail. The aggregate and comparison also carry a `laneTrace` section with
per-lane idle-window medians and p95s, where a lane absent from a sample counts as
zero. The same section carries per-bucket medians: each sample records bucket counts
and totals, the aggregate reports per-bucket median Long Task counts for both builds,
and the matched comparison adds per-bucket excess (final minus baseline).
The aggregate and matched comparison also report pre-index, post-index, and unknown
Long Task counts and per-bucket counts for each build.

For a matched baseline-versus-final gesture comparison, omit `--background-only`.
`--plugin-root` is the baseline checkout and `--compare-plugin-root` is the final
checkout. The driver freezes one private snapshot and fixture date, applies the
below-5 load gate before each matrix, and writes
`obsidian-perf-matrix-baseline.json/.md`, `-final.json/.md`, and
`-comparison.json/.md`. Frozen input, Bob, Obsidian, fixture date, and
profiler-tool hashes must match. Plugin source SHA and managed build hashes may
differ and are reported. Reconstruct the baseline with `git worktree`. Do not
rewind the shared checkout or deploy baseline builds.

```bash
node scripts/run-obsidian-perf-repeat.cjs \
  --plugin-root <baseline-worktree> \
  --compare-plugin-root <final-checkout> \
  --vault ~/bob \
  --executable /snap/obsidian/current/app/obsidian \
  --bob-binary <bob-binary> \
  --output-dir /tmp/obsidian-perf-matrix-compare \
  --fixture-date YYYY-MM-DD
```

The comparison reports per scenario and operation: first use, median and p95
with deltas, Long Tasks, top attributed CPU buckets, the unknown fraction,
`metadataIndexWaitMs`, and the actual plugin-set difference. It never infers a
speedup from the ablation scenarios. A pair can take several hours; run it
under `/sase_monitor`.

Published 2026-12-03 final-versus-`52934af1` matched matrix (final
`e1031d4c`, bob-cli `1b566fd65`, bob 0.6.0, Obsidian 1.15.1, fixture
2026-12-02, 10 samples plus 3 warmups): baseline
`file:explicit:f022c6fe165afd5855fd18aa` /
`file:explicit:72d89d5eab182356c28cae43`, final
`file:explicit:e0b1e873f69dde4870e503ac` /
`file:explicit:f73495d8c35391c98157211e`, comparison
`file:explicit:a67efad7874ba845791c6e7b` /
`file:explicit:6c106aba902736edac7d6d81`. The largest median swing is
all-enabled walk at +350.94%; the comparison discloses post-start drift and
claims no speedup.
