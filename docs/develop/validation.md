---
title: "Build and validate plugins"
description: "Run deterministic bundle, documentation, test, and manifest checks."
---

Run the source build after editing fragments, then check generated output and
the documentation inventory before committing:

```bash
npm run build
npm run build:check
npm run docs:gen
npm run docs:inventory:check
npm test
npm run validate
```

## Real Obsidian runner scratch

Home Cards, Cabinets, Card Foot, Property Editor, Intention Card, Record Card,
Title Block, Snooze Card, and Editor Viewport use a shared scratch lifecycle. By default, the
live vault, profile, report, and screenshots stay in the run directory under
Node's `os.tmpdir()` (usually `/tmp`). A failed run prints its retained path and
keeps only the newest helper-managed failure run per runner. A successful run
removes its scratch directory. The Snooze Card runner uses the repo's
`.tmp-sn-e2e/snooze-card` as its short, runner-owned root instead.

### Editor viewport probe

Run the focused incremental-decoration acceptance with:

```bash
npm run test:e2e:editor-viewport
```

It launches Obsidian on synthetic canonical daily (`YYYY/YYYYMMDD.md`) and bank
(`bank/YYYY-MM.md`) notes, plus a cross-note dependency target. It requires Tasks
and Dataview, with Live Preview inline-field pills enabled. Set
`BOB_E2E_TASKS_PLUGIN_DIR` or `BOB_E2E_DATAVIEW_PLUGIN_DIR` to choose installed
builds outside `~/bob/.obsidian/plugins/`. Set `BOB_BIN` to a bob build; the
scratch shim answers only `version` without it, which fails coverage. It also
renders and clicks a Gaps ghost row and fails on a CodeMirror `RangeError`.

The runner scrolls to each fixture family and verifies visible marks in the active
editor, then exercises scrolling, folds, edits, undo/redo, modes, selections, file
switches, plugin reload, cross-note metadata, and time-only refresh. Each step
compares visible decorations after a full plugin reload with the same note,
viewport, and selections restored. It also checks exact note bytes through
Obsidian's adapter and the scratch filesystem. Mismatches are recorded while later
scenarios continue; any missing family, action, or comparison fails the run. Copy
and dependency actions run in Live Preview.

Sanitized JSON reports contain labels, counts, classes, hashes, and digests, never
note text. Use `--fixture-date YYYY-MM-DD`, `--report PATH`, and `--keep` as needed.
The offline fixture checks run with
`node scripts/obsidian-editor-viewport-e2e.cjs --self-test`.

Final parity acceptance (2026-12-03): two consecutive real-Obsidian runs on the
clean tree `e1031d4c` matched all 27 rebuild comparisons with no coverage
failures (bob-cli `e8c5aa74`, bob 0.6.0, fixture 2026-12-02, schema v1, 473
shim calls, 0 unsupported). Mode flips use `editor:toggle-source` with a
layout-change gate, copy-chip feedback settles before comparison, and editor
containers carry no text label.

Only directories with that runner's prefix, created by the shared helper, and
owned by the current user are eligible for pruning. Older scratch directories
that predate the helper are left alone. Default reports and screenshots follow
the run directory; explicit `--out` and `--report` paths remain at the paths
chosen by the caller.

Set `BOB_E2E_KEEP_SCRATCH=1` to retain successful runs too and disable pruning
for deliberate debugging. For cargo targets and ad hoc harnesses, set `TMPDIR`
to a disk-backed directory to keep large builds and harness data off the `/tmp`
tmpfs. Keep Snap Obsidian's temporary socket path short when running the real
acceptance flows; this change does not move their live vaults off the existing
temporary root.

`npm test` first checks bundle freshness and generated documentation,
then runs the explicit Node test list in `package.json` (`test:unit`),
then runs CPU-budget files serially (`test:perf`). Both stages always
run after the freshness checks; the combined exit status is nonzero if
either stage fails. The unit list includes inventory scanner tests,
the private Obsidian profiler offline suite
(`scripts/test-obsidian-perf.cjs`), the plugin bundle ceiling gate
(`scripts/test-plugin-bundle-budgets.cjs`), and the background-work
operation budgets: shared-config fingerprint reuse, relation-scan
publications independent of chunk count, one shared minute timer with
zero hidden-minute wakeups, zero inactive command-chip wakeups, and one
queued execution per burst lane per release. Keeping membership explicit
makes the suite reviewable. Each test file belongs to exactly one
stage. The serial `test:perf` stage runs because `process.cpuUsage`
charges V8 helper threads that inflate under parallel allocation-heavy
siblings. It includes the synthetic editor-update CPU gate
(`scripts/test-editor-update-cpu-performance.cjs`), the plugin-background
CPU gate (`scripts/test-plugin-background-cpu-performance.cjs`), plus the
existing plugin performance budgets. The real-Obsidian profiler is the
separate `npm run profile:obsidian` command.
`scripts/test-walk-landing-performance.cjs` counts work instead of timing it: it
loads the built navigation and ledger-tools plugins with five tabs open and checks
that a review answer opens the next note before any `bob` process or repaint.

`npm run benchmark:dependency-gestures -- --samples 10 --output <file>.json` writes a
sanitized JSON report and a sibling Markdown table for a deterministic synthetic
fixture: 1,200 unrelated notes, a three-task cross-note dependency graph, and 12,000
freshness rows. Through test harnesses, it measures navigation's dependency stage, the
cycler's warm successor discovery and separate cold-fallback row, and ledger freshness
APIs. One-note changes use vault modify events. It reports body reads, peak concurrency,
row adaptations, freshness evaluations, and median/p95 timings for first, repeat, and
one-note-change access. Counters are test-harness instrumentation; no plugin API changes.
Its smaller smoke (`scripts/test-dependency-gestures-incremental-benchmark.cjs`) runs in
`test:perf`.

Unit and perf processes load `scripts/hermetic-bob-env.cjs` first
(`node --test --require`, and every plugin-booting `scripts/*harness*.cjs`).
On load it overwrites `BOB_DIR` with a sentinel path that never exists
(`/definitely/missing/bob-plugins-test-vault`), points `XDG_STATE_HOME` and
`BOB_VAULT_SYNC_LOCK_FILE` at a writable directory under `os.tmpdir()`, and
sets `BOB_VAULT_SYNC_NOTIFY=0`. It also points `XDG_CONFIG_HOME` at an empty
directory there and drops `BOB_CONFIG_FILE`, so `bob` runs on its defaults and
never on your own config. A test that needs a vault sets `BOB_DIR`,
`-b`, or the adapter `basePath` to its fixture after that, and one that needs a
config sets `BOB_CONFIG_FILE`. Electron e2e
launchers (`scripts/obsidian-*-e2e.cjs`) keep their own explicit env.

`npm run validate` exits non-zero if any plugin's bundle, inventory, or
manifest validation fails, so it is safe to use in CI or a pre-commit
hook. It checks bundle and inventory drift, then runs
`scripts/validate-manifests.mjs` across every plugin. It verifies
required manifest fields, the folder/ID match, semantic version format, and
`main.js` syntax with `node --check`; it does not execute
plugin code.

Preview the mounted plugin docs through bob-cli. This does not run as
part of `npm test` and does not call npm:

```bash
BOB_CLI_DIR=<bob-cli-checkout> npm run docs:check
```

`docs:check` resolves bob-cli from `BOB_CLI_DIR`, then `../bob-cli`,
then a managed cache clone of bob-cli origin `master`. It runs
`just docs-check` with `BOB_DOCS_BOB_PLUGINS_DIR` set to this
repository. Set `BOB_CLI_DIR` to the checkout you are working in.

## Real Obsidian gesture profiler

The [profiler guide](profiler.md) documents isolated gesture and background runs, their report fields, lane traces, and matched comparisons.

## Plugin bundle and editor CPU budgets

After checkout or a `package-lock.json` change, run `npm ci`; test preflight checks
CodeMirror dependencies and lockfile freshness. `npm run build:check`, `npm run
validate`, and `npm test` cover generated entrypoints, manifests/inventory, and unit
plus performance suites.

The bundle-budget gate enforces reviewed byte ceilings and never raises them
automatically. The serial editor CPU gate exercises production providers and bob-chips
Live Preview, checking output parity, shared facts, selection, viewport movement, and
reuse. It uses `process.threadCpuUsage()` on Node 23.9 and later, otherwise
`process.cpuUsage()`, with three warmups and seven batches of 20 operations. Legacy
ceilings are 12.5 ms for typing and 6.5 ms for cursor plus scroll, calibrated from
three unchanged-tree athena runs on each of Node 20.19.2 and 22.14.0. Expanded ceilings
are 73 ms for typing, 54 ms for cursor plus scroll, 3.5 ms for selection, and 55 ms for
viewport, calibrated from six athena and six apollo runs on Node 22.14.0 and 24.15.0. A
coverage guard fails when a production editor extension is neither timed nor
explicitly exempt.

The [editor performance inventory](editor-performance.md) holds the detailed A/B,
calibration samples, hashes, bundle sizes, and growth attribution.

## Command chip preview and e2e

`scripts/preview-command-chips.cjs` renders every command-chip face from
the built `plugins/bob-chips/main.js` and `styles.css` in headless Chromium.
It uses the real scanner, builders, run store, paint model, and painter
under the shared Obsidian baseline in
`scripts/preview-obsidian-baseline.cjs` (the same 2.1.2 button rules and
default light/dark palettes as the copy-chip preview, including
`--color-blue` and `--text-on-accent`). Command Mode's own resolver
produces the verdicts from
`scripts/fixtures/command-mode-resolve-vectors.json`. The page puts chips
on plain, Blocked, Next, and WIP rows beside cyan inline code and accent
links, and captures light, dark, a 390 px viewport, dark with reduced
motion, print, and the cards in light and dark. It fails when a Live
Preview span and a Reading button compute a different fill, border,
shadow, ink, padding, font, or outline in any state; when a state changes
the chip's or the well's size; when a sweep of 7,272 layouts per surface
(widths 120–420 px, 0–11 lead words, six faces) strands the well, wraps
an end cap alone, overshoots by more than the end padding, or shifts when
the tooltip shows; when face ink falls under 4.5:1 or the glyph under 3:1
on its fill; when the progress bar is not on the face; when a payload
appears in an attribute or the ARIA names are wrong; when a card's Run
button changes width between Run and Output, or a copy-only card's Copy
button changes width between Copy, Copied ✓, and Copy failed; when reduced
motion still animates; or when any state prints as more than plain inline
code. Set `CHROMIUM_PATH` when no Chrome is on `PATH`:

```bash
node scripts/preview-command-chips.cjs --out /tmp/command-chips-preview
```

`scripts/obsidian-command-chips-e2e.cjs` drives chips in a real Obsidian
with trusted CDP mouse input. The profile, home, XDG tree, and vault live
under one `/tmp` run root. Command Mode's `bobPath` names a stub `bob`
that serves a fixture catalog, logs every invocation, and writes only its
own scratch note. The stub is also first on `PATH`, and no other `bob`
candidate exists. The runner refuses to launch if any of that isolation
fails. Tasks and Dataview are copied from `--query-plugins DIR` (default
`~/bob/.obsidian/plugins`), and the cases need them. The wrappers
`scripts/test-obsidian-command-chips-e2e.cjs` and
`scripts/test-command-chips-preview.cjs` run in `npm test`. They check the
fixture, the stub, the isolation boundaries, and the preview matrix
offline; they are not acceptance. Run the real check on athena, whose
Node 20 needs `--experimental-websocket`:

```bash
xvfb-run -a node --experimental-websocket scripts/obsidian-command-chips-e2e.cjs \
  --out /tmp/command-chips-e2e
```

Its `report.json` records each case, the stub's full invocation log,
and the Tasks, Dataview, Bob Chips, and Command Mode versions.
`scripts/obsidian-command-chips-look-e2e.cjs` adds the look cases: a labeled
ready chip as a Live Preview span and a Reading button computes one look
at rest and under a trusted CDP hover, the tooltip shows about 0.4 s after
the hover, a trusted click turns the well green, and a `ref/` chip wears
the copy well. Hover captures force `:hover` through DevTools.
`scripts/test-command-chips-look.cjs` statically checks the run styles.
`scripts/obsidian-command-mode-status-chip-e2e.cjs` is the matching Command Mode status-chip acceptance (reveal, ticking clock, settle fade). The 2026-12-03 reruns on the stale-DOM guard build pass: base, look, author, and keymap suites.

## Copy chip preview and e2e

`scripts/preview-copy-chips.cjs` renders copy chips and `bob-copy` cards
from the built `plugins/bob-chips/main.js` and `styles.css` in headless
Chromium, using the real scanner, builders, and feedback under Obsidian
2.1.2's own button rules and default light and dark palettes. The page
puts chips on plain, Blocked, Next, and WIP rows beside cyan inline code
and accent links, and captures light, dark, a 390 px viewport, dark with
reduced motion, print, and the cards in light and dark. It fails when a
Live Preview span and a Reading button compute a different fill, border,
shadow, ink, padding, font, or outline in any state (rest, hover, pressed,
keyboard focus, copied, failed); when a state changes the chip's or the
well's size; when a sweep of 3,636 layouts per surface (widths 120–420 px,
0–11 lead words, three faces) strands the glyph, wraps an end cap alone,
overshoots by more than the end padding, or shifts when the tooltip shows;
when face ink falls under 4.5:1 or the glyph under 3:1 on its fill; when
the tooltip is not hidden at rest, not delayed 0.4 s, or not shown above
the chip with the builder's text; when any state prints as more than plain
inline code or a card prints chrome; when reduced motion still animates;
when a payload appears in an attribute or the ARIA names and descriptions
are wrong; or when a card's Copy button takes Obsidian's button look or
changes width between Copy, Copied ✓, and Copy failed. Set `CHROMIUM_PATH`
when no Chrome is on `PATH`:

```bash
node scripts/preview-copy-chips.cjs --out /tmp/copy-chips-preview
```

`scripts/obsidian-copy-chips-e2e.cjs` checks one labeled chip in a real
Obsidian scratch vault: the Live Preview span and the Reading button
compute one look at rest and under a trusted CDP mouse hover, the tooltip
shows about 0.4 s after the hover, and a trusted click turns the well
green and copies byte-exact. It saves `copy-chip-{live,reading}-{rest,hover,copied}.png`
to `--out`. A clipped screenshot drops a trusted hover in Electron, so the
hover captures force `:hover` through DevTools. `scripts/test-copy-chips-look.cjs`
statically checks the copy styles, and `scripts/test-copy-chips-preview.cjs`
and `scripts/test-obsidian-copy-chips-e2e.cjs` run the offline self-tests
in `npm test`; they are not acceptance. Run the real check on athena from a
fresh `/tmp` copy of the working tree, never from `~/bob`:

```bash
xvfb-run -a node --experimental-websocket scripts/obsidian-copy-chips-e2e.cjs \
  --out /tmp/copy-chips-e2e
```

The 2026-12-03 rerun on the stale-DOM guard build passes end to end
(Alt+Click, Mod+Shift+Y save, reversed visual wrap, palette, byte-exact note).

## Section Map preview

`scripts/preview-section-map.cjs` renders the production Section Map painter
(`createSectionMapHost` from `src/474-section-map-view.js`) plus
`plugins/bob-navigation-hotkeys/styles.css` in headless Chromium. Models come
from the built bundle's `buildFittedSectionMap`, and placement comes from the
production `computeSectionMapPlacement` over the fixture pane's measured
rects, so the PNGs show what the shipped code paints. Each scene sets its own
pane height. The page captures twelve scenes in light and dark: margin mode
with the from-ring and both chips, a windowed 42-heading note in overlay
mode, a wrap on a 3-heading daily note, the compact strip, the only-section
state, odd and untitled labels, a two-press mid-slide (re-measured after the
140 ms pill slide settles), a Notice nudging the overlay card, reduced
motion, a 220 px short pane that keeps the current row, a long current label
that wraps, and a reduced-motion wrap whose badge reports
`animation-name: none`. It fails when the card does not paint, escapes the
pane, clips a row, misses the current row with the pill, shows the wrong
mode, renders the only-section counter wrong, lets the compact strip exceed
one line, or when body ink falls under 4.5:1 on the surface in either theme.
Set `CHROMIUM_PATH` when no Chrome is on `PATH`:

```bash
node scripts/preview-section-map.cjs --out /tmp/section-map-preview
```

`scripts/test-navigation-section-map-view.cjs` covers the same painter and
placement in a fake DOM (mode boundaries, keyed reconciliation, slide versus
crossfade, chips, ring, gaps, compact content, entrance replay, hostile
labels, malformed models) and runs in `npm test`; it is not acceptance.

Real-Obsidian acceptance lives in `scripts/obsidian-section-map-e2e.cjs`: it
drives real Ctrl+J / Ctrl+K keys over CDP in an owned scratch vault, proving
the insert / non-Vim `hotkeys.json` route and the Vim normal-mode route
independently (Vim maps off for the hotkey case; `hotkeyManager.setHotkeys`
clears the JSON bindings for the Vim case; the vault's exmap+nnoremap pair
emulated with the CodeMirror Vim API, recorded in the report). It then checks
the linger lifecycle and every dismissal reason — `j`/`k` enter normal mode
before the map is shown, `q` still records a Vim macro, and a pop-out Escape
dismisses — plus the wrap pill, chip-target parity, 42-heading windowing with
exact gap counts, a short horizontal split, a long current label, reduced-motion
wrap, the compact strip in a narrow split, margin mode with readable line
length, the pinned peek, unchanged note hashes, and a clean console, with
light and dark screenshots. `scripts/test-obsidian-section-map-e2e.cjs` runs
its offline self-test in `npm test`:

```bash
xvfb-run -a node scripts/obsidian-section-map-e2e.cjs \
  -e /snap/bin/obsidian -r /tmp/section-map/report.json -o /tmp/section-map/shots
```

## Prose snapshots

`scripts/obsidian-prose-snapshots-e2e.cjs` drives the
[Snapshot sheet](https://bobs-org.github.io/reference/plugins/prose-card/#snapshot-sheet), the Snapshots cabinet, and
the version sheet with real keys in one owned Obsidian on a scratch Git vault.
`BOB_BIN` is the bob the plugins run. It prints real PDFs, so it needs pandoc
and xelatex. It covers every door, both outcomes, unchanged text, a failed
render then Retry, typing during a render, and a reload mid-render. It checks
that only typed edits change the note and that each PDF prints the kept text.
It also times opening the sheet: the layout within 50 ms and the numbers within
300 ms, on changed text in a vault seeded with 1,500 small references. A
near-empty vault would pass that budget however much of the library bob reads.
`npm test` runs its offline self-test.

`scripts/obsidian-note-snapshots-e2e.cjs` proves the same sheet on every other
note kind with a bob that has `bob snapshots`, keyboard only and through the
real command id: a cardless ordinary note (label, Enter, the kept bytes, focus
back at the caret), a track page `bob albums sync` generated (the whole album
kept, an option toggled with Tab and Space, Markdown only, then a print of the
unchanged page), an unrelated record edit that leaves the page unchanged, a
refused daily note's one sentence, and Bob Project Tasks' closed-tasks command.
It screenshots light, dark, forced colors, and a 320 px window, checks the
sheet never overflows it, and holds the same 50 ms and 300 ms budgets on the
ordinary note. `npm test` runs its offline self-test.

```bash
BOB_BIN=/path/to/bob xvfb-run -a node scripts/obsidian-note-snapshots-e2e.cjs \
  -r /tmp/note-snapshots/report.json -o /tmp/note-snapshots/shots
```

```bash
BOB_BIN=$(command -v bob) xvfb-run -a node scripts/obsidian-prose-snapshots-e2e.cjs \
  -r /tmp/prose-snapshots/report.json -o /tmp/prose-snapshots/shots
```

## Prose-field walkthrough

`scripts/obsidian-prose-field-e2e.cjs` drives `[[` completion through the real
Work summary (S1), Task Card review and scheduled reason (S10, S11), Intention Card
reflection (S14), and Record Card text and link stages (S15). It uses trusted CDP keys
in one owned Obsidian on a scratch Git vault. On each surface it filters, drills `#`,
accepts with Enter and a held Enter, undoes once with Ctrl+Z, closes the band with
Escape, submits, and checks the written note text. `BOB_BIN` is the bob the plugins
spawn. Run it on athena from a fresh `/tmp` copy of the working tree:

```bash
BOB_BIN=$HOME/.cargo/bin/bob xvfb-run -a node --experimental-websocket \
  scripts/obsidian-prose-field-e2e.cjs -r /tmp/prose-walk.json -o /tmp/prose-walk-shots
```

## Prose-task walkthrough

`scripts/obsidian-prose-task-e2e.cjs` drives `((` completion through the real
Work summary (S1), dense successor cancel reason (S6), Task Card review and
scheduled reason (S10, S11), Intention Card reflection (S14), and Record Card
text and link stages (S15). On each surface it accepts an identified task,
names an ID-less task, undoes once, checks Enter safety and the Esc ladder,
submits, and confirms `[[target#^id]]` in the written note. It then runs
`bob task reconcile` and checks the target's `🪢 LINKED FROM` row for a `💬`
mention chip with no Task Link or relation. `BOB_BIN` is the bob the plugins
spawn. Run it on athena from a fresh `/tmp` copy of the working tree:

```bash
BOB_BIN=$HOME/.cargo/bin/bob xvfb-run -a node --experimental-websocket \
  scripts/obsidian-prose-task-e2e.cjs -r /tmp/prose-task-walk.json -o /tmp/prose-task-shots
```

## Task TODO marks e2e

`scripts/obsidian-task-todos-e2e.cjs` checks the [marks](https://bobs-org.github.io/reference/plugins/task-todo-marks/)
in an isolated vault: Live Preview and Reading view, the recipe card and raw
fence, selection, the pill's jump out of a fold, and the toggle. It also checks
that a mark moves no text and changes no line height. A second note checks the
pills on links, ledger rows, chips, and Tasks query rows, and that they follow
an unsaved edit in another pane. `--tasks` adds an
installed Tasks plugin, which redraws task rows in Reading view, so run it both
with and without. `--out` saves light, dark, and forced-colors screenshots.

```bash
xvfb-run -a node --experimental-websocket scripts/obsidian-task-todos-e2e.cjs \
  --out /tmp/task-todos-look \
  --tasks ~/bob/.obsidian/plugins/obsidian-tasks-plugin
```

## REVIEW rows e2e

`scripts/obsidian-review-rows-e2e.cjs` checks the
[REVIEW row look](https://bobs-org.github.io/reference/plugins/agent-walk/#the-review-lane)
in an isolated vault, in light and dark. It covers Live Preview, Reading view, and a
Tasks list in each: nested rows, the caret's line, an unsaved edit, a return and a
redo, agent chips off, and unload.

It also measures the badges at the width of Bryan's Mac window, with every count at two
digits. TODAY, REVIEW, WIP, NEXT, and READY share one line in a daily note and in the Work
row of the dash, and red CROWDED still fits after them in the daily note. Text is wider on
macOS, so the script adds letter spacing and compares the result with badge widths taken
from his screenshots. A narrow pane wraps the badges and clips none. The dash row comes
from `dash.md`'s own script.

It copies the Tasks and Dataview plugins, `task-statuses.css`, and the first Dataview block
of `dash.md` out of `--vault` (default `~/bob`) and only reads that vault. `--out` saves the screenshots.

```bash
npm run test:e2e:review-rows -- --out /tmp/review-rows-look
```

## Agent TODO question e2e

`scripts/obsidian-agent-todos-e2e.cjs` checks when Bob
[asks about a task's TODOs](https://bobs-org.github.io/task-todos/#asks), with real
keys in an isolated vault. Unit tests stub the lifecycle API and cannot see a key that
is still held down when the card opens.

| Group | What it proves |
| --- | --- |
| `gestures` | Each promotion, split, carry, and reopen asks once. Enter declines, `y` approves, and a TODO that changed under the card voids the answer |
| `flow` | One task's pill follows an unsaved edit through its note, links, chip, and ledger row |
| `bob` | An archived task asks with bob's report. The Bank Flag Card does too, and declining leaves it open as typed |
| `prj` | The tagged `^prj` of a cancelled project asks before it reopens |

`BOB_BIN` names a bob whose `bob bank flag` has `--agent-todos`; `gestures` and `flow` run
without it. `--only GROUP` runs one group, and `-r` saves a report. With
`BOB_TODO_CARD_SHOTS=DIR` it also saves light, dark, and forced-colors screenshots. It
starts its own `xvfb-run`, and bob keeps its state and lock in a scratch directory.

```bash
BOB_BIN=/path/to/bob node --experimental-websocket \
  scripts/obsidian-agent-todos-e2e.cjs -r /tmp/agent-todos.json
```

## Ideas row e2e

`scripts/obsidian-ideas-row-e2e.cjs` checks the
[Ideas row and the idea note's card](https://bobs-org.github.io/reference/plugins/area-and-project-cards/#ideas-row) in a real
scratch Obsidian with the Tasks plugin. It covers four, one and no priority levels and
an idea note with no owner, in light and dark, narrow and wide. It also clicks each
kind of link, folds the card, edits the idea note while the owner is open, and checks
that painting starts no `bob` and writes nothing. `-o` sets the screenshot folder.

```bash
npm run test:e2e:ideas-row -- -o /tmp/ideas-row-look
```

## Task anatomy e2e

`scripts/obsidian-task-anatomy-e2e.cjs` checks the marks of a task's rows in light and
dark, Live Preview and Reading view. The `question` group covers the answer's A
on open, done and cancelled tasks, the `ANSWERED` pill, the cursor on the answer,
forced colors, and the toggle. `--only GROUP` runs one group. `-r` also saves
screenshots next to the report.

```bash
node --experimental-websocket scripts/obsidian-task-anatomy-e2e.cjs \
  --only question -r /tmp/anatomy-look/report.json
```

## Agent Log e2e

`scripts/obsidian-agent-log-e2e.cjs` checks the [Agent Log](https://bobs-org.github.io/reference/plugins/agent-log/)
in a real scratch Obsidian: header, count, result tints, quiet links, the one
`◌ stopping` chip, logged `sase` blocks, and folding. It covers zero to three runs in
light, dark and forced colors, wide and narrow, in Live Preview and Reading view, and
once with Bob SASE on. `-r` also saves a screenshot of each case next to the report.
`scripts/test-ledger-tools-agent-log.cjs` runs its offline self-test.

```bash
npm run test:e2e:agent-log -- -r /tmp/agent-log/report.json
```

`scripts/obsidian-agent-run-log-e2e.cjs` presses the keys behind it: `d` on the Agent Card
and Run again on the Task Card, against a real `bob`. It types into a note that is open
twice, declines and answers the question, makes a save fail, launches the next run, and
switches `agents.run_log` off. Each case compares the vault's files before and after. Name
a debug `bob`, never the installed one:

```bash
BOB_AGENT_LOG_BOB=<bob-cli-checkout>/target/debug/bob npm run test:e2e:agent-run-log
```

## Review footer width e2e

`scripts/obsidian-review-footer-width-e2e.cjs` narrows a real scratch Obsidian from 1400
to 480 pixels and checks that the review footer sheds words, is never clipped, and never
runs off the window's left edge. A last case takes the status bar's width cap away and
expects the footer to run off. `-r` also saves a screenshot of each width next to the
report.

```bash
npm run test:e2e:review-footer-width -- -r /tmp/review-footer-width/report.json
```

## Agent edit sync e2e

`scripts/obsidian-agent-edit-sync-e2e.cjs` types into tasks of a scratch Git vault and
waits for the text on its remote. It checks that
[the early sync](https://bobs-org.github.io/reference/plugins/agent-task-changes/#early-sync)
runs once after the last key, that an edit of another task starts none, that a write to a
closed note counts, and that the setting turns it off. Obsidian and `bob` are real.

```bash
BOB_BIN=/path/to/bob npm run test:e2e:agent-edit-sync
```

## Answer Card e2e

`scripts/obsidian-answer-card-e2e.cjs` drives the [Answer Card](https://bobs-org.github.io/reference/plugins/question-tasks/#answer-card)
with real keys over a scratch vault. It covers an agent's answer, an empty question, a
changed root, an inbox question, a taken title, a record that disagrees, and a bob that
fails or is too old. For [`api.answers`](plugin-apis.md#answer-card-v4) it covers closing
without a record, a filing that leaves the note to its caller, and the `❓ no record` mark in
both views. It fails when the answer takes more than 50 ms (median of ten) to reach the
screen while bob is held back. Every state is checked for contrast, for text that spills out, and for
boxes that line up, in light, dark, and forced colors. `BOB_BIN` must have `bob questions decline`;
`--out` saves the screenshots.

```bash
BOB_BIN=/path/to/bob npm run test:e2e:answer-card -- --out /tmp/answer-card-look
```

## Send task e2e

`scripts/obsidian-send-task-e2e.cjs` drives [Send task to…](https://bobs-org.github.io/reference/plugins/send-task/) with real
keys over the unit tests' scratch vault and a real bob. It covers the strip, a new
heading in the same note, a merge into a task that first needs a block ID, the question
about Today, a new drawer, a project's own task, Undo, a refusal, a task with no ID
beside an unsaved note, and a move. It counts bob's runs, so it fails if Enter repeats a
check that the strip has already done. It prints how long the strip and Enter took, and
`--out` saves the screenshots.

```bash
BOB_BIN=/path/to/bob npm run test:e2e:send-task -- --out /tmp/send-task-look
```

## Question close e2e

`scripts/obsidian-question-close-e2e.cjs` [closes questions](https://bobs-org.github.io/reference/plugins/question-tasks/#closing)
with real keys and clicks over the same kind of vault. It covers `Ctrl+Enter`, a click in
Live Preview and in Reading view, a Task Link beside its open note, a refused group,
Accept & close, and a failed close that ends with one record. The same gestures run once more
without a record. It also covers a closed note, two panes, an edit while bob files, a stop
between the record and the note, and Undo. `BOB_BIN` must have `bob questions decline`.
`--part record` and `--part no-record` run one half, so both can run at the same time.

```bash
BOB_BIN=/path/to/bob npm run test:e2e:question-close -- --out /tmp/question-close-look
```

## Question close timing

`scripts/obsidian-question-close-timing.cjs` times a close in a vault of 10,000 notes, from
the key press to the frame that shows the change. It prints the median and the 95th percentile
for `Enter` and `Ctrl+D`, pressed at once, after reading, and before the Took card. "Of it bob"
is the time a run of the card's bob took, so the rest is Obsidian. `--plugins` takes the
plugins of an older checkout, for a comparison. `--notes`, `--rounds`, and `--only` change the
size. It checks no budget. Run nothing else beside it, and compare runs at the same load.

```bash
BOB_BIN=/path/to/bob npm run time:question-close
BOB_BIN=/path/to/old/bob npm run time:question-close -- --plugins /old/checkout/plugins
```

## Record root e2e

`scripts/obsidian-record-root-e2e.cjs` checks an album that
[files its records by root](https://bobs-org.github.io/reference/plugins/record-card/#areas-and-roots),
with real keys over the same kind of vault. It checks the walk's group names and tints,
moves a record to another root by its code, and undoes that; every note must then be the
same byte for byte. It also reads the Schema Card. `BOB_BIN` must have
`album_root_field_v1`.

```bash
BOB_BIN=/path/to/bob npm run test:e2e:record-root -- --out /tmp/record-root-look
```

## Task templates e2e

`scripts/obsidian-task-templates-e2e.cjs` drives the
[`Ctrl+T` card](https://bobs-org.github.io/reference/plugins/bob-chips/#add-tasks-from-a-template)
with real keys over the same kind of vault. It adds from a note and from none, presses
Enter several times fast, opens a finished set, and changes and breaks the config. It
logs every bob that Obsidian starts, so it fails if choosing, typing or scrolling starts
one. `BOB_BIN` must have `bob templates`.

```bash
BOB_BIN=/path/to/bob npm run test:e2e:task-templates -- --out /tmp/task-templates-look
```

## Conflict Card preview and e2e

`scripts/preview-conflicts.cjs` draws the [Conflict Card](https://bobs-org.github.io/reference/plugins/bob-conflicts/#the-conflict-card)
and the chip in headless Chrome, from the reports in `scripts/fixtures/conflicts/`. It
covers light, dark, and forced colors, wide and narrow, with long text, a stopped sync, and
a Bob that fails. It fails on low contrast and on text that spills out.

`scripts/obsidian-conflicts-e2e.cjs` makes real conflicts by syncing two scratch clones,
deploys the plugin with `bob plugins sync`, and answers them with real keys. It compares
the notes byte for byte after an undo. `scripts/obsidian-conflict-marks-e2e.cjs` checks the
[banner and the ghost rows](https://bobs-org.github.io/reference/plugins/bob-conflicts/#in-the-note)
the same way: in Live Preview, Source mode, and Reading view, in splits and windows, under
a property card, and at the end of a long note. `BOB_BIN` must have `bob conflicts`.

```bash
node --experimental-websocket scripts/preview-conflicts.cjs --out /tmp/conflicts-look
BOB_BIN=/path/to/bob npm run test:e2e:conflicts -- --out /tmp/conflicts-e2e
BOB_BIN=/path/to/bob npm run test:e2e:conflict-marks -- --out /tmp/conflict-marks-e2e
```

## Agent Card and plan reader preview

`scripts/preview-agent-plan-reader.cjs` draws the Agent Card, its
[Evidence](https://bobs-org.github.io/reference/plugins/agent-evidence/), and its
[plan reader](https://bobs-org.github.io/reference/plugins/agent-plan-reader/) in headless
Chrome, from made-up plans and scripted gateway replies. It covers light, dark, and forced
colors, wide and narrow, with no, two, and five decisions, a long table, and each error. It
fails on low contrast, text that spills out, parts that overlap, and focus that lands on
something covered. `--only read-two` draws just the cases whose name contains that text, and `--only
card-evidence` those of the Evidence section.

```bash
node --experimental-websocket scripts/preview-agent-plan-reader.cjs --out /tmp/agent-plan-look
```

## Agent Card plan reader e2e

Two checks run the same plan reader outside the preview. Neither starts an agent.

`scripts/agent-plan-gateway-e2e.cjs` uses the installed `sase`. It makes real plan gates in
throwaway SASE state, starts `sase mobile gateway` on a private port, and runs the built
plugin in Node. It checks that the downloaded plan matches byte for byte, that feedback is
recorded with a changed decision, that an edit after loading is refused with the text kept,
and that a bad value shows SASE's reason. It never approves, because that launches an
agent. `SASE_BIN` names another `sase`.

`scripts/obsidian-agent-plan-e2e.cjs` uses a real Obsidian with real keys and clicks, a
scratch vault, and a stub gateway. It covers opening, scrolling, copying, changing a
decision, closing one layer at a time, and an approval that takes 15 seconds. It also reads
a plan full of code blocks, embeds, images, and HTML: nothing may run or load, while the
same text in an ordinary note must do both. The notes must stay unchanged. It needs
Obsidian and Xvfb; `--out` saves the screenshots.

```bash
npm run test:e2e:agent-plan-gateway
npm run test:e2e:agent-plan -- --out /tmp/agent-plan-look
```

## Group-jump walkthrough

`scripts/obsidian-group-jump-e2e.cjs` proves `[N` / `]N` in one owned Obsidian.
Real bob scaffolds the period notes and syncs a `walk_by` album in a scratch Git
vault. A logging shim lets the plugins reach only the period, album, and record
commands. The run covers weeks, quarters, years, dailies, and authored `«` / `»`
nav lines. It also covers grouped records, creatable and ghost stops, `]}`, and
rail and footer clicks with `<C-o>`. It needs Templater and a bob that reports
`record_walk_groups_v1`:

```bash
BOB_BIN=$HOME/.cargo/bin/bob xvfb-run -a node \
  scripts/obsidian-group-jump-e2e.cjs -r /tmp/group-jump.json -o /tmp/group-jump-shots
```

## Tree-note link-walk walkthrough

`scripts/test-obsidian-tree-walk-e2e.cjs` validates the synthetic fixture set,
the eight keys, and the screenshot inventory without launching Obsidian. That
offline check is not real acceptance. Run the full walkthrough on athena
against the current source build:

```bash
xvfb-run -a node scripts/obsidian-tree-walk-e2e.cjs \
  -e /snap/obsidian/current/app/obsidian \
  -r /tmp/tree-walk.json -o /tmp/tree-walk-shots
```

The runner creates a scratch Git vault and owned Obsidian profile with the
`pig/foo/bar/baz/goo/alpha/beta/zoo` tree, top-level and nested areas, open
and closed sibling projects, notebooks nested three deep, two prose notes
under one parent, malformed parents, the inline-code hazard note, an authored
nav-line note, and a 64-child project parent. It never opens the live vault
and puts a refusing `bob` shim first on `PATH`. The run covers all eight
keys on all four types, rail/footer/key agreement, the card-floor invariant
on tree, day, and record cards, live reparent/rename/`^prj` updates,
stale-stop re-validation (`The stop changed — try again`), passivity (zero
vault writes and zero bob spawns), zero console errors, and Reading
card-paint perf on the 64-child host. Capture every type in Live Preview and
Reading, in light and dark, at 420 px, and in forced colors. Inspect every
PNG and record a visual verdict before calling the bead GO. Retain the
reports, the review, and the screenshots with `/sase_artifact`.

## Area and Project card walkthrough

The offline wrapper `scripts/test-obsidian-home-cards-e2e.cjs` is part of `npm test`.
It checks the synthetic fixtures, screenshot inventory, probe syntax, and acceptance
rules without launching Obsidian, and is not real-app acceptance. Run the real
walkthrough on athena from a fresh `/tmp` copy of the working tree under an
independent Xvfb display:

```bash
xvfb-run -a node scripts/obsidian-home-cards-e2e.cjs \
  -e /snap/obsidian/current/app/obsidian \
  -r /tmp/home-cards-e2e.json -o /tmp/home-cards-e2e-shots
```

It seeds an isolated Git vault with synthetic Area and Project notes only, copies the
built ledger-tools plus navigation-hotkeys, task-status-cycler, and Tasks, pins
`2026-11-24` through `BOB_NOW` and an in-page `Date` override, and owns the Obsidian
process/profile/CDP target. A `bob` shim on `PATH` records every subprocess. The run
proves both species in Live Preview and Reading, extra fixtures (archived terminal,
late H1, deep ancestry, long summary, shadowed/invalid clock, cap-off, created
stamps, nested inbox, nested `^prj`, untyped control), `--` collapse and `-0` drawer in both
modes, Settings/chip handoff to the browse editor, missing-editor inert rendering,
modifier crumbs, Source/eligibility/rename/delete, injected mount failure with native
title restore, denied embed/print/mobile contexts, native Properties hidden only while
the ownership gate is valid and restored on failure, Task Card open/close on `^prj`
with `Esc`/`q`/`Ctrl+[`, and Ctrl+Enter on a separate completion fixture. Screenshots
cover light/dark × wide/narrow (narrow card
containers at or below the 420 px breakpoint), collapsed, open-drawer, and reduced
motion, with recorded container geometry and visual verdicts. Review every PNG and
the report's checks, note-byte hashes, and bob invocation log. Copy the report and
screenshots back from athena and retain them through `/sase_artifact`.

The cursor walkthrough puts Vim on body text below an Area card and a Project card.
After each Live Preview `-0` drawer open/close and `--` collapse/expand, it checks that
the editor head is unchanged, the card height changed, and the painted block cursor is
within 2 px of `coordsAtPos(head, 1)`. The report records the checks
`underscore-open-cursor-tracks-text`, `underscore-close-cursor-tracks-text`,
`minus-collapse-cursor-tracks-text`, `minus-expand-cursor-tracks-text`,
`minus-project-collapse-cursor-tracks-text`, and `minus-project-expand-cursor-tracks-text`.
It also checks Project `--` collapse/expand. Each step keeps the same editor head,
changes card height, and leaves the drawn block cursor within 2 px of the text.

## Bank and home-card takeover evidence

The production-adapter runner, `scripts/obsidian-frontmatter-takeover-e2e.cjs`, opens
synthetic notes in an isolated vault. Area, sub-area, inbox (INBOX pill), active
Project, terminal Project, and Bank each show one card, one title, and one Properties
foot, with native Properties hidden, in Live Preview and Reading. Untyped `area.md` and
`project.md` stay native type notes. Untyped `root.md` (or the configured `vault.root_file`) mounts the Root Card. Area notes
under `_templates/`, `done/`, and `_conflicts/` stay
native. A `props_v1`-only bob keeps Area and Project native (fail open) while Bank stays
owned. Bank never takes Area ownership.

On Area and Project in Live Preview, `-0` toggles the Properties drawer and `--` folds the details.
`=` opens species Settings, bare `+` opens the generic editor, and Esc, `q`, and
Ctrl+`[` close it. Vim `k`/`gg` and Up land on visible body text. The active `^prj` line
keeps its byte hash through selection and adjacent typing. CDP IME composition does not
compose on that line, so IME is not covered. Shared checks cover capability,
source/cache, context, mount, path, and unload recovery.

The 2026-11-27 runs at bob-plugins `0ffb4511` with bob `dc96ef4c` are GO 76/76 twice:
38/38 Live Preview, 14/14 Reading, and 24/24 shared. Each run has 78 screenshots and no
console exceptions. All 32 Area, inbox, and Project PNGs pass review and are identical
across runs. Evidence: `file:explicit:dc34d1462acc604726734526`. The three earlier
GO 63/63 runs, before the Area and Project fixtures, are report
`file:explicit:660cabc9cf32530dcf480887` and bundle
`file:explicit:d254ed707483200bbaaca14f`.

## Card foot walkthrough

`scripts/obsidian-card-foot-e2e.cjs` proves the shared property-card foot and
drawer in an isolated Obsidian vault with a real bob. It covers album, record,
day, week, quarter, year, and bank setup feet in Reading and Live Preview,
including identity-only notes and collapsed record/bank states. It proves the
disclosure and `-0` toggle the same drawer, normal `=` still opens the
appropriate editor, palette/Command Mode work without a Vim prefix, cursor and
selection stay unchanged on `-`, typing `a-b` in Vim's `/` search prompt leaves
the drawer unchanged, opening an off-screen foot scrolls it into
view while collapse does not scroll, `y` rows carry source lines (including
duplicate and invalid-YAML recovery), nested schema/setup links reach existing
editors, per-note session survives walk-away and two panes share state with
unique disclosure IDs, and paint/fold/toggle/collapse write no Markdown and
spawn no bob. The offline wrapper `scripts/test-obsidian-card-foot-e2e.cjs`
is part of `npm test`; it checks fixtures, probe syntax, keys, and the runner
file without launching Obsidian or bob, and is not acceptance. Run the real
walkthrough on athena from a fresh `/tmp` copy of the working tree under an
independent Xvfb display:

```bash
BOB_BIN=<bob-cli-cargo-target>/debug/bob \
BOB_CLI_DIR=<bob-cli-checkout> \
xvfb-run -a node scripts/obsidian-card-foot-e2e.cjs \
  -e /snap/obsidian/current/app/obsidian \
  -r /tmp/card-foot-e2e.json -o /tmp/card-foot-e2e-shots
```

It seeds a scratch Git vault with album, record, temporal, bank, duplicate,
invalid, unclosed, identity-only, and missing-created fixtures, copies the
built ledger-tools (plus hotkeys and Command Mode for `--scope full`),
verifies the explicit current bob binary with the same clean-tree or pinned
provenance gate as the record-card runner, and records the bob-cli source SHA,
binary SHA256, version, plugin hashes, every writer invocation, note-byte
hashes, console exceptions, and the full screenshot matrix. Coverage limits:
`--scope full` requires every species, both modes, the drawer/entry-point
matrix, and the no-write/no-spawn gates; `--scope foot` proves rendering only
and its result cannot stand for full acceptance. Review every PNG and the
report's checks, note-byte hashes, and logged bob invocations. Copy the report
and screenshots back from athena and retain them through `/sase_artifact`.
The 2026-12-03 real run on bob-plugins `751dc496` (bob-cli `e8c5aa74`, bob
0.6.0) passes 117/117.

## Property Editor walkthrough

`scripts/obsidian-property-editor-e2e.cjs` proves the generic `+` Property
Editor in an isolated Obsidian vault with a real bob. Write-path coverage
includes project, day, plain, and record notes: exact disk bytes after edit,
add, delete, undo, and redo; Tab completion and Shift+Enter literal names;
checkbox, datetime, tags, ordered list, and null versus empty-string
preservation; derived and identity refusals with YAML targets; invalid,
unclosed, and duplicate YAML recovery; old-bob read-only; and record-field
handoff. Parity coverage on a dedicated fixture note adds keyboard rename
(including duplicate and protected-destination refusals) with undo and redo;
source-order reorder with traveling comments, boundary no-ops, the filter
lockout, and reduced-motion moves; mark and visual-range batch delete with
undo plus mixed-protected refusal; incremental filtering with focus return,
empty results, Esc layering, and marks reset; source-exact copy (comments
included) with protected-row and opaque cases; overwrite paste with
New/Replace/Skipped review, stale-preview invalidation, malformed and
all-skipped blocking, and one undoable batch; the multiline YAML value stage
(save, malformed drafts, and opaque refusals); local kind conversion with the
`created`-to-datetime warning and undo; and the separately confirmed vault
property-type change confined to the scratch vault. Interaction coverage adds
the menu/stage/filter/modal close ladder, native clipboard inside text
inputs, two-pane unsaved renames, and unload during paste reads and previews.
Surface coverage includes two panes of one note with unsaved editor
text, a stale draft that keeps its preview, history across close and reopen,
`y` then Done restoring Live Preview and the same key, duplicate occurrence, or
nearest surviving row, the Esc / `q` / Ctrl+[ close ladder (`q` types in a
field; Ctrl+[ never does), plugin unload with no late reopen, and every entry
point (`+` and Shift+`=` in Live Preview Vim normal, with `=+` falling
through, palette **Edit note properties**, Command Mode, drawer key-label /
Add property / Edit all, and
`openPropertyEditor`) on ordinary and invalid-YAML notes. Screenshot coverage
adds light/dark and narrow/wide views of the marked rows, filter, rename,
YAML, paste-preview, and conversion/global-warning states, each with layout
probes for clipping, overlap, overflow, focus, and selected-versus-marked
contrast.

Area/project settings have a separate scenario module,
`scripts/obsidian-property-editor-e2e-settings.cjs`, called by the same real
Obsidian runner. It uses contract-shaped area, project, and top-level project
fixtures. It checks Settings and chip focus, `+`/`=` routing, ready-cap ghost
→ override → clear with exact undo/redo bytes, Summary and Review stages,
Stats root set/clear and top-level refusal,
project-task navigation without scheduling writes, managed/loose-row parity,
and independent old-Bob and missing-contract fallbacks. Warning cases save
and undo long summaries and colliding Capture names; copy cases preserve
legacy theme and both clock keys, while a ghost leaves the clipboard alone.
The run also deletes and restores retired counts, exercises IME Enter on a
Summary draft, and visits every rendered policy chip.

The area and project fixtures live at the vault root with unique stems
(`settings-acceptance-area.md`, `settings-acceptance-project.md`), because
Capture names only collide between routable capture targets. Before
launching Obsidian, the supplied Bob must recognize the fixture's exact
`#task … ^prj` line and its nested/top-level Stats root distinction, and a
dry run of `Garden` on the project must return
`project_name_aliases_conflict` without writing. Bank routing probes the
setup modal separately from the persistent inline bank panel. Consecutive
Stats root toggles await the confirmed contract and completed save, since
file replacement precedes that response.

Warnings are read only after Bob's guarded preview is ready for exactly the
draft the stage currently builds. The local `Preview ·` line paints before
Bob answers, so it is never treated as Bob's verdict.

Screenshots cover populated area and project settings, plus all four simple
stages (Summary, Ready cap, Review, Capture names), in light/dark and
wide/narrow layouts. Each stage is captured holding a valid changed draft
with its Bob preview settled. Esc then cancels it, and the note bytes must
be unchanged. Header probes require the badge, titles, and actions not to
overlap or leave the header, and the title column to stay readable. Narrow
modals wrap the actions onto their own row. Stage screenshots require
visible controls and the preview inside an uncompressed stage, and long
settings values must wrap inside their rows. Controls are scrolled into
view after each resize; an offscreen stage is not visual acceptance.

The offline wrapper verifies these fixtures and registers all settings
coverage in the report. It does not replace the real application run or
screenshot inspection.

The offline wrapper `scripts/test-obsidian-property-editor-e2e.cjs` is part of
`npm test`. It checks fixtures, fake-bob JSON, probes, coverage mapping, and
the runner file without launching Obsidian or bob, and is not acceptance.
`--self-test` on the runner is the same offline gate.

For real acceptance, use athena's Obsidian Electron binary and a clean copy of
the current bob-cli checkout and bob-plugins source under a disposable
directory. Build `bob` from that checkout and place the exact binary at its
`target/debug/bob`. Then run:

```bash
BOB_CLI_DIR=<disposable-bob-cli-checkout> \
BOB_BIN=<disposable-bob-cli-checkout>/target/debug/bob \
xvfb-run -a node scripts/obsidian-property-editor-e2e.cjs \
  -e /snap/obsidian/current/app/obsidian \
  -r /tmp/property-editor-e2e.json -o /tmp/property-editor-e2e-shots
```

The runner refuses a missing or incompatible supplied binary and records the
bob-cli source SHA, binary SHA256, version, plugin hashes, and the real
`props_v1` capability from `bob props show`. If a build coordinator transports
uncommitted CLI changes, it must also provide `BOB_CLI_PROVENANCE` and
`BOB_CLI_PROVENANCE_SHA256` as the record-card runner does. Without a manifest
the checkout must be clean.

It seeds a unique scratch Git vault, copies built ledger-tools plus
navigation-hotkeys and Command Mode, enables Vim mode and a Ctrl+P command
palette binding, and never opens the live vault. The report retains pass, skip,
and fail assertions, console exceptions, Bob invocations, light/dark
narrow/wide screenshots, and per-image layout metrics (clipping, key/value
overlap, adjacent-row overlap, value overflow, selected-row contrast,
locked-row contrast, focus ring). The runner's layout probes are automated
geometry checks (`visualVerdict: layout-probed`); they do not inspect the PNG
pixels. Open and review every PNG, record per-image hashes and verdicts on the
report, and only then claim visual acceptance. The offline self-test is not
real-Obsidian acceptance. Copy the report and screenshots back from athena and
retain them through `/sase_artifact`.

## Frontmatter takeover

`scripts/obsidian-frontmatter-takeover-e2e.cjs` tests production album,
record, and temporal adapters in a disposable Git vault and owned Obsidian
profile/process. It never opens the live vault or manually claims ownership.
Build bob from the current primary checkout and supply it explicitly:

```bash
BOB_CLI_DIR=<disposable-bob-cli-checkout> \
BOB_BIN=<disposable-bob-cli-checkout>/target/debug/bob \
xvfb-run -a node scripts/obsidian-frontmatter-takeover-e2e.cjs \
  -e /snap/obsidian/current/app/obsidian \
  -r /tmp/frontmatter-takeover.json -o /tmp/frontmatter-takeover-shots
```

Use athena's existing isolated execution route when the current host lacks
Obsidian/Xvfb. Transported CLI builds use the same `BOB_CLI_PROVENANCE` and
`BOB_CLI_PROVENANCE_SHA256` contract as the property-editor runner above.
The report records source SHAs, binary and plugin hashes, capability,
Obsidian version, command invocations, skips, console exceptions, and
per-image hashes. Its offline wrapper,
`scripts/test-obsidian-frontmatter-takeover-e2e.cjs`, belongs to `npm test`;
an offline pass is not real-app acceptance.

The required matrix covers automatic ownership in Live Preview and Reading
for day, week, record, and album, plus quarter/year and identity-only days,
`foreign-refresh-keeps-ownership` (one unrelated write, ownership held 1.5 s),
Source, navigation, malformed/unclosed YAML, cache skew, denied contexts
(embeds, hover, canvas, print, mobile), failed mounts, container replacement,
disable/unload, capability cases (pending/absent/failed probes, bob-path
switches, late replies), focus checks (Vim `k`/`gg`, Up at line zero,
Tab/Shift+Tab, body typing), autosave and slow-reparse ownership
(`live-autosave-keeps-ownership`, `live-slow-reparse-keeps-card`), Add mode
via Mod+`;`, shortcut, and command dispatch, and helper focus with
failed-opener fallback. Ordinary/bank notes and the File Properties sidebar
stay native. Container/attribute restoration is probed at the transaction or
frame boundary so settling waits cannot hide stale ownership.

Protected fixture hashes must stay unchanged during passive rendering;
invocation logs check for unexpected paint subprocesses. Native fallback
actions that may write use a separate disposable note. Screenshots dismiss
every editor layer, reset scroll/drawer state, and cover light/dark by
narrow/wide card views in both modes, bank's native controls, the Add editor,
Source, and malformed fallback. Open every PNG, verify its digest/size, and
record an individual visual verdict. Retain the raw and inspected reports, all
images, logs, and exact provenance through `/sase_artifact`.

The 2026-11-24 acceptance on Obsidian 1.15.1 passed 51/51 checks
(22 Live Preview, 8 Reading, 21 shared) and all 46 individually reviewed
captures, with no capture failures or console exceptions. Both desktop
modes support takeover; no mode-specific per-row-only restriction remains.
Bank and the denied contexts above retain native access. The tested plugin
commit is `3824ce558a08174d74addcc6f14687303dfd635a`; CLI source is
`8d82c621b25d1595ec8a495c30f6087fbc87f524`. The complete retained acceptance
archive is `file:explicit:85b3b710894edb85fafa6063`; phase `bob-cli-pf.6.1.4`
records exact binary/bundle hashes and the separate, reproduced baseline
aggregate-suite exceptions (`bob-cli-n0` and `bob-cli-km`). Those exceptions
do not represent failures in the real-app takeover matrix.

The 2026-12-03 real run on bob-plugins `751dc496` (bob-cli `e8c5aa74`, bob
0.6.0) passes 79/80; the sole failure is an Area-drawer timeout that is
byte-identical on the pre-epic `52934af1` baseline, so it is pre-existing.

## Real-Obsidian Cabinets acceptance

`scripts/test-obsidian-cabinets-e2e.cjs` validates the synthetic fixture set,
probe syntax, and screenshot inventory without launching Obsidian. That offline
check is not real acceptance. Run the full walkthrough on athena against the
current source build:

```bash
xvfb-run -a node scripts/obsidian-cabinets-e2e.cjs \
  -e /snap/obsidian/current/app/obsidian \
  -r /tmp/cabinets-e2e.json -o /tmp/cabinets-e2e-shots
```

The runner creates a scratch Git vault and owned Obsidian profile with synthetic
area, project, album, bank, prose, notebook, record, ref, and period notes. It
writes the accepted `open_up_to: 5` defaults and album Schema choice into the
profile's isolated Bob config; it never opens or writes the live vault. Named
fixtures cover `love.md`, `dev.md`, `sase.md`, `bob.md`, `sase_blog.md`,
`sase_blog_contents.md`, `movies.md`, and `eat.md`, including the first-paint
thresholds, Album Schema without Records/Tracks cabinets, the Projects
open/closed header counts, the `--` ladder (fill
from the bottom, drain from the top, Properties first when open, rungless
temporal cards step Properties), a live
arm/preview/`--` check per card family (area, project, album, record,
notebook, prose with and without children, ref, bank, day, week, quarter,
year), the Prose/Outline key pick, the six-notebook
session latch and reload, and config change re-resolution. The runner puts a
refusing `bob` shim first on `PATH`. The report records every Live Preview
and Reading species, keyboard and fail-open checks (Source mode, embeds,
hover, print, a forced mount error, and plugin disable), Find strict-inside
reveal of a hidden catalog, Outline-pane reveal of Projects, native same-note
`#Records` heading-link navigation, content parity of each cabinet body
against the stored callout rows in the note's bytes, cabinet paint timings,
markdown hashes, unexpected Bob spawns, armed-state family screenshots, and
each captured screenshot's hash and dimensions. The
cabinet-vs-inline perf budget needed the closed preview gate, so it retired at
go-live; the acceptance GO evidence on `bob-cli-qq.8` holds it.

Inspect every PNG in the screenshot directory, including the light/dark,
narrow/wide, Live Preview/Reading, reduced-motion, forced-colors, and
Source-mode captures.
Record a visual verdict for each image before calling the bead GO. Retain the
report and all screenshots with `/sase_artifact`. A runner error, failed check,
missing screenshot, or unreviewed capture is NO-GO; fix it in scope or record
the follow-up on the phase bead.

## Focused suites

Navigation Hotkeys, Task Status Cycler, and Block ID Prompt tests are
organized by behavior area and share their corresponding harness:

```bash
node --test scripts/test-navigation-hotkeys-*.cjs
node --test scripts/test-task-status-cycler-*.cjs
node --test scripts/test-block-id-prompt-*.cjs
```

`scripts/test-idea-notes-twin.cjs` checks the idea note lookup that Navigation
Hotkeys, Task Status Cycler, Block ID Prompt, and Ledger Tools share. It runs
bob-cli's `idea_notes` vectors against each copy and fails when the copies
differ. The behavior tests are `scripts/test-*-idea-notes.cjs`, and the gestures
that write both notes are in
`scripts/test-navigation-project-subtree-gestures.cjs`.

Ledger Tools freshness has six focused files and shares
`scripts/ledger-tools-harness.cjs`. Keep their filenames explicit
because a `freshness-*.cjs` glob also selects other related suites:

```bash
node --test scripts/test-ledger-tools-freshness-placement.cjs scripts/test-ledger-tools-freshness-states.cjs scripts/test-ledger-tools-freshness-namespace.cjs scripts/test-ledger-tools-freshness-review-model.cjs scripts/test-ledger-tools-freshness-queue.cjs scripts/test-ledger-tools-freshness-tracking.cjs
```

The dependency-stage tests share
`scripts/navigation-dependencies-stage-harness.cjs`:

```bash
node --test scripts/test-navigation-dependencies-stage-ranker-and-pool.cjs scripts/test-navigation-dependencies-stage-entry-and-view.cjs scripts/test-navigation-dependencies-stage-writes.cjs scripts/test-navigation-dependencies-stage-mirror-and-badge.cjs scripts/test-navigation-dependencies-stage-stale-guards.cjs scripts/test-navigation-dependencies-stage-performance.cjs
```

The tie suites cover the §22 twins and absorption, plus stage copy, guarded
chord hints, live footer refresh, release alternatives, and kept-relation
notices:
`scripts/test-navigation-plain-link-ties.cjs` (mirrored PT vectors plus the
PT22+ planner vectors), with DW20–DW22 in
`scripts/test-navigation-dependencies-writer.cjs` and RBP12–RBP13 in
`scripts/test-navigation-blocks-edit.cjs`; `scripts/test-navigation-tie-chords.cjs`,
`scripts/test-navigation-tie-change-writer.cjs`,
`scripts/test-navigation-counted-tie-absorption.cjs`, and
`scripts/test-navigation-dependency-link-consumption.cjs` and
`scripts/test-navigation-tie-stage-copy.cjs` cover navigation tie dispatch,
combined writes, counted absorption through the counted entrypoints, Pomodoro
consumption, and stage copy.

The source-build suite is `scripts/test-plugin-build.cjs`. It
covers fragment manifests, deterministic output, read-only freshness checks,
and parity comparison. The full test command also checks that Ledger Tools
owns the `\p` Pomodoro-increment mapping and Navigation Hotkeys
owns `\s` for tab pinning.

## Reference reparent acceptance

`scripts/obsidian-ref-reparent-acceptance-e2e.cjs` drives the safe reference
reparent gestures in a disposable Obsidian profile and scratch Git vault with
a local bare remote, using a workspace-built bob and real plugin lifecycle.
It verifies real catalog-gated plugin startup and logs every bob invocation.
The flows cover the reference hotkey move and scratch remote commit, managed
embed and ordinary-task routing (including review-walk parking), the task-owned
and frontmatter-owned Lives under rows, the first-use YAML offer and its three
dismissal keys, capability and API-version fallbacks, delayed apply, and a
divergent-pane save conflict. The report includes disk and pane state, focus,
light-theme screenshots, and the visual review verdict. Run it on athena from
bob-plugins with `BOB_BIN` pointing at the freshly built bob and `BOB_CLI_DIR`
at its opened checkout:

```bash
xvfb-run -a node --experimental-websocket scripts/obsidian-ref-reparent-acceptance-e2e.cjs --out <evidence-dir> --report <report.json>
```

`scripts/test-obsidian-ref-reparent-acceptance-e2e.cjs` wires the flow
inventory and offline self-test into normal tests.

## Related

- [Plugin architecture](architecture.md) — generated bundles and inventory files.
- [Deployment](deployment.md) — sync validated source into a vault.
