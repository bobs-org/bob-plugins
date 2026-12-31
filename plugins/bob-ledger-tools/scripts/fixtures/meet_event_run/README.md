# MEET event-run and default-fit vectors

`vectors.json` was copied byte-for-byte from bob-cli commit
`e013df267b0ff8bc5c2fdcd30b4cbed289a0af43` (`feat(capture): record
zero-length past Pomodoros with x=name0`), at
`tests/fixtures/meet_event_run/vectors.json`. bob-cli is the source of truth.
This plugin drives each `=`, `=meet`, and `=5#meet` case as an `se<X>` + Tab
inside the target `()` (a restart replaces the running range with `(se)`); the
`~K` drop and kept-ledger swap cases are capture-only gestures.

Each case gives the whole daily note (`day`, path `2026/20261101.md`),
optional other notes (`notes`, path → contents; notes may carry
frontmatter), the clock (`now`), the capture `token`, and the expected note
after the start (`expected_day`), whether the written session is off-clock
(`expected_off_clock`), an optional shared inherited note path
(`expected_clock_note`), and the written span (`expected_span`). Off-clock
spans carry `[off:: Nm]`; worked spans carry `[t:: Nm]`. A non-MEET start whose
counted lineup is all `#offclock` (or an alias) writes `[off::]` too; only a
MEET with a non-empty event run classifies from the run instead of the whole
lineup (see `pomodoro_clock/` for the lineup rule). `expected_source` is the
`pomodoro_start.event_run.source` the JSON reports (`calendar` when the span
follows the run, `explicit` when a counted suffix or a kept ledger set it,
absent when the MEET has no run). `expected_warning` is a structured warning
`code` the start raises. `expected_default_fit_minutes` records the fitted
length, and those cases expect the `pomodoro_fits_before_event` warning.

Pin: copy this file from the bob-cli commit that adds the default-fit cases.
Earlier buffered cases (ids containing `buffer` or `lead-out`) and the
inherited-root and signed-later cases remain. A copy that predates the
default-fit cases is stale. A buffered event runs on its buffered span
(`start - before` through `end + after`): candidates, sorting, clustering,
the written span, the early start, and the far-run warning all use it,
while a run never bridges clocks.

The vectors use only hand-written Event Tasks; no Google Calendar account or
generated sync state is needed.
